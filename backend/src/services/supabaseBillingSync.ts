import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseServerClient, isSupabaseServerConfigured } from './supabaseServer';
import { IPayment, IStudio, ISubscription, User } from '../models';
import { CANONICAL_PLANS } from '../config/plans';

function mapStudioStatusForSupabase(
  status: string | undefined
): 'active' | 'trialing' | 'past_due' | 'grace_period' | 'canceled' | 'expired' {
  if (
    status === 'active' ||
    status === 'trialing' ||
    status === 'past_due' ||
    status === 'grace_period' ||
    status === 'canceled' ||
    status === 'expired'
  ) {
    return status;
  }
  if (status === 'cancelled') return 'canceled';
  return 'active';
}

function mapPaymentStatusForSupabase(
  status: string | undefined
): 'created' | 'authorized' | 'captured' | 'failed' | 'refunded' {
  if (
    status === 'created' ||
    status === 'authorized' ||
    status === 'captured' ||
    status === 'failed' ||
    status === 'refunded'
  ) {
    return status;
  }
  return 'created';
}

export async function resolveSupabaseStudioIdForOwner(studio: IStudio): Promise<string | null> {
  if (!isSupabaseServerConfigured()) return null;

  const owner = await User.findById(studio.ownerId).select('supabaseUserId email name').lean();
  if (!owner?.supabaseUserId) return null;

  const supabase = getSupabaseServerClient() as unknown as SupabaseClient;
  const { data: existingStudio } = await supabase
    .from('studios')
    .select('id')
    .eq('owner_id', owner.supabaseUserId)
    .maybeSingle();

  if (existingStudio?.id) {
    return existingStudio.id;
  }

  const slug = `${studio.slug}-${owner.supabaseUserId.slice(0, 6)}`.toLowerCase();
  const { data: created, error } = await supabase
    .from('studios')
    .insert({
      owner_id: owner.supabaseUserId,
      name: studio.name,
      slug,
      contact_email: studio.contactEmail || owner.email,
      plan_id: studio.planId || 'free',
      subscription_status: mapStudioStatusForSupabase(studio.subscriptionStatus),
      billing_cycle: studio.billingCycle || 'monthly',
      storage_used_bytes: studio.storageUsedBytes || 0,
      storage_quota_bytes: studio.storageQuotaBytes || CANONICAL_PLANS.free.storageQuotaBytes,
      max_galleries: studio.maxGalleries ?? CANONICAL_PLANS.free.maxGalleries,
    })
    .select('id')
    .single();

  if (error || !created?.id) {
    return null;
  }

  await supabase.from('studio_members').upsert(
    {
      studio_id: created.id,
      user_id: owner.supabaseUserId,
      role: 'owner',
    },
    { onConflict: 'studio_id,user_id' }
  );

  return created.id;
}

