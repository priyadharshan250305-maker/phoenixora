import crypto from 'crypto';
import mongoose from 'mongoose';
import Razorpay from 'razorpay';
import { BillingCycle, CANONICAL_PLANS, getPlanAmountInr, getPlanDefinition, getStarterTrialWindow, PlanId } from '../config/plans';
import { env, isRazorpayConfigured } from '../config/env';
import {
  ISubscription,
  IStudio,
  IUser,
  Payment,
  PlatformInvoice,
  Studio,
  Subscription,
  SystemConfig,
  User,
  WebhookEvent,
} from '../models';
import { AppError } from '../middleware/errorHandler';
import { createNotification, recordActivity } from './activity';
import { ensureStorageUsage, syncStorageUsageQuota } from './storageUsage';
import { syncStudioSubscriptionToSupabase } from './supabaseBillingSync';

let razorpayInstance: Razorpay | null = null;

function getRazorpayKeyMode(): 'live' | 'test' {
  return env.RAZORPAY_KEY_ID.startsWith('rzp_live_') ? 'live' : 'test';
}

function getRazorpayErrorDetails(err: unknown): { statusCode: number; code?: string; description?: string } {
  if (err && typeof err === 'object') {
    const obj = err as {
      statusCode?: unknown;
      error?: { code?: unknown; description?: unknown };
      message?: unknown;
    };
    const statusCode = typeof obj.statusCode === 'number' ? obj.statusCode : 502;
    const code = typeof obj.error?.code === 'string' ? obj.error.code : undefined;
    const description =
      typeof obj.error?.description === 'string'
        ? obj.error.description
        : typeof obj.message === 'string'
          ? obj.message
          : undefined;
    return { statusCode, code, description };
  }
  return { statusCode: 502 };
}

function isRazorpayMissingIdError(err: unknown): boolean {
  const { statusCode, code, description } = getRazorpayErrorDetails(err);
  return (
    statusCode === 400 &&
    code === 'BAD_REQUEST_ERROR' &&
    typeof description === 'string' &&
    /invalid|could not be found|does not exist/i.test(description)
  );
}

function toRazorpayAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const { statusCode, description } = getRazorpayErrorDetails(err);
  return new AppError(
    description || 'Razorpay checkout request failed.',
    statusCode >= 400 && statusCode < 500 ? statusCode : 502,
    'RAZORPAY_ERROR'
  );
}

export function getRazorpayClient(): Razorpay | null {
  if (!isRazorpayConfigured) return null;
  if (!razorpayInstance) {
    razorpayInstance = new Razorpay({
      key_id: env.RAZORPAY_KEY_ID,
      key_secret: env.RAZORPAY_KEY_SECRET,
    });
  }
  return razorpayInstance;
}

export function getActiveRazorpaySecret(): string {
  return env.RAZORPAY_KEY_SECRET || env.RAZORPAY_TEST_FALLBACK_SECRET;
}

export function getActiveWebhookSecret(): string {
  return env.RAZORPAY_WEBHOOK_SECRET || env.RAZORPAY_KEY_SECRET || env.RAZORPAY_TEST_FALLBACK_SECRET;
}

