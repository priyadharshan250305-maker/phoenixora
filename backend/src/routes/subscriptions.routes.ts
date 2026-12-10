import crypto from 'crypto';
import { Request, Response, Router } from 'express';
import { z } from 'zod';
import { CANONICAL_PLANS, PLAN_ORDER } from '../config/plans';
import { isRazorpayConfigured } from '../config/env';
import { Payment, PlatformInvoice, Studio } from '../models';
import { AuthenticatedRequest, requireAuth, requireRole, resolveStudioId } from '../middleware/auth';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { subscriptionLimiter } from '../middleware/rateLimiter';
import {
  cancelStudioSubscription,
  changeStudioPlan,
  computeRazorpayOrderSignature,
  computeRazorpaySubscriptionSignature,
  createSubscriptionCheckout,
  processRazorpayWebhook,
  resolveEffectiveSubscriptionState,
  verifyAndCaptureSubscriptionPayment,
} from '../services/razorpay';
import { ensureStorageUsage } from '../services/storageUsage';

const router = Router();
router.use(subscriptionLimiter);

const planCycleSchema = z.object({
  planId: z.enum(['free', 'starter', 'professional', 'business']),
  billingCycle: z.enum(['monthly', 'annual']).default('monthly'),
});

router.get('/plans', (_req, res) => {
  res.json({
    success: true,
    plans: PLAN_ORDER.map((id) => CANONICAL_PLANS[id]),
  });
});

router.get(
  '/current',
  requireAuth,
  requireRole('studio_owner', 'studio_team', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const [{ studio, subscription, effectiveStatus }, usage] = await Promise.all([
      resolveEffectiveSubscriptionState(studioId),
      ensureStorageUsage(studioId),
    ]);

    const percentUsed =
      usage.totalQuota > 0
        ? Math.min(100, Number(((usage.usedStorage / usage.totalQuota) * 100).toFixed(2)))
        : 0;

    res.json({
      success: true,
      subscription: {
        ...subscription.toObject(),
        id: String(subscription._id),
        studioId: String(studio._id),
        plan: CANONICAL_PLANS[subscription.planId],
        status: effectiveStatus,
        maxGalleries: studio.maxGalleries,
        storageUsedBytes: usage.usedStorage,
        storageQuotaBytes: usage.totalQuota,
      },
      storageUsage: {
        ...usage.toObject(),
        id: String(usage._id),
        percentUsed,
      },
    });
  })
);

router.get(
  '/history',
  requireAuth,
  requireRole('studio_owner', 'studio_team', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const [payments, invoices] = await Promise.all([
      Payment.find({ studioId, type: 'subscription' }).sort({ createdAt: -1 }).limit(50).lean(),
      PlatformInvoice.find({ studioId }).sort({ invoiceDate: -1 }).limit(50).lean(),
    ]);

    res.json({
      success: true,
      payments: payments.map((p) => ({ ...p, id: String(p._id) })),
      invoices: invoices.map((inv) => ({ ...inv, id: String(inv._id) })),
    });
  })
);

router.post(
  '/create',
  requireAuth,
  requireRole('studio_owner', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = planCycleSchema.parse(req.body);

    if (body.planId === 'free') {
      throw new AppError(
        'The Free plan has been replaced by the 10-Day Free Starter Trial. Please select Starter, Professional, or Business.',
        400,
        'FREE_PLAN_REMOVED'
      );
    }

    const checkout = await createSubscriptionCheckout({
      studioId,
      userId: String(req.user!._id),
      planId: body.planId,
      billingCycle: body.billingCycle,
    });

    res.status(201).json({
      success: true,
      requiresPayment: true,
      ...checkout,
      checkout,
    });
  })
);

