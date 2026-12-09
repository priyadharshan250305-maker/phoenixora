import React, { useState } from 'react';
import { CalendarPlus, History, ShieldAlert, X, XCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import { PlanId, Subscription } from '@/types';
import { formatDate, formatINR } from '@/lib/constants';
import { StatusBadge } from '@/components/ui/StatusBadge';

type SubRow = Subscription & {
  userEmail?: string;
  studioName?: string;
  ownerName?: string;
  paymentStatus?: string;
  renewalDate?: string | null;
};

export const AdminSubscriptionsSection: React.FC<{
  subscriptions: SubRow[];
  failedPaymentsCount?: number;
  onRefresh: () => Promise<void>;
}> = ({ subscriptions, failedPaymentsCount = 0, onRefresh }) => {
  const { toast } = useToast();
  const [selected, setSelected] = useState<SubRow | null>(null);
  const [newPlan, setNewPlan] = useState<PlanId>('starter');
  const [newCycle, setNewCycle] = useState<'monthly' | 'annual'>('monthly');
  const [overrideReason, setOverrideReason] = useState('');
  const [authorizedConfirm, setAuthorizedConfirm] = useState(false);

  const [extendTarget, setExtendTarget] = useState<SubRow | null>(null);
  const [extendDays, setExtendDays] = useState(30);
  const [extendReason, setExtendReason] = useState('');

  const [historyModal, setHistoryModal] = useState<{
    studioName: string;
    payments: Array<Record<string, unknown>>;
    renewalHistory: Array<Record<string, unknown>>;
  } | null>(null);

  const openChangePlan = (s: SubRow) => {
    setSelected(s);
    setNewPlan(s.planId);
    setNewCycle(s.billingCycle || 'monthly');
    setOverrideReason('');
    setAuthorizedConfirm(false);
  };

  const handlePlanSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    if (!authorizedConfirm) {
      toast('Confirm administrative authorization first', { variant: 'error' });
      return;
    }
    try {
      await api.admin.updateSubscription(selected.id || '', {
        planId: newPlan,
        billingCycle: newCycle,
        authorizedOverride: true,
        reason: overrideReason || 'Authorized Super Admin override',
      });
      toast('Subscription plan updated', { variant: 'success' });
      setSelected(null);
      await onRefresh();
    } catch (err) {
      toast('Plan update failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleExtend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extendTarget) return;
    try {
      await api.admin.extendSubscription(extendTarget.id || '', extendDays, extendReason);
      toast(`Extended subscription by ${extendDays} days`, { variant: 'success' });
      setExtendTarget(null);
      await onRefresh();
    } catch (err) {
      toast('Extension failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleCancel = async (s: SubRow) => {
    try {
      await api.admin.cancelSubscription(s.id || '');
      toast(`Cancelled subscription for ${s.studioName || s.id}`, { variant: 'success' });
      await onRefresh();
    } catch (err) {
      toast('Cancellation failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const openHistory = async (s: SubRow) => {
    try {
      const h = await api.admin.subscriptionHistory(s.id || '');
      setHistoryModal({
        studioName: s.studioName || 'Studio',
        payments: h.payments,
        renewalHistory: h.renewalHistory,
      });
    } catch (err) {
      toast('Could not load history', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const planCounts: Record<PlanId, number> = { free: 0, starter: 0, professional: 0, business: 0 };
  let activeCount = 0;
  let cancelledCount = 0;
  let expiredCount = 0;
  for (const s of subscriptions) {
    if (s.planId in planCounts) {
      planCounts[s.planId] += 1;
    }
    const st = String(s.status || '').toLowerCase();
    if (st === 'cancelled' || st === 'canceled') cancelledCount += 1;
    else if (st === 'expired') expiredCount += 1;
    else activeCount += 1;
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        {[
          { id: 'free' as PlanId, name: 'FREE', price: '₹0/mo', storage: '2 GB' },
          { id: 'starter' as PlanId, name: 'STARTER', price: '₹149/mo', storage: '25 GB' },
          { id: 'professional' as PlanId, name: 'PROFESSIONAL', price: '₹399/mo', storage: '100 GB' },
          { id: 'business' as PlanId, name: 'BUSINESS', price: '₹799/mo', storage: '300 GB' },
        ].map((p) => {
          const count = planCounts[p.id];
          return (
            <div key={p.name} className="glass-panel p-3.5 flex items-center justify-between gap-2">
              <div>
                <p className="font-bold text-[#FBBF24]">{p.name}</p>
                <p className="text-[#94A3B8]">
                  {p.storage} • {count} {count === 1 ? 'studio' : 'studios'}
                </p>
              </div>
              <div className="text-right">
                <span className="font-mono font-bold text-[#F8FAFC] block">{p.price}</span>
                <span className="font-mono text-[11px] text-[#60A5FA]">{count}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        {[
          { label: 'Active', value: activeCount, color: 'text-emerald-400' },
          { label: 'Cancelled', value: cancelledCount, color: 'text-amber-400' },
          { label: 'Expired', value: expiredCount, color: 'text-rose-400' },
          { label: 'Failed Payments', value: failedPaymentsCount, color: 'text-rose-400' },
        ].map((item) => (
          <div key={item.label} className="glass-panel px-4 py-2.5 flex items-center justify-between">
            <span className="text-[#94A3B8] font-medium">{item.label}</span>
            <span className={`font-mono font-extrabold text-sm ${item.color}`}>{item.value}</span>
          </div>
        ))}
      </div>

      <div className="glass-panel overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-white/10 text-left text-[11px] uppercase tracking-wider text-[#94A3B8]">
              <th className="py-3 px-4">Studio Name</th>
              <th className="py-3 px-4">Plan</th>
              <th className="py-3 px-4">Cycle</th>
              <th className="py-3 px-4">Start Date</th>
              <th className="py-3 px-4">End / Renewal</th>
              <th className="py-3 px-4">Payment</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {subscriptions.map((s) => (
              <tr key={s.id || s.studioName} className="hover:bg-white/[0.02]">
                <td className="py-3 px-4">
                  <p className="font-semibold text-[#F8FAFC]">{s.studioName || '—'}</p>
                  <p className="text-xs text-[#94A3B8]">{s.userEmail || '—'}</p>
                </td>
                <td className="py-3 px-4 capitalize font-semibold text-[#FBBF24]">{s.planId}</td>
                <td className="py-3 px-4 capitalize text-xs text-[#94A3B8]">{s.billingCycle || 'monthly'}</td>
                <td className="py-3 px-4 text-xs text-[#94A3B8]">{formatDate(s.currentPeriodStart)}</td>
                <td className="py-3 px-4 text-xs text-[#94A3B8]">
                  {formatDate(s.renewalDate || s.currentPeriodEnd)}
                </td>
                <td className="py-3 px-4">
                  <StatusBadge status={s.paymentStatus || 'free'} />
                </td>
                <td className="py-3 px-4">
                  <StatusBadge status={s.status} />
                </td>
                <td className="py-3 px-4 text-right">
                  <div className="inline-flex flex-wrap justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => openChangePlan(s)}
                      className="btn-secondary text-xs px-2.5 py-1"
                    >
                      Change Plan
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExtendTarget(s);
                        setExtendDays(30);
                        setExtendReason('');
                      }}
                      className="btn-secondary text-xs px-2.5 py-1"
                    >
                      <CalendarPlus className="w-3.5 h-3.5" />
                      Extend
                    </button>
                    <button
                      type="button"
                      onClick={() => void openHistory(s)}
                      className="btn-secondary text-xs px-2.5 py-1"
                    >
                      <History className="w-3.5 h-3.5" />
                      History
                    </button>
                    {s.status !== 'cancelled' && s.planId !== 'free' && (
                      <button
                        type="button"
                        onClick={() => void handleCancel(s)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Cancel
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handlePlanSave} className="glass-panel max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-[#F8FAFC]">Authorized Plan Change</h3>
                <p className="text-xs text-[#94A3B8]">{selected.studioName}</p>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="text-[#94A3B8] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 text-xs text-amber-200 flex gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Paid plan overrides require explicit administrative authorization and are logged to Audit Logs.</span>
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8] mb-1">Subscription Plan</label>
              <select
                value={newPlan}
                onChange={(e) => setNewPlan(e.target.value as PlanId)}
                className="input-field"
              >
                <option value="free">Free (₹0/mo — 2 GB)</option>
                <option value="starter">Starter (₹149/mo — 25 GB)</option>
                <option value="professional">Professional (₹399/mo — 100 GB)</option>
                <option value="business">Business (₹799/mo — 300 GB)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8] mb-1">Billing Cycle</label>
              <select
                value={newCycle}
                onChange={(e) => setNewCycle(e.target.value as 'monthly' | 'annual')}
                className="input-field"
              >
                <option value="monthly">Monthly</option>
                <option value="annual">Annual</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8] mb-1">Authorization Reason</label>
              <input
                type="text"
                required
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="e.g. Verified offline wire transfer / support credit"
                className="input-field"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-[#F8FAFC]">
              <input
                type="checkbox"
                checked={authorizedConfirm}
                onChange={(e) => setAuthorizedConfirm(e.target.checked)}
                className="rounded border-white/20"
              />
              I authorize this administrative plan override.
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSelected(null)} className="btn-secondary text-xs">
                Cancel
              </button>
              <button type="submit" className="btn-primary text-xs">
                Apply Authorized Change
              </button>
            </div>
          </form>
        </div>
      )}

      {extendTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleExtend} className="glass-panel max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-[#F8FAFC]">Extend Subscription</h3>
                <p className="text-xs text-[#94A3B8]">{extendTarget.studioName}</p>
              </div>
              <button type="button" onClick={() => setExtendTarget(null)} className="text-[#94A3B8] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8] mb-1">Days to Extend</label>
              <input
                type="number"
                min={1}
                max={730}
                value={extendDays}
                onChange={(e) => setExtendDays(Number(e.target.value))}
                className="input-field"
              />
            </div>
            <div>
              <label className="block text-xs text-[#94A3B8] mb-1">Reason</label>
              <input
                type="text"
                value={extendReason}
                onChange={(e) => setExtendReason(e.target.value)}
                placeholder="Complimentary extension / renewal grace"
                className="input-field"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setExtendTarget(null)} className="btn-secondary text-xs">
                Cancel
              </button>
              <button type="submit" className="btn-primary text-xs">
                Extend Subscription
              </button>
            </div>
          </form>
        </div>
      )}

      {historyModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-panel max-w-xl w-full max-h-[80vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-start justify-between">
              <h3 className="text-base font-bold text-[#F8FAFC]">{historyModal.studioName} — History</h3>
              <button type="button" onClick={() => setHistoryModal(null)} className="text-[#94A3B8] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <p className="text-xs font-bold uppercase text-[#FBBF24] mb-2">Payments</p>
              {historyModal.payments.length === 0 ? (
                <p className="text-xs text-[#94A3B8]">No subscription payments recorded.</p>
              ) : (
                <div className="space-y-2">
                  {historyModal.payments.map((p) => (
                    <div key={String(p._id || p.id)} className="flex justify-between text-xs bg-white/5 rounded-lg px-3 py-2">
                      <span className="capitalize">{String(p.planId || '')}</span>
                      <span className="font-mono text-[#FBBF24]">{formatINR(Number(p.amount || 0))}</span>
                      <span>{formatDate(String(p.createdAt || ''))}</span>
                      <StatusBadge status={String(p.status || 'created')} />
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <p className="text-xs font-bold uppercase text-[#60A5FA] mb-2">Renewal & Override Events</p>
              {historyModal.renewalHistory.length === 0 ? (
                <p className="text-xs text-[#94A3B8]">No renewal events logged.</p>
              ) : (
                <div className="space-y-1.5">
                  {historyModal.renewalHistory.map((r) => (
                    <div key={String(r._id || r.id)} className="flex justify-between text-xs border-b border-white/5 pb-1">
                      <span className="font-mono text-[#60A5FA]">{String(r.action || '')}</span>
                      <span className="text-[#94A3B8]">{formatDate(String(r.createdAt || ''))}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