export function computeRazorpayOrderSignature(orderId: string, paymentId: string): string {
  return crypto
    .createHmac('sha256', getActiveRazorpaySecret())
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

export function computeRazorpaySubscriptionSignature(subscriptionId: string, paymentId: string): string {
  return crypto
    .createHmac('sha256', getActiveRazorpaySecret())
    .update(`${paymentId}|${subscriptionId}`)
    .digest('hex');
}

export function verifyTimingSafeHex(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
  if (!signatureHeader) return false;
  const expected = crypto
    .createHmac('sha256', getActiveWebhookSecret())
    .update(rawBody)
    .digest('hex');
  return verifyTimingSafeHex(signatureHeader.trim(), expected);
}

/**
 * Ensures a Subscription document exists for the given studio, mirroring Studio fields if newly created.
 */
export async function ensureStudioSubscriptionRecord(
  studioId: mongoose.Types.ObjectId | string
): Promise<ISubscription> {
  const oid = new mongoose.Types.ObjectId(String(studioId));
  const existing = await Subscription.findOne({ studioId: oid });
  if (existing) return existing;

  const studio = await Studio.findById(oid).lean();
  if (!studio) {
    throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');
  }

  try {
    return await Subscription.findOneAndUpdate(
      { studioId: oid },
      {
        $setOnInsert: {
          studioId: oid,
          planId: studio.planId || 'free',
          razorpaySubscriptionId: studio.razorpaySubscriptionId || undefined,
          razorpayCustomerId: studio.razorpayCustomerId || undefined,
          status: studio.subscriptionStatus || 'active',
          billingCycle: studio.billingCycle || 'monthly',
          currentPeriodStart: studio.currentPeriodStart || new Date(),
          currentPeriodEnd: studio.currentPeriodEnd || undefined,
          gracePeriodEnd: studio.gracePeriodEnd || undefined,
          cancelAtPeriodEnd: Boolean(studio.cancelAtPeriodEnd),
          canceledAt: studio.canceledAt || undefined,
          pendingPlanId: studio.pendingPlanId || undefined,
          pendingBillingCycle: studio.pendingBillingCycle || undefined,
        },
      },
      { upsert: true, new: true }
    );
  } catch (err: unknown) {
    const mongoErr = err as { code?: number };
    if (mongoErr?.code === 11000) {
      const retry = await Subscription.findOne({ studioId: oid });
      if (retry) return retry;
    }
    throw err;
  }
}

/**
 * Resolves effective subscription status, detecting expired grace periods and updating DB when lapsed.
 */
export async function resolveEffectiveSubscriptionState(studioId: mongoose.Types.ObjectId | string): Promise<{
  studio: IStudio;
  subscription: ISubscription;
  effectiveStatus: IStudio['subscriptionStatus'];
}> {
  const studio = await Studio.findById(studioId);
  if (!studio) throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');
  const subscription = await ensureStudioSubscriptionRecord(studio._id);

  const now = new Date();
  let effectiveStatus = subscription.status || studio.subscriptionStatus;

  if (effectiveStatus === 'trialing' && !subscription.currentPeriodEnd) {
    const fallbackStart = subscription.currentPeriodStart || studio.currentPeriodStart || studio.createdAt;
    const { trialStart, trialEnd } = getStarterTrialWindow(fallbackStart);
    subscription.currentPeriodStart = subscription.currentPeriodStart || trialStart;
    subscription.currentPeriodEnd = studio.currentPeriodEnd || trialEnd;
    studio.currentPeriodStart = studio.currentPeriodStart || subscription.currentPeriodStart;
    studio.currentPeriodEnd = studio.currentPeriodEnd || subscription.currentPeriodEnd;
    await Promise.all([subscription.save(), studio.save()]);
  }

  if (
    effectiveStatus === 'trialing' &&
    subscription.currentPeriodEnd &&
    subscription.currentPeriodEnd <= now
  ) {
    effectiveStatus = 'expired';
    subscription.status = 'expired';
    studio.subscriptionStatus = 'expired';
    await Promise.all([subscription.save(), studio.save()]);
    await syncStudioSubscriptionToSupabase({
      studio,
      subscription,
      eventType: 'subscription.trial_expired',
      payload: { reason: 'starter_trial_ended' },
    });
  } else if (subscription.planId !== 'free' && effectiveStatus !== 'trialing') {
    const applyExpiredDowngrade = async () => {
      effectiveStatus = 'expired';
      subscription.status = 'expired';
      studio.subscriptionStatus = 'expired';
      await Promise.all([subscription.save(), studio.save()]);
      await syncStudioSubscriptionToSupabase({
        studio,
        subscription,
        eventType: 'subscription.expired',
        payload: { reason: 'period_or_grace_expired' },
      });
    };

    if (
      (effectiveStatus === 'grace_period' || effectiveStatus === 'past_due') &&
      subscription.gracePeriodEnd &&
      subscription.gracePeriodEnd <= now
    ) {
      await applyExpiredDowngrade();
    } else if (
      effectiveStatus === 'canceled' &&
      subscription.currentPeriodEnd &&
      subscription.currentPeriodEnd <= now
    ) {
      await applyExpiredDowngrade();
    } else if (
      effectiveStatus === 'active' &&
      subscription.currentPeriodEnd &&
      subscription.currentPeriodEnd < now
    ) {
      if (subscription.gracePeriodEnd && subscription.gracePeriodEnd <= now) {
        await applyExpiredDowngrade();
      } else {
        effectiveStatus = 'grace_period';
      }
    }
  }

  return { studio, subscription, effectiveStatus };
}

/**
 * Resolves or creates a Razorpay Plan for (planId, billingCycle) and caches it in SystemConfig.
 */
export async function getOrCreateRazorpayPlan(
  planId: PlanId,
  billingCycle: BillingCycle,
  forceRecreate = false
): Promise<string> {
  if (planId === 'free') {
    throw new AppError('Free plan does not have a Razorpay Plan.', 400, 'FREE_PLAN_NO_CHECKOUT');
  }

  const key = `${planId}_${billingCycle}` as keyof typeof env.RAZORPAY_PLAN_IDS;
  const envOverride = env.RAZORPAY_PLAN_IDS[key];
  if (envOverride && !forceRecreate) return envOverride;

  const plan = CANONICAL_PLANS[planId];
  const amountInr = getPlanAmountInr(planId, billingCycle);
  const cacheKey = `${getRazorpayKeyMode()}_${key}_${amountInr}`;

  if (!forceRecreate) {
    const configDoc = await SystemConfig.findOne({ key: 'razorpay_plan_ids' }).lean();
    const cachedMap = (configDoc?.value as Record<string, string> | undefined) || {};
    if (cachedMap[cacheKey]) {
      return cachedMap[cacheKey];
    }
  }

  const client = getRazorpayClient();
  if (!client && env.isProd) {
    throw new AppError('Razorpay credentials are not configured.', 503, 'RAZORPAY_NOT_CONFIGURED');
  }

  let rzpPlanId: string;

  if (client) {
    const created = await client.plans.create({
      period: billingCycle === 'annual' ? 'yearly' : 'monthly',
      interval: 1,
      item: {
        name: `PHOENIXORA ${plan.name} (${billingCycle})`,
        amount: amountInr * 100,
        currency: 'INR',
        description: plan.tagline,
      },
      notes: {
        planId,
        billingCycle,
        mode: getRazorpayKeyMode(),
      },
    });
    rzpPlanId = created.id;
  } else {
    rzpPlanId = `plan_test_${planId}_${billingCycle}`;
  }

  await SystemConfig.findOneAndUpdate(
    { key: 'razorpay_plan_ids' },
    {
      $set: { [`value.${cacheKey}`]: rzpPlanId },
      $setOnInsert: { description: 'Cached Razorpay Plan IDs per PHOENIXORA tier and billing cycle' },
    },
    { upsert: true }
  );

  return rzpPlanId;
}

/**
 * Resolves or creates a Razorpay Customer for the studio.
 */
export async function getOrCreateRazorpayCustomer(
  studio: IStudio,
  user?: Pick<IUser, 'name' | 'email'> | null,
  forceRecreate = false
): Promise<string> {
  const subscription = await ensureStudioSubscriptionRecord(studio._id);
  const existingCustomerId = subscription.razorpayCustomerId || studio.razorpayCustomerId;
  if (existingCustomerId && !forceRecreate) {
    if (!subscription.razorpayCustomerId) {
      subscription.razorpayCustomerId = existingCustomerId;
      await subscription.save();
    }
    return existingCustomerId;
  }

  const client = getRazorpayClient();
  if (!client && env.isProd) {
    throw new AppError('Razorpay credentials are not configured.', 503, 'RAZORPAY_NOT_CONFIGURED');
  }

  let customerId: string;
  if (client) {
    const email = studio.contactEmail || user?.email || `studio-${String(studio._id).slice(-6)}@phoenixora.io`;
    const created = await client.customers.create({
      name: (studio.name || user?.name || 'PHOENIXORA Studio').slice(0, 50),
      email: email.slice(0, 64),
      ...(studio.phone ? { contact: studio.phone.replace(/[^0-9+]/g, '').slice(0, 15) } : {}),
      fail_existing: 0,
      notes: { studioId: String(studio._id) },
    });
    customerId = created.id;
  } else {
    customerId = `cust_test_${String(studio._id).slice(-10)}`;
  }

  studio.razorpayCustomerId = customerId;
  subscription.razorpayCustomerId = customerId;
  await Promise.all([studio.save(), subscription.save()]);

  return customerId;
}

export async function createCheckoutOrder(params: {
  studioId: string;
  userId: string;
  planId: PlanId;
  billingCycle: BillingCycle;
}): Promise<{
  mode: 'razorpay_live_test' | 'test_simulation';
  keyId: string;
  orderId: string;
  amountPaise: number;
  amountInr: number;
  currency: 'INR';
  planId: PlanId;
  billingCycle: BillingCycle;
  paymentRecordId: string;
}> {
  const amountInr = getPlanAmountInr(params.planId, params.billingCycle);
  if (amountInr <= 0) {
    throw new AppError('Free plan does not require Razorpay checkout.', 400, 'FREE_PLAN_NO_CHECKOUT');
  }

  const client = getRazorpayClient();
  if (!client && env.isProd) {
    throw new AppError('Razorpay credentials are not configured.', 503, 'RAZORPAY_NOT_CONFIGURED');
  }

  const subscription = await ensureStudioSubscriptionRecord(params.studioId);
  const amountPaise = amountInr * 100;
  const receipt = `phx_${params.studioId.slice(-6)}_${Date.now()}`;

  let orderId: string;
  let mode: 'razorpay_live_test' | 'test_simulation' = 'test_simulation';

  if (client) {
    const order = await client.orders.create({
      amount: amountPaise,
      currency: 'INR',
      receipt,
      notes: {
        studioId: params.studioId,
        planId: params.planId,
        billingCycle: params.billingCycle,
      },
    });
    orderId = order.id;
    mode = 'razorpay_live_test';
  } else {
    orderId = `order_test_${crypto.randomBytes(8).toString('hex')}`;
  }

  const payment = await Payment.create({
    studioId: params.studioId,
    subscriptionId: subscription._id,
    userId: params.userId,
    type: 'subscription',
    planId: params.planId,
    billingCycle: params.billingCycle,
    amount: amountInr,
    currency: 'INR',
    status: 'created',
    paymentMethod: 'razorpay',
    razorpayOrderId: orderId,
  });

  await Promise.all([
    Studio.findByIdAndUpdate(params.studioId, {
      pendingPlanId: params.planId,
      pendingBillingCycle: params.billingCycle,
    }),
    Subscription.findByIdAndUpdate(subscription._id, {
      pendingPlanId: params.planId,
      pendingBillingCycle: params.billingCycle,
    }),
  ]);

  return {
    mode,
    keyId: env.RAZORPAY_KEY_ID || 'rzp_test_phoenixora_demo',
    orderId,
    amountPaise,
    amountInr,
    currency: 'INR',
    planId: params.planId,
    billingCycle: params.billingCycle,
    paymentRecordId: String(payment._id),
  };
}

export async function createSubscriptionCheckout(params: {
  studioId: string;
  userId: string;
  planId: PlanId;
  billingCycle: BillingCycle;
}): Promise<{
  mode: 'razorpay_live_test' | 'test_simulation';
  keyId: string;
  subscriptionId: string;
  orderId: string | null;
  razorpayPlanId: string;
  razorpayCustomerId: string;
  amountPaise: number;
  amountInr: number;
  currency: 'INR';
  planId: PlanId;
  billingCycle: BillingCycle;
  paymentRecordId: string;
}> {
  const amountInr = getPlanAmountInr(params.planId, params.billingCycle);
  if (amountInr <= 0) {
    throw new AppError('Free plan does not require Razorpay checkout.', 400, 'FREE_PLAN_NO_CHECKOUT');
  }

  const client = getRazorpayClient();
  if (!client && env.isProd) {
    throw new AppError('Razorpay credentials are not configured.', 503, 'RAZORPAY_NOT_CONFIGURED');
  }

  const [studio, user, subscription] = await Promise.all([
    Studio.findById(params.studioId),
    User.findById(params.userId).select('name email').lean(),
    ensureStudioSubscriptionRecord(params.studioId),
  ]);
  if (!studio) throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');

  let [razorpayPlanId, razorpayCustomerId] = await Promise.all([
    getOrCreateRazorpayPlan(params.planId, params.billingCycle),
    getOrCreateRazorpayCustomer(studio, user),
  ]);

  let subscriptionId: string;
  let mode: 'razorpay_live_test' | 'test_simulation' = 'test_simulation';

  if (client) {
    const buildPayload = (planIdValue: string, customerIdValue: string) =>
      ({
        plan_id: planIdValue,
        total_count: params.billingCycle === 'annual' ? 10 : 120,
        customer_notify: 1,
        customer_id: customerIdValue,
        notes: {
          studioId: params.studioId,
          planId: params.planId,
          billingCycle: params.billingCycle,
        },
      }) as unknown as Parameters<typeof client.subscriptions.create>[0];

    try {
      const rzpSub = await client.subscriptions.create(buildPayload(razorpayPlanId, razorpayCustomerId));
      subscriptionId = rzpSub.id;
    } catch (err) {
      if (!isRazorpayMissingIdError(err)) {
        throw toRazorpayAppError(err);
      }
      // Recover automatically when switching between Razorpay test and live modes leaves stale IDs
      [razorpayPlanId, razorpayCustomerId] = await Promise.all([
        getOrCreateRazorpayPlan(params.planId, params.billingCycle, true),
        getOrCreateRazorpayCustomer(studio, user, true),
      ]);
      try {
        const rzpSub = await client.subscriptions.create(buildPayload(razorpayPlanId, razorpayCustomerId));
        subscriptionId = rzpSub.id;
      } catch (retryErr) {
        throw toRazorpayAppError(retryErr);
      }
    }
    mode = 'razorpay_live_test';
  } else {
    subscriptionId = `sub_test_${crypto.randomBytes(8).toString('hex')}`;
  }

  const payment = await Payment.create({
    studioId: studio._id,
    subscriptionId: subscription._id,
    userId: params.userId,
    type: 'subscription',
    planId: params.planId,
    billingCycle: params.billingCycle,
    amount: amountInr,
    currency: 'INR',
    status: 'created',
    paymentMethod: 'razorpay',
    razorpaySubscriptionId: subscriptionId,
  });

  studio.pendingPlanId = params.planId;
  studio.pendingBillingCycle = params.billingCycle;
  if (!studio.razorpaySubscriptionId) {
    studio.razorpaySubscriptionId = subscriptionId;
  }

  subscription.pendingPlanId = params.planId;
  subscription.pendingBillingCycle = params.billingCycle;
  subscription.razorpayPlanId = razorpayPlanId;
  if (!subscription.razorpaySubscriptionId) {
    subscription.razorpaySubscriptionId = subscriptionId;
  }

  await Promise.all([studio.save(), subscription.save()]);

  return {
    mode,
    keyId: env.RAZORPAY_KEY_ID || 'rzp_test_phoenixora_demo',
    subscriptionId,
    orderId: null,
    razorpayPlanId,
    razorpayCustomerId,
    amountPaise: amountInr * 100,
    amountInr,
    currency: 'INR',
    planId: params.planId,
    billingCycle: params.billingCycle,
    paymentRecordId: String(payment._id),
  };
}

/**
 * Generates an automatic paid PlatformInvoice receipt for a verified subscription Payment.
 */
export async function createPlatformInvoiceReceiptForPayment(params: {
  paymentId: mongoose.Types.ObjectId | string;
  studioId: mongoose.Types.ObjectId | string;
  planId: PlanId;
  billingCycle: BillingCycle;
  amountInr: number;
  paymentReference?: string;
  paymentMethod?: string;
  periodStart?: Date;
  periodEnd?: Date;
}): Promise<string | undefined> {
  const existingPayment = await Payment.findById(params.paymentId);
  if (existingPayment?.invoiceNumber) {
    return existingPayment.invoiceNumber;
  }
  if (params.amountInr <= 0) return undefined;

  const studio = await Studio.findById(params.studioId).lean();
  if (!studio) return undefined;
  const owner = await User.findById(studio.ownerId).select('name email').lean();

  const settingsDoc = await SystemConfig.findOneAndUpdate(
    { key: 'saas_billing_settings' },
    {
      $inc: { 'value.nextSeq': 1 },
      $setOnInsert: {
        'value.companyName': 'PHOENIXORA Technologies Pvt. Ltd.',
        'value.address': 'Bengaluru, Karnataka, India',
        'value.email': 'billing@phoenixora.io',
        'value.invoicePrefix': 'PHX-SAAS-',
        description: 'PHOENIXORA SaaS billing profile & invoice numbering settings',
      },
    },
    { upsert: true, new: false }
  ).lean();

  const prevVal = (settingsDoc?.value as Record<string, unknown> | undefined) || {};
  const prefix = String(prevVal.invoicePrefix || 'PHX-SAAS-');
  const seqNum = Math.max(1, Number(prevVal.nextSeq || 1));
  const invoiceNumber = `${prefix}${String(seqNum).padStart(4, '0')}`;

  const now = new Date();
  const periodStartStr = (params.periodStart || now).toISOString().slice(0, 10);
  const periodEndStr = params.periodEnd ? params.periodEnd.toISOString().slice(0, 10) : '';
  const periodLabel = periodEndStr ? `${periodStartStr} to ${periodEndStr}` : periodStartStr;

  await PlatformInvoice.create({
    invoiceNumber,
    studioId: studio._id,
    businessDetails: {
      companyName: String(prevVal.companyName || 'PHOENIXORA Technologies Pvt. Ltd.'),
      address: String(prevVal.address || 'Bengaluru, Karnataka, India'),
      gstin: String(prevVal.gstin || ''),
      email: String(prevVal.email || 'billing@phoenixora.io'),
      phone: String(prevVal.phone || ''),
    },
    customerDetails: {
      studioName: studio.name,
      ownerName: owner?.name || '',
      email: owner?.email || studio.contactEmail || 'billing@phoenixora.io',
      billingAddress: studio.address || '',
      gstin: '',
    },
    invoiceDate: now,
    dueDate: now,
    planId: params.planId,
    billingCycle: params.billingCycle,
    subscriptionPeriod: periodLabel,
    planAmount: params.amountInr,
    discount: 0,
    taxRate: 0,
    taxAmount: 0,
    totalAmount: params.amountInr,
    amountPaid: params.amountInr,
    balanceDue: 0,
    currency: 'INR',
    paymentStatus: 'paid',
    paymentMethod: params.paymentMethod || 'Razorpay',
    paymentReference: params.paymentReference || String(params.paymentId),
    paidAt: now,
    notes: `Automatic receipt for ${getPlanDefinition(params.planId).name} (${params.billingCycle}) subscription.`,
  });

  if (existingPayment) {
    existingPayment.invoiceNumber = invoiceNumber;
    await existingPayment.save();
  }

  return invoiceNumber;
}

export async function activateStudioPlan(params: {
  studioId: string;
  planId: PlanId;
  billingCycle: BillingCycle;
  userId?: string;
  razorpaySubscriptionId?: string;
  razorpayCustomerId?: string;
  razorpayPlanId?: string;
  periodStart?: Date;
  periodEnd?: Date;
}): Promise<{ studio: IStudio | null; subscription: ISubscription }> {
  const plan = CANONICAL_PLANS[params.planId];
  const now = params.periodStart || new Date();
  const days = params.billingCycle === 'annual' ? 365 : 30;
  const periodEnd = params.periodEnd || new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

  const studio = await Studio.findByIdAndUpdate(
    params.studioId,
    {
      $set: {
        planId: params.planId,
        billingCycle: params.billingCycle,
        subscriptionStatus: 'active',
        currentPeriodStart: now,
        currentPeriodEnd: params.planId === 'free' ? undefined : periodEnd,
        cancelAtPeriodEnd: false,
        storageQuotaBytes: plan.storageQuotaBytes,
        maxGalleries: plan.maxGalleries,
        whiteLabelEnabled: plan.capabilities.whiteLabelGalleries,
        ...(params.razorpaySubscriptionId ? { razorpaySubscriptionId: params.razorpaySubscriptionId } : {}),
        ...(params.razorpayCustomerId ? { razorpayCustomerId: params.razorpayCustomerId } : {}),
      },
      $unset: {
        gracePeriodEnd: '',
        canceledAt: '',
        pendingPlanId: '',
        pendingBillingCycle: '',
      },
    },
    { new: true }
  );

  const subscription = await Subscription.findOneAndUpdate(
    { studioId: new mongoose.Types.ObjectId(params.studioId) },
    {
      $set: {
        studioId: new mongoose.Types.ObjectId(params.studioId),
        planId: params.planId,
        billingCycle: params.billingCycle,
        status: 'active',
        currentPeriodStart: now,
        currentPeriodEnd: params.planId === 'free' ? undefined : periodEnd,
        cancelAtPeriodEnd: false,
        ...(params.razorpaySubscriptionId ? { razorpaySubscriptionId: params.razorpaySubscriptionId } : {}),
        ...(params.razorpayCustomerId ? { razorpayCustomerId: params.razorpayCustomerId } : {}),
        ...(params.razorpayPlanId ? { razorpayPlanId: params.razorpayPlanId } : {}),
      },
      $unset: {
        gracePeriodEnd: '',
        canceledAt: '',
        pendingPlanId: '',
        pendingBillingCycle: '',
      },
    },
    { upsert: true, new: true }
  );

  await syncStorageUsageQuota(params.studioId, plan.storageQuotaBytes);

  if (studio) {
    await createNotification({
      studioId: studio._id,
      userId: params.userId || studio.ownerId,
      type: 'payment_received',
      title: `Plan Activated: ${plan.name}`,
      message:
        params.planId === 'free'
          ? 'Your studio is on the Free plan (2 GB storage).'
          : `Your ${plan.name} (${params.billingCycle}) subscription is active until ${periodEnd.toISOString().slice(0, 10)}.`,
      link: '/studio/billing',
    });

    await recordActivity({
      studioId: studio._id,
      userId: params.userId || studio.ownerId,
      action: 'subscription.activated',
      resourceType: 'Subscription',
      resourceId: String(subscription._id),
      details: {
        planId: params.planId,
        billingCycle: params.billingCycle,
        razorpaySubscriptionId: params.razorpaySubscriptionId,
      },
    });

    await syncStudioSubscriptionToSupabase({
      studio,
      subscription,
      eventType: 'subscription.activated',
      payload: {
        planId: params.planId,
        billingCycle: params.billingCycle,
        razorpaySubscriptionId: params.razorpaySubscriptionId || null,
      },
    });
  }

  return { studio, subscription };
}

export async function applyGracePeriod(params: {
  studioId: mongoose.Types.ObjectId | string;
  reason: string;
  razorpaySubscriptionId?: string;
}): Promise<void> {
  const graceEnd = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const oid = new mongoose.Types.ObjectId(String(params.studioId));

  await Promise.all([
    Studio.findByIdAndUpdate(oid, {
      subscriptionStatus: 'grace_period',
      gracePeriodEnd: graceEnd,
    }),
    Subscription.findOneAndUpdate(
      { studioId: oid },
      {
        $set: {
          status: 'grace_period',
          gracePeriodEnd: graceEnd,
        },
      },
      { upsert: true }
    ),
  ]);

  await createNotification({
    studioId: oid,
    type: 'system',
    title: 'Payment Issue — 7-Day Grace Period Active',
    message: `${params.reason} Update your billing method before ${graceEnd.toISOString().slice(0, 10)} to avoid upload suspension.`,
    link: '/studio/billing',
  });

  await recordActivity({
    studioId: oid,
    action: 'subscription.grace_period',
    resourceType: 'Studio',
    resourceId: String(oid),
    details: { reason: params.reason, gracePeriodEnd: graceEnd.toISOString(), razorpaySubscriptionId: params.razorpaySubscriptionId },
  });

  const [graceStudio, graceSub] = await Promise.all([
    Studio.findById(oid),
    Subscription.findOne({ studioId: oid }),
  ]);
  if (graceStudio && graceSub) {
    await syncStudioSubscriptionToSupabase({
      studio: graceStudio,
      subscription: graceSub,
      eventType: 'subscription.grace_period',
      payload: { reason: params.reason, gracePeriodEnd: graceEnd.toISOString() },
    });
  }
}

export async function verifyAndCaptureSubscriptionPayment(params: {
  studioId: string;
  userId: string;
  razorpay_payment_id: string;
  razorpay_order_id?: string;
  razorpay_subscription_id?: string;
  razorpay_signature: string;
  planId: PlanId;
  billingCycle: BillingCycle;
}): Promise<{ studio: IStudio | null; subscription: ISubscription; invoiceNumber?: string }> {
  if (!params.razorpay_order_id && !params.razorpay_subscription_id) {
    throw new AppError(
      'Either razorpay_order_id or razorpay_subscription_id is required for verification.',
      400,
      'MISSING_RAZORPAY_ID'
    );
  }

  const expectedSig = params.razorpay_subscription_id
    ? computeRazorpaySubscriptionSignature(params.razorpay_subscription_id, params.razorpay_payment_id)
    : computeRazorpayOrderSignature(params.razorpay_order_id!, params.razorpay_payment_id);

  if (!verifyTimingSafeHex(params.razorpay_signature, expectedSig)) {
    throw new AppError('Invalid Razorpay payment signature. Plan was NOT activated.', 400, 'INVALID_SIGNATURE');
  }

  const paymentQuery: Record<string, unknown> = { studioId: params.studioId };
  if (params.razorpay_subscription_id) paymentQuery.razorpaySubscriptionId = params.razorpay_subscription_id;
  else paymentQuery.razorpayOrderId = params.razorpay_order_id;

  const payment = await Payment.findOne(paymentQuery);
  if (!payment) {
    throw new AppError('Matching checkout record not found for this studio.', 404, 'ORDER_NOT_FOUND');
  }
  if (payment.planId !== params.planId || payment.billingCycle !== params.billingCycle) {
    throw new AppError('Plan mismatch against verified Razorpay checkout.', 400, 'PLAN_MISMATCH');
  }

  payment.status = 'captured';
  payment.razorpayPaymentId = params.razorpay_payment_id;
  payment.paymentId = params.razorpay_payment_id;
  payment.razorpaySignature = params.razorpay_signature;
  payment.paymentMethod = payment.paymentMethod || 'razorpay';
  payment.verifiedAt = payment.verifiedAt || new Date();
  await payment.save();

  const existingSub = await Subscription.findOne({ studioId: params.studioId }).lean();
  const prevRzpSubId = existingSub?.razorpaySubscriptionId;

  const { studio, subscription } = await activateStudioPlan({
    studioId: params.studioId,
    planId: params.planId,
    billingCycle: params.billingCycle,
    userId: params.userId,
    razorpaySubscriptionId: params.razorpay_subscription_id,
  });

  // Cancel superseded Razorpay subscription on plan upgrade/switch so studio is not double-billed
  if (
    prevRzpSubId &&
    params.razorpay_subscription_id &&
    prevRzpSubId !== params.razorpay_subscription_id &&
    !prevRzpSubId.startsWith('sub_test_')
  ) {
    const client = getRazorpayClient();
    if (client) {
      await client.subscriptions.cancel(prevRzpSubId, false).catch((err) => {
        console.error('[Razorpay] Superseded subscription cancel warning:', err);
      });
    }
  }

  const invoiceNumber = await createPlatformInvoiceReceiptForPayment({
    paymentId: payment._id as mongoose.Types.ObjectId,
    studioId: params.studioId,
    planId: params.planId,
    billingCycle: params.billingCycle,
    amountInr: payment.amount,
    paymentReference: params.razorpay_payment_id,
    paymentMethod: 'Razorpay',
    periodStart: subscription.currentPeriodStart,
    periodEnd: subscription.currentPeriodEnd,
  });

  if (studio) {
    payment.invoiceNumber = invoiceNumber;
    await payment.save();
    await syncStudioSubscriptionToSupabase({
      studio,
      subscription,
      payment,
      eventType: 'payment.verified',
      providerEventId: `verify_${params.razorpay_payment_id}`,
      payload: { invoiceNumber },
    });
  }

  return { studio, subscription, invoiceNumber };
}

export async function cancelStudioSubscription(params: {
  studioId: string;
  userId: string;
  actorEmail?: string;
  actorRole?: string;
}): Promise<{ studio: IStudio; subscription: ISubscription }> {
  const studio = await Studio.findById(params.studioId);
  if (!studio) throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');
  const subscription = await ensureStudioSubscriptionRecord(studio._id);

  const rzpSubId = subscription.razorpaySubscriptionId || studio.razorpaySubscriptionId;
  const client = getRazorpayClient();
  if (client && rzpSubId && !rzpSubId.startsWith('sub_test_')) {
    try {
      await client.subscriptions.cancel(rzpSubId, true);
    } catch (err) {
      console.error('[Razorpay] Cancel subscription warning:', err);
    }
  }

  const now = new Date();
  const nextStatus = studio.planId === 'free' ? 'active' : 'canceled';

  studio.cancelAtPeriodEnd = true;
  studio.canceledAt = now;
  studio.subscriptionStatus = nextStatus;

  subscription.cancelAtPeriodEnd = true;
  subscription.canceledAt = now;
  subscription.status = nextStatus;

  await Promise.all([studio.save(), subscription.save()]);

  await recordActivity({
    studioId: studio._id,
    userId: params.userId,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: 'subscription.canceled',
    resourceType: 'Subscription',
    resourceId: String(subscription._id),
    details: { planId: studio.planId, razorpaySubscriptionId: rzpSubId },
  });

  await syncStudioSubscriptionToSupabase({
    studio,
    subscription,
    eventType: 'subscription.canceled',
    payload: { planId: studio.planId, razorpaySubscriptionId: rzpSubId || null },
  });

  return { studio, subscription };
}

export async function changeStudioPlan(params: {
  studioId: string;
  userId: string;
  planId: PlanId;
  billingCycle: BillingCycle;
}): Promise<
  | { requiresPayment: false; studio: IStudio | null; subscription: ISubscription }
  | {
      requiresPayment: true;
      checkout: Awaited<ReturnType<typeof createSubscriptionCheckout>>;
    }
> {
  if (params.planId === 'free') {
    throw new AppError(
      'The Free plan has been replaced by the 10-Day Free Starter Trial. Please choose Starter, Professional, or Business.',
      400,
      'FREE_PLAN_REMOVED'
    );
  }

  const checkout = await createSubscriptionCheckout({
    studioId: params.studioId,
    userId: params.userId,
    planId: params.planId,
    billingCycle: params.billingCycle,
  });

  return { requiresPayment: true, checkout };
}

interface RazorpayWebhookBody {
  event?: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        subscription_id?: string;
        amount?: number;
        method?: string;
        error_description?: string;
        notes?: Record<string, string>;
      };
    };
    subscription?: {
      entity?: {
        id?: string;
        plan_id?: string;
        customer_id?: string;
        current_start?: number;
        current_end?: number;
        notes?: Record<string, string>;
      };
    };
    invoice?: {
      entity?: {
        id?: string;
        subscription_id?: string;
        payment_id?: string;
        amount?: number;
        amount_paid?: number;
        notes?: Record<string, string>;
      };
    };
  };
}