router.post(
  '/test-simulate-payment',
  requireAuth,
  requireRole('studio_owner', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (isRazorpayConfigured) {
      throw new AppError('Test simulation disabled when live Razorpay keys are configured.', 403, 'SIMULATION_DISABLED');
    }
    const studioId = resolveStudioId(req);
    const body = z
      .object({
        subscriptionId: z.string().min(1).optional(),
        orderId: z.string().min(1).optional(),
      })
      .parse(req.body);

    if (!body.subscriptionId && !body.orderId) {
      throw new AppError('subscriptionId or orderId is required.', 400, 'MISSING_RAZORPAY_ID');
    }

    const query: Record<string, unknown> = { studioId, status: 'created' };
    if (body.subscriptionId) query.razorpaySubscriptionId = body.subscriptionId;
    else query.razorpayOrderId = body.orderId;

    const payment = await Payment.findOne(query);
    if (!payment) {
      throw new AppError('Pending subscription payment record not found.', 404, 'ORDER_NOT_FOUND');
    }

    const paymentId = `pay_test_${crypto.randomBytes(6).toString('hex')}`;
    const signature = body.subscriptionId
      ? computeRazorpaySubscriptionSignature(body.subscriptionId, paymentId)
      : computeRazorpayOrderSignature(body.orderId!, paymentId);

    res.json({
      success: true,
      razorpay_payment_id: paymentId,
      ...(body.subscriptionId ? { razorpay_subscription_id: body.subscriptionId } : {}),
      ...(body.orderId ? { razorpay_order_id: body.orderId } : {}),
      razorpay_signature: signature,
    });
  })
);

router.post(
  '/verify',
  requireAuth,
  requireRole('studio_owner', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = z
      .object({
        razorpay_payment_id: z.string().min(1),
        razorpay_order_id: z.string().nullish(),
        razorpay_subscription_id: z.string().nullish(),
        razorpay_signature: z.string().min(1),
        planId: z.enum(['free', 'starter', 'professional', 'business']),
        billingCycle: z.enum(['monthly', 'annual']),
      })
      .parse(req.body);

    const result = await verifyAndCaptureSubscriptionPayment({
      studioId,
      userId: String(req.user!._id),
      razorpay_payment_id: body.razorpay_payment_id,
      razorpay_order_id: body.razorpay_order_id ?? undefined,
      razorpay_subscription_id: body.razorpay_subscription_id ?? undefined,
      razorpay_signature: body.razorpay_signature,
      planId: body.planId,
      billingCycle: body.billingCycle,
    });

    res.json({
      success: true,
      verified: true,
      message: `Verified payment and activated ${CANONICAL_PLANS[body.planId].name} plan.`,
      studio: result.studio,
      subscription: result.subscription,
      invoiceNumber: result.invoiceNumber,
    });
  })
);

router.post(
  '/cancel',
  requireAuth,
  requireRole('studio_owner', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const { studio, subscription } = await cancelStudioSubscription({
      studioId,
      userId: String(req.user!._id),
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
    });

    res.json({
      success: true,
      message: 'Subscription marked for cancellation at period end.',
      subscriptionStatus: studio.subscriptionStatus,
      cancelAtPeriodEnd: studio.cancelAtPeriodEnd,
      subscription,
    });
  })
);

router.post(
  '/change-plan',
  requireAuth,
  requireRole('studio_owner', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = planCycleSchema.parse(req.body);

    const result = await changeStudioPlan({
      studioId,
      userId: String(req.user!._id),
      planId: body.planId,
      billingCycle: body.billingCycle,
    });

    if (!result.requiresPayment) {
      const studio = await Studio.findById(studioId).lean();
      res.json({
        success: true,
        requiresPayment: false,
        message: 'Downgraded to Free plan.',
        studio,
        subscription: result.subscription,
      });
      return;
    }

    res.json({
      success: true,
      requiresPayment: true,
      message: 'Subscription checkout created. Complete Razorpay verification to activate plan.',
      ...result.checkout,
      checkout: result.checkout,
    });
  })
);

export const canonicalRazorpayWebhookHandler = asyncHandler(async (req: Request, res: Response) => {
  const signature = req.headers['x-razorpay-signature'] as string | undefined;
  const eventIdHeader = req.headers['x-razorpay-event-id'] as string | undefined;
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));

  const outcome = await processRazorpayWebhook({
    rawBody,
    signatureHeader: signature,
    eventIdHeader,
  });

  res.json({
    success: true,
    received: true,
    duplicate: outcome.duplicate,
    event: outcome.event,
    eventId: outcome.eventId,
    status: outcome.status,
  });
});

export default router;