export async function syncStudioSubscriptionToSupabase(params: {
  studio: IStudio;
  subscription: ISubscription;
  payment?: IPayment | null;
  eventType?: string;
  providerEventId?: string;
  payload?: Record<string, unknown>;
}): Promise<void> {
  if (!isSupabaseServerConfigured()) return;

  try {
    const supabaseStudioId = await resolveSupabaseStudioIdForOwner(params.studio);
    if (!supabaseStudioId) return;

    const supabase = getSupabaseServerClient() as unknown as SupabaseClient;
    const { studio, subscription, payment } = params;
    const status = mapStudioStatusForSupabase(subscription.status || studio.subscriptionStatus);

    await supabase
      .from('studios')
      .update({
        plan_id: studio.planId,
        subscription_status: status,
        billing_cycle: studio.billingCycle,
        current_period_start: studio.currentPeriodStart?.toISOString() || new Date().toISOString(),
        current_period_end: studio.currentPeriodEnd ? studio.currentPeriodEnd.toISOString() : null,
        grace_period_end: studio.gracePeriodEnd ? studio.gracePeriodEnd.toISOString() : null,
        cancel_at_period_end: Boolean(studio.cancelAtPeriodEnd),
        canceled_at: studio.canceledAt ? studio.canceledAt.toISOString() : null,
        razorpay_customer_id: studio.razorpayCustomerId || null,
        razorpay_subscription_id: studio.razorpaySubscriptionId || null,
        pending_plan_id: studio.pendingPlanId || null,
        pending_billing_cycle: studio.pendingBillingCycle || null,
        storage_used_bytes: studio.storageUsedBytes || 0,
        storage_quota_bytes: studio.storageQuotaBytes || CANONICAL_PLANS.free.storageQuotaBytes,
        max_galleries: studio.maxGalleries ?? CANONICAL_PLANS.free.maxGalleries,
        white_label_enabled: Boolean(studio.whiteLabelEnabled),
      })
      .eq('id', supabaseStudioId);

    const { data: sbSub } = await supabase
      .from('subscriptions')
      .upsert(
        {
          studio_id: supabaseStudioId,
          plan_id: subscription.planId,
          status,
          billing_cycle: subscription.billingCycle,
          razorpay_subscription_id: subscription.razorpaySubscriptionId || null,
          razorpay_customer_id: subscription.razorpayCustomerId || null,
          razorpay_plan_id: subscription.razorpayPlanId || null,
          current_period_start: subscription.currentPeriodStart?.toISOString() || new Date().toISOString(),
          current_period_end: subscription.currentPeriodEnd ? subscription.currentPeriodEnd.toISOString() : null,
          grace_period_end: subscription.gracePeriodEnd ? subscription.gracePeriodEnd.toISOString() : null,
          cancel_at_period_end: Boolean(subscription.cancelAtPeriodEnd),
          canceled_at: subscription.canceledAt ? subscription.canceledAt.toISOString() : null,
          pending_plan_id: subscription.pendingPlanId || null,
          pending_billing_cycle: subscription.pendingBillingCycle || null,
        },
        { onConflict: 'studio_id' }
      )
      .select('id')
      .single();

    await supabase.from('storage_usage').upsert(
      {
        studio_id: supabaseStudioId,
        total_quota: studio.storageQuotaBytes || CANONICAL_PLANS.free.storageQuotaBytes,
        used_storage: studio.storageUsedBytes || 0,
        reserved_storage: 0,
      },
      { onConflict: 'studio_id' }
    );

    let supabasePaymentId: string | null = null;
    if (payment) {
      const paymentLookupKey = payment.razorpayPaymentId || payment.razorpayOrderId || payment.paymentId;
      const paymentRow = {
        studio_id: supabaseStudioId,
        subscription_id: sbSub?.id || null,
        provider: 'razorpay',
        payment_id: payment.paymentId || payment.razorpayPaymentId || null,
        provider_payment_id: payment.razorpayPaymentId || null,
        provider_order_id: payment.razorpayOrderId || null,
        provider_subscription_id: payment.razorpaySubscriptionId || null,
        provider_event_id: payment.razorpayEventId || null,
        provider_signature: payment.razorpaySignature || null,
        type: 'subscription' as const,
        plan_id: payment.planId,
        billing_cycle: payment.billingCycle,
        amount: payment.amount,
        currency: payment.currency || 'INR',
        status: mapPaymentStatusForSupabase(payment.status),
        payment_method: payment.paymentMethod || null,
        invoice_number: payment.invoiceNumber || null,
        paid_at: payment.verifiedAt ? payment.verifiedAt.toISOString() : null,
        verified_at: payment.verifiedAt ? payment.verifiedAt.toISOString() : null,
        failure_reason: payment.failureReason || null,
        metadata: payment.rawPayload || {},
      };

      let existingPaymentId: string | null = null;
      if (payment.razorpayOrderId) {
        const { data: byOrder } = await supabase
          .from('payments')
          .select('id')
          .eq('studio_id', supabaseStudioId)
          .eq('provider_order_id', payment.razorpayOrderId)
          .maybeSingle();
        existingPaymentId = byOrder?.id || null;
      }
      if (!existingPaymentId && paymentLookupKey) {
        const { data: byPay } = await supabase
          .from('payments')
          .select('id')
          .eq('studio_id', supabaseStudioId)
          .eq('provider_payment_id', paymentLookupKey)
          .maybeSingle();
        existingPaymentId = byPay?.id || null;
      }

      if (existingPaymentId) {
        const { data: updatedPay } = await supabase
          .from('payments')
          .update(paymentRow)
          .eq('id', existingPaymentId)
          .select('id')
          .single();
        supabasePaymentId = updatedPay?.id || existingPaymentId;
      } else {
        const { data: insertedPay } = await supabase
          .from('payments')
          .insert(paymentRow)
          .select('id')
          .single();
        supabasePaymentId = insertedPay?.id || null;
      }
    }

    if (params.eventType) {
      await supabase
        .from('subscription_events' as never)
        .insert({
          studio_id: supabaseStudioId,
          subscription_id: sbSub?.id || null,
          payment_id: supabasePaymentId,
          event_type: params.eventType,
          provider_event_id: params.providerEventId || null,
          plan_id: subscription.planId,
          status,
          payload: params.payload || {},
        } as never);
    }
  } catch (err) {
    console.warn('[SupabaseBillingSync] Non-fatal sync warning:', err instanceof Error ? err.message : err);
  }
}