export async function processRazorpayWebhook(params: {
  rawBody: Buffer;
  signatureHeader: string | undefined;
  eventIdHeader: string | undefined;
}): Promise<{ duplicate: boolean; event: string; eventId: string; status: 'processed' | 'ignored' }> {
  if (!verifyWebhookSignature(params.rawBody, params.signatureHeader)) {
    throw new AppError('Invalid Razorpay webhook signature.', 400, 'INVALID_WEBHOOK_SIGNATURE');
  }

  const payloadHash = crypto.createHash('sha256').update(params.rawBody).digest('hex');
  const eventId = params.eventIdHeader && params.eventIdHeader.trim() ? params.eventIdHeader.trim() : payloadHash;

  const parsed = JSON.parse(params.rawBody.toString('utf8')) as RazorpayWebhookBody;
  const eventName = parsed.event || 'unknown';

  // Idempotent claim via unique eventId index
  try {
    await WebhookEvent.create({
      eventId,
      eventType: eventName,
      payloadHash,
      status: 'processed',
      processedAt: new Date(),
    });
  } catch (err: unknown) {
    const mongoErr = err as { code?: number };
    if (mongoErr?.code === 11000) {
      return { duplicate: true, event: eventName, eventId, status: 'processed' };
    }
    throw err;
  }

  try {
    const paymentEntity = parsed.payload?.payment?.entity;
    const subEntity = parsed.payload?.subscription?.entity;
    const invoiceEntity = parsed.payload?.invoice?.entity;

    const rzpSubId =
      subEntity?.id || paymentEntity?.subscription_id || invoiceEntity?.subscription_id || undefined;
    const rzpOrderId = paymentEntity?.order_id || undefined;
    const rzpPayId = paymentEntity?.id || invoiceEntity?.payment_id || undefined;

    const resolveTargetContext = async () => {
      const payment =
        (rzpOrderId ? await Payment.findOne({ razorpayOrderId: rzpOrderId }) : null) ||
        (rzpPayId ? await Payment.findOne({ razorpayPaymentId: rzpPayId }) : null) ||
        (rzpSubId ? await Payment.findOne({ razorpaySubscriptionId: rzpSubId }).sort({ createdAt: -1 }) : null);

      let subDoc: ISubscription | null = rzpSubId
        ? await Subscription.findOne({ razorpaySubscriptionId: rzpSubId })
        : null;
      const notesStudioId =
        subEntity?.notes?.studioId || paymentEntity?.notes?.studioId || invoiceEntity?.notes?.studioId;

      const studioId =
        (payment ? String(payment.studioId) : undefined) ||
        (subDoc ? String(subDoc.studioId) : undefined) ||
        (notesStudioId && mongoose.isValidObjectId(notesStudioId) ? notesStudioId : undefined);

      if (studioId && !subDoc) {
        subDoc = await ensureStudioSubscriptionRecord(studioId);
      }

      return { payment, subDoc, studioId };
    };

    let handled = true;

    if (
      eventName === 'subscription.activated' ||
      eventName === 'subscription.charged' ||
      eventName === 'invoice.paid' ||
      eventName === 'payment.captured'
    ) {
      const { payment: existingPayment, subDoc, studioId } = await resolveTargetContext();
      if (studioId) {
        const studio = await Studio.findById(studioId).lean();
        const planId = (existingPayment?.planId ||
          (subEntity?.notes?.planId as PlanId | undefined) ||
          subDoc?.pendingPlanId ||
          subDoc?.planId ||
          studio?.pendingPlanId ||
          studio?.planId ||
          'starter') as PlanId;
        const billingCycle = (existingPayment?.billingCycle ||
          (subEntity?.notes?.billingCycle as BillingCycle | undefined) ||
          subDoc?.pendingBillingCycle ||
          subDoc?.billingCycle ||
          studio?.pendingBillingCycle ||
          studio?.billingCycle ||
          'monthly') as BillingCycle;

        const amountPaise = paymentEntity?.amount ?? invoiceEntity?.amount_paid ?? invoiceEntity?.amount;
        const amountInr =
          typeof amountPaise === 'number' && amountPaise > 0
            ? Math.round(amountPaise / 100)
            : getPlanAmountInr(planId, billingCycle);

        let payment = existingPayment;
        // Preserve prior captured or failed payment attempts when a new payment ID arrives (e.g. renewal or retry)
        if (
          payment &&
          (payment.status === 'captured' || payment.status === 'failed') &&
          (!rzpPayId || !payment.razorpayPaymentId || payment.razorpayPaymentId !== rzpPayId)
        ) {
          payment = null;
        }

        if (!payment) {
          payment = await Payment.create({
            studioId,
            subscriptionId: subDoc?._id,
            type: 'subscription',
            planId,
            billingCycle,
            amount: amountInr,
            currency: 'INR',
            status: 'captured',
            paymentId: rzpPayId,
            razorpayPaymentId: rzpPayId,
            razorpayOrderId: rzpOrderId,
            razorpaySubscriptionId: rzpSubId,
            razorpayEventId: eventId,
            paymentMethod: paymentEntity?.method || 'razorpay',
            verifiedAt: new Date(),
            rawPayload: parsed as unknown as Record<string, unknown>,
          });
        } else if (payment.status !== 'captured' || !payment.razorpayEventId) {
          payment.status = 'captured';
          if (rzpPayId) {
            payment.razorpayPaymentId = rzpPayId;
            payment.paymentId = rzpPayId;
          }
          if (rzpSubId && !payment.razorpaySubscriptionId) payment.razorpaySubscriptionId = rzpSubId;
          if (paymentEntity?.method) payment.paymentMethod = paymentEntity.method;
          payment.razorpayEventId = eventId;
          payment.verifiedAt = payment.verifiedAt || new Date();
          payment.rawPayload = parsed as unknown as Record<string, unknown>;
          await payment.save();
        }

        const periodStart = subEntity?.current_start ? new Date(subEntity.current_start * 1000) : undefined;
        const periodEnd = subEntity?.current_end ? new Date(subEntity.current_end * 1000) : undefined;

        const { subscription } = await activateStudioPlan({
          studioId,
          planId,
          billingCycle,
          userId: payment.userId ? String(payment.userId) : undefined,
          razorpaySubscriptionId: rzpSubId,
          razorpayCustomerId: subEntity?.customer_id,
          razorpayPlanId: subEntity?.plan_id,
          periodStart,
          periodEnd,
        });

        await createPlatformInvoiceReceiptForPayment({
          paymentId: payment._id as mongoose.Types.ObjectId,
          studioId,
          planId,
          billingCycle,
          amountInr: payment.amount,
          paymentReference: rzpPayId || rzpSubId || rzpOrderId,
          paymentMethod: paymentEntity?.method || 'Razorpay',
          periodStart: subscription.currentPeriodStart,
          periodEnd: subscription.currentPeriodEnd,
        });
      } else {
        handled = false;
      }
    } else if (eventName === 'payment.failed') {
      const { payment: matchedPayment, subDoc, studioId } = await resolveTargetContext();
      // Never overwrite an already-captured payment or a distinct payment attempt with 'failed'
      const payment =
        matchedPayment &&
        matchedPayment.status !== 'captured' &&
        (!rzpPayId || !matchedPayment.razorpayPaymentId || matchedPayment.razorpayPaymentId === rzpPayId)
          ? matchedPayment
          : null;

      if (payment) {
        payment.status = 'failed';
        if (rzpPayId) {
          payment.razorpayPaymentId = rzpPayId;
          payment.paymentId = rzpPayId;
        }
        payment.razorpayEventId = eventId;
        payment.failureReason = paymentEntity?.error_description || 'Payment failed';
        payment.rawPayload = parsed as unknown as Record<string, unknown>;
        await payment.save();

        await applyGracePeriod({
          studioId: payment.studioId,
          reason: payment.failureReason || 'A subscription payment failed.',
          razorpaySubscriptionId: rzpSubId,
        });
      } else if (studioId) {
        const planId = (subDoc?.planId || 'starter') as PlanId;
        const billingCycle = (subDoc?.billingCycle || 'monthly') as BillingCycle;
        const amountInr =
          paymentEntity?.amount && paymentEntity.amount > 0
            ? Math.round(paymentEntity.amount / 100)
            : getPlanAmountInr(planId, billingCycle);

        await Payment.create({
          studioId,
          subscriptionId: subDoc?._id,
          type: 'subscription',
          planId,
          billingCycle,
          amount: amountInr,
          currency: 'INR',
          status: 'failed',
          paymentId: rzpPayId,
          razorpayPaymentId: rzpPayId,
          razorpayOrderId: rzpOrderId,
          razorpaySubscriptionId: rzpSubId,
          razorpayEventId: eventId,
          paymentMethod: paymentEntity?.method || 'razorpay',
          failureReason: paymentEntity?.error_description || 'Payment failed',
          rawPayload: parsed as unknown as Record<string, unknown>,
        });

        await applyGracePeriod({
          studioId,
          reason: paymentEntity?.error_description || 'A subscription payment failed.',
          razorpaySubscriptionId: rzpSubId,
        });
      } else {
        handled = false;
      }
    } else if (eventName === 'subscription.pending') {
      const { studioId } = await resolveTargetContext();
      if (studioId) {
        const graceEnd = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        await Promise.all([
          Studio.findByIdAndUpdate(studioId, { subscriptionStatus: 'past_due', gracePeriodEnd: graceEnd }),
          Subscription.findOneAndUpdate(
            { studioId: new mongoose.Types.ObjectId(studioId) },
            { $set: { status: 'past_due', gracePeriodEnd: graceEnd } },
            { upsert: true }
          ),
        ]);
        await recordActivity({
          studioId,
          action: 'subscription.past_due',
          resourceType: 'Subscription',
          resourceId: rzpSubId,
          details: { eventId },
        });
      } else {
        handled = false;
      }
    } else if (eventName === 'subscription.halted') {
      const { studioId } = await resolveTargetContext();
      if (studioId) {
        await applyGracePeriod({
          studioId,
          reason: 'Subscription renewal halted due to payment failure.',
          razorpaySubscriptionId: rzpSubId,
        });
      } else {
        handled = false;
      }
    } else if (eventName === 'subscription.cancelled') {
      const { subDoc, studioId } = await resolveTargetContext();
      if (studioId) {
        const hasCapturedForSub = rzpSubId
          ? await Payment.exists({ studioId, razorpaySubscriptionId: rzpSubId, status: 'captured' })
          : false;
        if (subDoc?.status === 'trialing' && !hasCapturedForSub) {
          handled = false;
        } else {
          const now = new Date();
          await Promise.all([
            Studio.findByIdAndUpdate(studioId, {
              subscriptionStatus: 'canceled',
              cancelAtPeriodEnd: true,
              canceledAt: now,
            }),
            Subscription.findOneAndUpdate(
              { studioId: new mongoose.Types.ObjectId(studioId) },
              { $set: { status: 'canceled', cancelAtPeriodEnd: true, canceledAt: now } },
              { upsert: true }
            ),
          ]);
          await recordActivity({
            studioId,
            action: 'subscription.canceled',
            resourceType: 'Subscription',
            resourceId: rzpSubId,
            details: { source: 'webhook', eventId },
          });
        }
      } else {
        handled = false;
      }
    } else if (eventName === 'subscription.completed') {
      const { studioId } = await resolveTargetContext();
      if (studioId) {
        await Promise.all([
          Studio.findByIdAndUpdate(studioId, { subscriptionStatus: 'expired' }),
          Subscription.findOneAndUpdate(
            { studioId: new mongoose.Types.ObjectId(studioId) },
            { $set: { status: 'expired' } },
            { upsert: true }
          ),
        ]);
        await recordActivity({
          studioId,
          action: 'subscription.completed',
          resourceType: 'Subscription',
          resourceId: rzpSubId,
          details: { eventId },
        });
      } else {
        handled = false;
      }
    } else {
      handled = false;
    }

    if (!handled) {
      await WebhookEvent.updateOne({ eventId }, { $set: { status: 'ignored' } });
    }

    return {
      duplicate: false,
      event: eventName,
      eventId,
      status: handled ? 'processed' : 'ignored',
    };
  } catch (err) {
    // Allow Razorpay retries if processing threw an unexpected error
    await WebhookEvent.deleteOne({ eventId }).catch(() => {});
    throw err;
  }
}
