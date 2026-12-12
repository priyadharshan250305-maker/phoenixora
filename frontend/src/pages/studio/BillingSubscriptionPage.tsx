import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, CreditCard, ShieldCheck, XCircle } from 'lucide-react';
import { ApiError, api } from '@/lib/api';
import { getStudioCache, setStudioCache, STUDIO_CACHE_KEYS } from '@/lib/studioCache';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { CANONICAL_PLANS, cn, formatDate, formatINR, PLAN_MAP } from '@/lib/constants';
import { useTrialCountdown } from '@/lib/trialTimer';
import { BillingCycle, PaymentRecord, PlanDefinition, PlanId, PlatformInvoice, Subscription } from '@/types';
import { Modal } from '@/components/ui/Modal';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { TrialStatusBanner } from '@/components/ui/TrialStatusBanner';

async function withBillingFallback<T>(primary: () => Promise<T>, fallback: () => Promise<T>): Promise<T> {
  try {
    return await primary();
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return fallback();
    }
    throw err;
  }
}

export const BillingSubscriptionPage: React.FC = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [plans, setPlans] = useState<PlanDefinition[]>(
    () => getStudioCache<PlanDefinition[]>(STUDIO_CACHE_KEYS.billingPlans) ?? CANONICAL_PLANS
  );
  const [subscription, setSubscription] = useState<Subscription | null>(
    () => getStudioCache<Subscription>(STUDIO_CACHE_KEYS.billingSubscription) ?? null
  );
  const [payments, setPayments] = useState<PaymentRecord[]>(
    () => getStudioCache<PaymentRecord[]>(STUDIO_CACHE_KEYS.billingPayments) ?? []
  );
  const [invoices, setInvoices] = useState<PlatformInvoice[]>(
    () => getStudioCache<PlatformInvoice[]>(STUDIO_CACHE_KEYS.billingInvoices) ?? []
  );
  const [cycle, setCycle] = useState<BillingCycle>(
    () => getStudioCache<Subscription>(STUDIO_CACHE_KEYS.billingSubscription)?.billingCycle ?? 'monthly'
  );
  const [loading, setLoading] = useState(
    () => getStudioCache<Subscription>(STUDIO_CACHE_KEYS.billingSubscription) === undefined
  );

  const [checkoutState, setCheckoutState] = useState<{
    open: boolean;
    plan?: PlanDefinition;
    orderId?: string;
    subscriptionId?: string;
    amountInr?: number;
  }>({ open: false });
  const [verifying, setVerifying] = useState(false);
  const [startingPlanId, setStartingPlanId] = useState<PlanId | null>(null);

  const loadBilling = useCallback(async () => {
    const hasCached = getStudioCache<Subscription>(STUDIO_CACHE_KEYS.billingSubscription) !== undefined;
    if (!hasCached) setLoading(true);
    try {
      const [planRes, subResult] = await Promise.all([
        api.billing.plans().catch(() => CANONICAL_PLANS),
        (async () => {
          try {
            const [cur, hist] = await Promise.all([
              api.subscriptions.current(),
              api.subscriptions.history().catch(() => ({ payments: [], invoices: [] })),
            ]);
            return {
              subscription: cur.subscription,
              payments: hist.payments,
              invoices: hist.invoices,
            };
          } catch (err) {
            if (err instanceof ApiError && err.status === 404) {
              return api.billing.subscription().catch(() => null);
            }
            return api.billing.subscription().catch(() => null);
          }
        })(),
      ]);
      if (Array.isArray(planRes) && planRes.length > 0) {
        setStudioCache(STUDIO_CACHE_KEYS.billingPlans, planRes);
        setPlans(planRes);
      }
      if (subResult?.subscription) {
        setStudioCache(STUDIO_CACHE_KEYS.billingSubscription, subResult.subscription);
        setSubscription(subResult.subscription);
        setCycle(subResult.subscription.billingCycle || 'monthly');
      }
      if (Array.isArray(subResult?.payments)) {
        setStudioCache(STUDIO_CACHE_KEYS.billingPayments, subResult.payments);
        setPayments(subResult.payments);
      }
      if (Array.isArray(subResult?.invoices)) {
        setStudioCache(STUDIO_CACHE_KEYS.billingInvoices, subResult.invoices);
        setInvoices(subResult.invoices);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  const verifyPayment = async (payload: {
    razorpay_payment_id: string;
    razorpay_subscription_id?: string;
    razorpay_order_id?: string;
    razorpay_signature: string;
    planId: PlanId;
    billingCycle: BillingCycle;
  }) => {
    await withBillingFallback(
      () => api.subscriptions.verify(payload),
      () => api.billing.verify(payload)
    );
  };

  const startUpgrade = async (plan: PlanDefinition) => {
    setStartingPlanId(plan.id);
    try {
      const init = await withBillingFallback(
        () => api.billing.subscribe({ planId: plan.id, billingCycle: cycle }),
        () => api.subscriptions.create({ planId: plan.id, billingCycle: cycle })
      );

      if (!init.requiresPayment) {
        toast(`Switched to ${plan.name} plan!`, { variant: 'success' });
        await loadBilling();
        return;
      }

      const fallbackAmount = cycle === 'monthly' ? plan.monthlyPriceInr : plan.annualPriceInr;
      const amountInr = init.amountInr ?? fallbackAmount;

      if (init.mode !== 'test_simulation' && !init.testMode && init.keyId && typeof window !== 'undefined' && typeof window.Razorpay === 'function') {
        const rzp = new window.Razorpay({
          key: init.keyId,
          amount: init.subscriptionId ? undefined : Math.round(amountInr * 100),
          currency: init.currency || 'INR',
          name: 'PHOENIXORA',
          description: `${plan.name} Plan (${cycle})`,
          subscription_id: init.subscriptionId || undefined,
          order_id: init.subscriptionId ? undefined : init.orderId,
          prefill: {
            name: user?.name,
            email: user?.email,
          },
          theme: { color: '#F59E0B' },
          handler: async (response) => {
            setVerifying(true);
            try {
              await verifyPayment({
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_subscription_id: response.razorpay_subscription_id || init.subscriptionId || undefined,
                razorpay_order_id: response.razorpay_order_id || init.orderId || undefined,
                razorpay_signature: response.razorpay_signature,
                planId: plan.id,
                billingCycle: cycle,
              });
              toast('Payment verified & plan activated!', { variant: 'success' });
              await loadBilling();
            } catch (err) {
              toast('Payment verification failed', {
                description: err instanceof Error ? err.message : 'Error',
                variant: 'error',
              });
            } finally {
              setVerifying(false);
            }
          },
          modal: {
            ondismiss: () => {
              toast('Checkout cancelled', { variant: 'info' });
            },
          },
        });
        rzp.on?.('payment.failed', () => {
          toast('Payment failed in Razorpay Checkout', { variant: 'error' });
        });
        rzp.open();
        return;
      }

      setCheckoutState({
        open: true,
        plan,
        orderId: init.orderId || `order_test_${Date.now()}`,
        subscriptionId: init.subscriptionId,
        amountInr,
      });
    } catch (err) {
      toast('Could not initiate Razorpay checkout', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setStartingPlanId(null);
    }
  };

  const handleCompleteTestPayment = async () => {
    if (!checkoutState.plan || !checkoutState.orderId) return;
    setVerifying(true);
    try {
      const sim = await api.billing.testSimulatePayment(checkoutState.orderId);
      await verifyPayment({
        razorpay_payment_id: sim.razorpay_payment_id,
        razorpay_order_id: sim.razorpay_order_id,
        razorpay_subscription_id: checkoutState.subscriptionId,
        razorpay_signature: sim.razorpay_signature,
        planId: checkoutState.plan.id,
        billingCycle: cycle,
      });
      toast('Payment verified & plan activated!', { variant: 'success' });
      setCheckoutState({ open: false });
      await loadBilling();
    } catch (err) {
      toast('Payment verification failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setVerifying(false);
    }
  };

  const handleCancelSubscription = async () => {
    try {
      await withBillingFallback<unknown>(
        () => api.subscriptions.cancel(),
        () => api.billing.cancel()
      );
      toast('Subscription cancelled at end of period', { variant: 'info' });
      await loadBilling();
    } catch (err) {
      toast('Could not cancel subscription', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const currentPlan = PLAN_MAP[(subscription?.planId as PlanId) || 'starter'] || PLAN_MAP.starter;
  const isTrialing = subscription?.status === 'trialing';
  const isTrialExpired = subscription?.status === 'expired';
  const { daysRemaining: trialDaysRemaining } = useTrialCountdown(
    subscription?.currentPeriodEnd,
    isTrialing
  );
  const visiblePlans = plans.filter((p) => p.id !== 'free');

  if (!subscription) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">Subscription &amp; Billing</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Manage your PHOENIXORA plan, Razorpay billing cycle, and invoice history.
          </p>
        </div>
        <div className="glass-panel p-12 text-center text-sm text-[#94A3B8]">
          Loading subscription &amp; billing…
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">Subscription &amp; Billing</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Manage your PHOENIXORA plan, Razorpay billing cycle, and invoice history.
          </p>
        </div>
        {isTrialing && (
          <TrialStatusBanner
            currentPeriodEnd={subscription.currentPeriodEnd}
            onAction={() => void startUpgrade(PLAN_MAP.starter)}
            actionLabel="Upgrade"
          />
        )}
      </div>

      {/* 10-Day Starter Trial / Expired Banner */}

      {isTrialExpired && (
        <div className="glass-panel p-4 border-rose-500/40 bg-rose-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-rose-200">Your 10-Day Starter Trial Has Expired</p>
              <p className="text-xs text-rose-200/80">
                {subscription.currentPeriodEnd
                  ? `Trial ended on ${formatDate(subscription.currentPeriodEnd)}. `
                  : ''}
                Choose Starter, Professional, or Business below to keep uploading and managing galleries.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void startUpgrade(PLAN_MAP.starter)}
            className="btn-primary py-2 px-4 text-xs shrink-0"
          >
            Upgrade Now
          </button>
        </div>
      )}

      {/* Grace Period Banner */}
      {(subscription.status === 'grace_period' || subscription.status === 'past_due') && (
        <div className="glass-panel p-4 border-rose-500/40 bg-rose-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-rose-200">Subscription Grace Period Active</p>
              <p className="text-xs text-rose-200/80">
                Complete renewal before {formatDate(subscription.gracePeriodEnd)} to retain full upload and gallery quotas.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void startUpgrade(currentPlan)}
            className="btn-primary py-2 px-4 text-xs shrink-0"
          >
            Renew Now
          </button>
        </div>
      )}

      {/* Current Subscription Summary */}
      <div className="glass-panel p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="flex items-center gap-3">
            <span className="text-xs font-bold uppercase tracking-wider text-[#F59E0B]">Current Plan</span>
            <StatusBadge status={subscription.status} />
          </div>
          <h2 className="text-2xl font-extrabold">
            {currentPlan.name}{' '}
            {isTrialing
              ? `(10-Day Free Trial – ${trialDaysRemaining} ${trialDaysRemaining === 1 ? 'Day' : 'Days'} Remaining)`
              : `(${subscription.billingCycle})`}
          </h2>
          <p className="text-xs text-[#94A3B8]">
            {currentPlan.storageLabel} Cloudflare R2 Storage • {currentPlan.galleryLabel}
            {isTrialing && subscription.currentPeriodStart && ` • Trial started ${formatDate(subscription.currentPeriodStart)}`}
            {isTrialing && subscription.currentPeriodEnd && ` • Trial expires ${formatDate(subscription.currentPeriodEnd)} (${trialDaysRemaining} ${trialDaysRemaining === 1 ? 'day' : 'days'} left)`}
            {!isTrialing && subscription.currentPeriodEnd && ` • ${isTrialExpired ? 'Ended' : 'Renews'} ${formatDate(subscription.currentPeriodEnd)}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center p-1 rounded-xl bg-[#080B14] border border-white/10">
            <button
              type="button"
              onClick={() => setCycle('monthly')}
              className={cn(
                'px-3.5 py-1.5 rounded-lg text-xs font-semibold',
                cycle === 'monthly' ? 'bg-[#F59E0B] text-[#080B14]' : 'text-[#94A3B8]'
              )}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setCycle('annual')}
              className={cn(
                'px-3.5 py-1.5 rounded-lg text-xs font-semibold',
                cycle === 'annual' ? 'bg-[#F59E0B] text-[#080B14]' : 'text-[#94A3B8]'
              )}
            >
              Annual
            </button>
          </div>

          {subscription.status === 'active' && !subscription.cancelAtPeriodEnd && (
            <button
              type="button"
              onClick={() => void handleCancelSubscription()}
              className="btn-secondary py-2 px-3.5 text-xs text-rose-300 border-rose-500/30 hover:bg-rose-500/10"
            >
              <XCircle className="w-3.5 h-3.5" />
              Cancel Subscription
            </button>
          )}
          {subscription.cancelAtPeriodEnd && (
            <span className="px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-500/10 text-amber-300 border border-amber-500/30">
              Cancels at period end
            </span>
          )}
        </div>
      </div>

      {/* 3 Plan Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {visiblePlans.map((plan) => {
          const isCurrent =
            subscription.planId === plan.id &&
            subscription.billingCycle === cycle &&
            subscription.status === 'active';
          const isTrialOnThisPlan = isTrialing && subscription.planId === plan.id;
          const price = cycle === 'monthly' ? plan.monthlyPriceInr : plan.annualPriceInr;
          return (
            <div
              key={plan.id}
              className={cn(
                'glass-panel p-5 flex flex-col justify-between',
                isCurrent && 'border-[#F59E0B] shadow-amber'
              )}
            >
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-bold">{plan.name}</h3>
                  {isCurrent && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      CURRENT
                    </span>
                  )}
                </div>
                <p className="mt-2 text-2xl font-extrabold">
                  {formatINR(price)}
                  <span className="text-xs font-normal text-[#94A3B8]">
                    /{cycle === 'monthly' ? 'mo' : 'yr'}
                  </span>
                </p>
                <p className="mt-1 text-xs font-mono text-[#60A5FA]">
                  {plan.storageLabel} • {plan.galleryLabel}
                </p>
                <ul className="mt-4 space-y-2">
                  {(plan.features || []).map((f) => (
                    <li key={f} className="flex items-start gap-2 text-xs text-[#94A3B8]">
                      <Check className="w-3.5 h-3.5 text-[#F59E0B] shrink-0 mt-0.5" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                disabled={isCurrent || loading || startingPlanId !== null}
                onClick={() => void startUpgrade(plan)}
                className={cn(
                  'mt-6 w-full justify-center text-xs',
                  isCurrent ? 'btn-secondary opacity-60' : 'btn-primary'
                )}
              >
                {startingPlanId === plan.id
                  ? 'Opening Razorpay…'
                  : isCurrent
                    ? 'Active Plan'
                    : isTrialOnThisPlan
                      ? `Subscribe to ${plan.name}`
                      : `Upgrade to ${plan.name}`}
              </button>
            </div>
          );
        })}
      </div>

      {/* Payment History */}
      <div className="glass-panel overflow-hidden">
        <div className="p-5 border-b border-white/10">
          <h3 className="text-base font-bold">Payment &amp; Invoice History</h3>
        </div>
        {payments.length === 0 ? (
          <p className="p-8 text-center text-xs text-[#94A3B8]">No billing transactions recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#080B14]/70 text-xs uppercase text-[#94A3B8]">
                <tr>
                  <th className="py-3 px-5">Date</th>
                  <th className="py-3 px-5">Plan</th>
                  <th className="py-3 px-5">Amount</th>
                  <th className="py-3 px-5">Payment ID</th>
                  <th className="py-3 px-5">Receipt / Invoice</th>
                  <th className="py-3 px-5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {payments.map((pay) => {
                  const paymentRef = pay.razorpayPaymentId || pay.paymentId || pay.razorpayOrderId;
                  const matchedInv = invoices.find(
                    (inv) =>
                      (pay.invoiceNumber && inv.invoiceNumber === pay.invoiceNumber) ||
                      (paymentRef && inv.paymentReference === paymentRef)
                  );
                  const receiptRef = pay.invoiceNumber || matchedInv?.invoiceNumber || '—';
                  return (
                    <tr key={pay.id || pay._id}>
                      <td className="py-3 px-5 text-xs text-[#94A3B8]">{formatDate(pay.createdAt)}</td>
                      <td className="py-3 px-5 text-xs font-semibold uppercase">
                        {pay.planId} ({pay.billingCycle})
                      </td>
                      <td className="py-3 px-5 font-mono text-xs text-[#F59E0B]">
                        {formatINR(pay.amountInr)}
                      </td>
                      <td className="py-3 px-5 font-mono text-xs text-[#94A3B8]">
                        {paymentRef || '—'}
                      </td>
                      <td className="py-3 px-5 font-mono text-xs text-[#60A5FA]">
                        {receiptRef}
                      </td>
                      <td className="py-3 px-5">
                        <StatusBadge status={pay.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Razorpay Test Checkout Modal */}
      <Modal
        open={checkoutState.open}
        onClose={() => setCheckoutState({ open: false })}
        title="Razorpay Test Checkout"
        subtitle="PHOENIXORA Subscription Verification Flow"
        size="sm"
      >
        {checkoutState.plan && (
          <div className="space-y-4">
            <div className="rounded-xl bg-[#080B14] border border-white/10 p-4 space-y-2">
              <div className="flex justify-between text-xs text-[#94A3B8]">
                <span>Selected Plan</span>
                <span className="font-bold text-[#F8FAFC]">{checkoutState.plan.name}</span>
              </div>
              <div className="flex justify-between text-xs text-[#94A3B8]">
                <span>Billing Cycle</span>
                <span className="capitalize text-[#F8FAFC]">{cycle}</span>
              </div>
              <div className="flex justify-between text-xs text-[#94A3B8]">
                <span>Razorpay Order ID</span>
                <span className="font-mono text-[#60A5FA]">{checkoutState.orderId}</span>
              </div>
              <div className="pt-2 border-t border-white/10 flex justify-between items-center">
                <span className="text-sm font-semibold">Amount Payable</span>
                <span className="text-xl font-extrabold text-[#F59E0B] font-mono">
                  {formatINR(checkoutState.amountInr || 0)}
                </span>
              </div>
            </div>

            <div className="rounded-xl bg-[#3B82F6]/10 border border-[#3B82F6]/25 p-3 flex items-start gap-2.5 text-xs text-[#94A3B8]">
              <ShieldCheck className="w-4 h-4 text-[#60A5FA] shrink-0 mt-0.5" />
              <span>
                Test Mode: Completing checkout dispatches signed test credentials to{' '}
                <code className="text-[#F8FAFC]">POST /api/subscriptions/verify</code>.
              </span>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCheckoutState({ open: false })}
                className="btn-secondary text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={verifying}
                onClick={() => void handleCompleteTestPayment()}
                className="btn-primary text-xs"
              >
                <CreditCard className="w-4 h-4" />
                {verifying ? 'Verifying…' : 'Simulate Razorpay Success'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
