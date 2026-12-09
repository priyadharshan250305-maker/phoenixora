import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  Eye,
  FileSpreadsheet,
  Plus,
  Printer,
  Receipt,
  Settings2,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import {
  AdminStudioRow,
  BillingCycle,
  PlanId,
  PlatformInvoice,
  SaasBillingSettings,
} from '@/types';
import { formatDate, formatINR } from '@/lib/constants';
import { StatusBadge } from '@/components/ui/StatusBadge';

const PLAN_PRICES: Record<PlanId, { monthly: number; annual: number }> = {
  free: { monthly: 0, annual: 0 },
  starter: { monthly: 149, annual: 1490 },
  professional: { monthly: 399, annual: 3990 },
  business: { monthly: 799, annual: 7990 },
};

export const AdminBillingInvoicesSection: React.FC<{
  studios: AdminStudioRow[];
  onRefreshParent: () => Promise<void>;
}> = ({ studios, onRefreshParent }) => {
  const { toast } = useToast();
  const [invoices, setInvoices] = useState<PlatformInvoice[]>([]);
  const [summary, setSummary] = useState({
    totalCount: 0,
    totalBilledInr: 0,
    totalCollectedInr: 0,
    unpaidCount: 0,
    overdueCount: 0,
  });
  const [settings, setSettings] = useState<SaasBillingSettings>({
    companyName: 'PHOENIXORA Technologies Pvt. Ltd.',
    address: '',
    gstRegistered: false,
    gstin: '',
    defaultTaxRate: 0,
    email: 'billing@phoenixora.io',
    phone: '',
    invoicePrefix: 'PHX-SAAS-',
    nextSeq: 1,
  });
  const [nextNum, setNextNum] = useState('PHX-SAAS-0001');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [previewInv, setPreviewInv] = useState<PlatformInvoice | null>(null);
  const [payTarget, setPayTarget] = useState<PlatformInvoice | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState('Bank Transfer / NEFT');
  const [payRef, setPayRef] = useState('');

  // Create form state
  const [selectedStudioId, setSelectedStudioId] = useState('');
  const [bizName, setBizName] = useState('PHOENIXORA Technologies Pvt. Ltd.');
  const [bizAddress, setBizAddress] = useState('');
  const [bizGstin, setBizGstin] = useState('');
  const [bizEmail, setBizEmail] = useState('billing@phoenixora.io');
  const [bizPhone, setBizPhone] = useState('');

  const [custStudioName, setCustStudioName] = useState('');
  const [custOwnerName, setCustOwnerName] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [custGstin, setCustGstin] = useState('');

  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState('');
  const [planId, setPlanId] = useState<PlanId>('professional');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [subPeriod, setSubPeriod] = useState('');
  const [planAmount, setPlanAmount] = useState(399);
  const [discount, setDiscount] = useState(0);
  const [taxRate, setTaxRate] = useState(0);
  const [amountPaid, setAmountPaid] = useState(0);
  const [notes, setNotes] = useState('');

  const loadBilling = useCallback(async () => {
    try {
      const [invRes, nextRes] = await Promise.all([
        api.admin.billingInvoices({ status: statusFilter, search }),
        api.admin.billingNextNumber(),
      ]);
      setInvoices(invRes.invoices || []);
      setSummary(invRes.summary);
      setNextNum(nextRes.nextInvoiceNumber);
      setSettings(nextRes.settings);
      setBizName(nextRes.settings.companyName);
      setBizAddress(nextRes.settings.address);
      setBizGstin(nextRes.settings.gstRegistered ? nextRes.settings.gstin : '');
      setBizEmail(nextRes.settings.email);
      setBizPhone(nextRes.settings.phone);
      setTaxRate(nextRes.settings.gstRegistered ? nextRes.settings.defaultTaxRate : 0);
    } catch (err) {
      toast('Failed to load SaaS billing', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  }, [statusFilter, search, toast]);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  const handleSelectStudio = (sid: string) => {
    setSelectedStudioId(sid);
    const st = studios.find((s) => s.id === sid);
    if (st) {
      setCustStudioName(st.name);
      setCustOwnerName(st.ownerName);
      setCustEmail(st.ownerEmail);
      setCustAddress(st.address || '');
      setPlanId(st.planId);
      setBillingCycle(st.billingCycle || 'monthly');
      setPlanAmount(PLAN_PRICES[st.planId][st.billingCycle || 'monthly']);
    }
  };

  const taxable = Math.max(0, planAmount - discount);
  const taxAmount = Number(((taxable * taxRate) / 100).toFixed(2));
  const totalAmount = Number((taxable + taxAmount).toFixed(2));
  const balanceDue = Math.max(0, Number((totalAmount - amountPaid).toFixed(2)));
  const computedStatus =
    balanceDue === 0 && totalAmount > 0 ? 'paid' : amountPaid > 0 ? 'partially_paid' : 'unpaid';

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (amountPaid > totalAmount) {
      toast('Amount paid cannot exceed total amount', { variant: 'error' });
      return;
    }
    try {
      await api.admin.createBillingInvoice({
        studioId: selectedStudioId || null,
        businessDetails: {
          companyName: bizName,
          address: bizAddress,
          gstin: bizGstin,
          email: bizEmail,
          phone: bizPhone,
        },
        customerDetails: {
          studioName: custStudioName,
          ownerName: custOwnerName,
          email: custEmail,
          billingAddress: custAddress,
          gstin: custGstin,
        },
        invoiceDate,
        dueDate: dueDate || null,
        planId,
        billingCycle,
        subscriptionPeriod: subPeriod,
        planAmount,
        discount,
        taxRate,
        amountPaid,
        notes,
      });
      toast('SaaS invoice generated', { variant: 'success' });
      setCreateOpen(false);
      await loadBilling();
      await onRefreshParent();
    } catch (err) {
      toast('Failed to generate invoice', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    try {
      await api.admin.recordBillingPayment(payTarget.id, {
        amount: payAmount,
        paymentMethod: payMethod,
        paymentReference: payRef,
      });
      toast('Authorized payment recorded', { variant: 'success' });
      setPayTarget(null);
      await loadBilling();
      await onRefreshParent();
    } catch (err) {
      toast('Failed to record payment', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.admin.updateBillingSettings(settings);
      toast('Billing & numbering settings saved', { variant: 'success' });
      setSettingsOpen(false);
      await loadBilling();
    } catch (err) {
      toast('Failed to save billing settings', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-panel p-4">
          <p className="text-[11px] uppercase text-[#94A3B8]">Total SaaS Billed</p>
          <p className="mt-1 text-xl font-extrabold text-[#F8FAFC]">{formatINR(summary.totalBilledInr)}</p>
        </div>
        <div className="glass-panel p-4">
          <p className="text-[11px] uppercase text-[#94A3B8]">Total Collected</p>
          <p className="mt-1 text-xl font-extrabold text-emerald-400">{formatINR(summary.totalCollectedInr)}</p>
        </div>
        <div className="glass-panel p-4">
          <p className="text-[11px] uppercase text-[#94A3B8]">Unpaid Invoices</p>
          <p className="mt-1 text-xl font-extrabold text-amber-400">{summary.unpaidCount}</p>
        </div>
        <div className="glass-panel p-4">
          <p className="text-[11px] uppercase text-[#94A3B8]">Overdue Invoices</p>
          <p className="mt-1 text-xl font-extrabold text-rose-400">{summary.overdueCount}</p>
        </div>
      </div>

      {/* Controls */}
      <div className="glass-panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search invoice # or studio..."
            className="input-field w-56 text-xs py-2"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="input-field w-auto text-xs py-2"
          >
            <option value="all">All Statuses</option>
            <option value="paid">Paid</option>
            <option value="partially_paid">Partially Paid</option>
            <option value="unpaid">Unpaid</option>
            <option value="overdue">Overdue</option>
          </select>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setSettingsOpen(true)} className="btn-secondary text-xs py-2">
            <Settings2 className="w-3.5 h-3.5" />
            Business & Numbering
          </button>
          <button
            type="button"
            onClick={() => void api.admin.exportBillingCsv()}
            className="btn-secondary text-xs py-2"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button type="button" onClick={() => setCreateOpen(true)} className="btn-primary text-xs py-2">
            <Plus className="w-3.5 h-3.5" />
            Generate Invoice ({nextNum})
          </button>
        </div>
      </div>

      {/* Invoice History Table */}
      <div className="glass-panel overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-white/10 text-left text-[11px] uppercase text-[#94A3B8]">
              <th className="py-3 px-4">Invoice #</th>
              <th className="py-3 px-4">Studio / Customer</th>
              <th className="py-3 px-4">Plan</th>
              <th className="py-3 px-4">Date</th>
              <th className="py-3 px-4">Total</th>
              <th className="py-3 px-4">Paid</th>
              <th className="py-3 px-4">Balance</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {invoices.map((inv) => (
              <tr key={inv.id} className="hover:bg-white/[0.02]">
                <td className="py-3 px-4 font-mono text-xs font-bold text-[#FBBF24]">{inv.invoiceNumber}</td>
                <td className="py-3 px-4">
                  <p className="font-semibold text-[#F8FAFC]">{inv.customerDetails.studioName}</p>
                  <p className="text-xs text-[#94A3B8]">{inv.customerDetails.email}</p>
                </td>
                <td className="py-3 px-4 capitalize text-xs">
                  {inv.planId} ({inv.billingCycle})
                </td>
                <td className="py-3 px-4 text-xs text-[#94A3B8]">{formatDate(inv.invoiceDate)}</td>
                <td className="py-3 px-4 font-mono text-xs text-[#F8FAFC]">{formatINR(inv.totalAmount)}</td>
                <td className="py-3 px-4 font-mono text-xs text-emerald-400">{formatINR(inv.amountPaid)}</td>
                <td className="py-3 px-4 font-mono text-xs text-amber-300">{formatINR(inv.balanceDue)}</td>
                <td className="py-3 px-4">
                  <StatusBadge status={inv.paymentStatus} />
                </td>
                <td className="py-3 px-4 text-right">
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPreviewInv(inv)}
                      className="btn-secondary text-xs px-2 py-1"
                      title="Preview & Print"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void api.admin.downloadBillingInvoicePdf(inv.id, inv.invoiceNumber)}
                      className="btn-secondary text-xs px-2 py-1"
                      title="Download PDF"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    {inv.balanceDue > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setPayTarget(inv);
                          setPayAmount(inv.balanceDue);
                          setPayRef('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                      >
                        <Wallet className="w-3.5 h-3.5" />
                        Record Payment
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {invoices.length === 0 && (
              <tr>
                <td colSpan={9} className="py-10 text-center text-xs text-[#94A3B8]">
                  No SaaS billing invoices found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Create Invoice Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateInvoice}
            className="glass-panel max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Receipt className="w-5 h-5 text-[#F59E0B]" />
                <h3 className="text-lg font-bold text-[#F8FAFC]">Generate PHOENIXORA SaaS Invoice ({nextNum})</h3>
              </div>
              <button type="button" onClick={() => setCreateOpen(false)} className="text-[#94A3B8] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid md:grid-cols-2 gap-4 text-xs">
              <div className="rounded-xl bg-[#080B14] border border-white/10 p-4 space-y-2.5">
                <p className="font-bold uppercase text-[#FBBF24]">Business Details (PHOENIXORA)</p>
                <input
                  type="text"
                  required
                  value={bizName}
                  onChange={(e) => setBizName(e.target.value)}
                  placeholder="Company Name"
                  className="input-field"
                />
                <input
                  type="text"
                  value={bizAddress}
                  onChange={(e) => setBizAddress(e.target.value)}
                  placeholder="Business Address"
                  className="input-field"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={bizEmail}
                    onChange={(e) => setBizEmail(e.target.value)}
                    placeholder="Business Email"
                    className="input-field"
                  />
                  <input
                    type="text"
                    value={bizPhone}
                    onChange={(e) => setBizPhone(e.target.value)}
                    placeholder="Business Phone"
                    className="input-field"
                  />
                </div>
                <input
                  type="text"
                  value={bizGstin}
                  onChange={(e) => setBizGstin(e.target.value)}
                  placeholder="GSTIN (optional — leave blank if unregistered)"
                  className="input-field"
                />
              </div>

              <div className="rounded-xl bg-[#080B14] border border-white/10 p-4 space-y-2.5">
                <p className="font-bold uppercase text-[#60A5FA]">Customer Details (Studio)</p>
                <select
                  value={selectedStudioId}
                  onChange={(e) => handleSelectStudio(e.target.value)}
                  className="input-field"
                >
                  <option value="">-- Select Existing Studio (Optional) --</option>
                  {studios.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.ownerEmail})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={custStudioName}
                  onChange={(e) => setCustStudioName(e.target.value)}
                  placeholder="Studio Name"
                  className="input-field"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={custOwnerName}
                    onChange={(e) => setCustOwnerName(e.target.value)}
                    placeholder="Studio Owner Name"
                    className="input-field"
                  />
                  <input
                    type="email"
                    required
                    value={custEmail}
                    onChange={(e) => setCustEmail(e.target.value)}
                    placeholder="Customer Email"
                    className="input-field"
                  />
                </div>
                <input
                  type="text"
                  value={custAddress}
                  onChange={(e) => setCustAddress(e.target.value)}
                  placeholder="Billing Address"
                  className="input-field"
                />
                <input
                  type="text"
                  value={custGstin}
                  onChange={(e) => setCustGstin(e.target.value)}
                  placeholder="Customer GSTIN (optional)"
                  className="input-field"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-[#94A3B8] mb-1">Invoice Date</label>
                <input
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Due Date</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Subscription Plan</label>
                <select
                  value={planId}
                  onChange={(e) => {
                    const pid = e.target.value as PlanId;
                    setPlanId(pid);
                    setPlanAmount(PLAN_PRICES[pid][billingCycle]);
                  }}
                  className="input-field"
                >
                  <option value="free">Free</option>
                  <option value="starter">Starter</option>
                  <option value="professional">Professional</option>
                  <option value="business">Business</option>
                </select>
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Billing Cycle</label>
                <select
                  value={billingCycle}
                  onChange={(e) => {
                    const cy = e.target.value as BillingCycle;
                    setBillingCycle(cy);
                    setPlanAmount(PLAN_PRICES[planId][cy]);
                  }}
                  className="input-field"
                >
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
              <div>
                <label className="block text-[#94A3B8] mb-1">Plan Amount (₹)</label>
                <input
                  type="number"
                  min={0}
                  value={planAmount}
                  onChange={(e) => setPlanAmount(Number(e.target.value))}
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Discount (₹)</label>
                <input
                  type="number"
                  min={0}
                  value={discount}
                  onChange={(e) => setDiscount(Number(e.target.value))}
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">GST / Tax Rate (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={taxRate}
                  onChange={(e) => setTaxRate(Number(e.target.value))}
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Amount Paid (₹)</label>
                <input
                  type="number"
                  min={0}
                  value={amountPaid}
                  onChange={(e) => setAmountPaid(Number(e.target.value))}
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Subscription Period</label>
                <input
                  type="text"
                  value={subPeriod}
                  onChange={(e) => setSubPeriod(e.target.value)}
                  placeholder="Dec 2026 - Jan 2027"
                  className="input-field"
                />
              </div>
            </div>

            <div className="rounded-xl bg-[#080B14] border border-white/10 p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div>
                <span className="text-[#94A3B8]">Tax:</span>{' '}
                <strong className="text-[#F8FAFC]">{formatINR(taxAmount)}</strong>
              </div>
              <div>
                <span className="text-[#94A3B8]">Total:</span>{' '}
                <strong className="text-[#F8FAFC]">{formatINR(totalAmount)}</strong>
              </div>
              <div>
                <span className="text-[#94A3B8]">Balance Due:</span>{' '}
                <strong className="text-[#FBBF24]">{formatINR(balanceDue)}</strong>
              </div>
              <StatusBadge status={computedStatus} />
            </div>

            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Invoice notes or payment instructions (optional)"
              className="input-field text-xs"
            />

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary text-xs">
                Cancel
              </button>
              <button type="submit" className="btn-primary text-xs">
                Generate Invoice
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Preview & Print Modal */}
      {previewInv && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-2xl w-full bg-white text-slate-900 rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-3 bg-slate-900 text-white flex items-center justify-between print:hidden">
              <span className="font-bold text-sm">SaaS Invoice Preview — {previewInv.invoiceNumber}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold inline-flex items-center gap-1"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={() => void api.admin.downloadBillingInvoicePdf(previewInv.id, previewInv.invoiceNumber)}
                  className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PDF
                </button>
                <button type="button" onClick={() => setPreviewInv(null)} className="p-1 text-slate-300 hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="p-8 overflow-y-auto space-y-6 text-sm">
              <div className="flex justify-between items-start border-b border-slate-200 pb-5">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600">PHOENIXORA SaaS Billing</p>
                  <h2 className="text-xl font-extrabold text-slate-900">{previewInv.businessDetails.companyName}</h2>
                  {previewInv.businessDetails.address && <p className="text-xs text-slate-600">{previewInv.businessDetails.address}</p>}
                  {previewInv.businessDetails.gstin && (
                    <p className="text-xs font-mono text-slate-700">GSTIN: {previewInv.businessDetails.gstin}</p>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-2xl font-extrabold text-slate-900">INVOICE</p>
                  <p className="font-mono font-bold text-amber-600">{previewInv.invoiceNumber}</p>
                  <p className="text-xs uppercase font-bold mt-1">{previewInv.paymentStatus.replace('_', ' ')}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 text-xs">
                <div className="bg-slate-50 rounded-xl p-4">
                  <p className="font-bold uppercase text-slate-500 mb-1">Billed To</p>
                  <p className="font-bold text-sm text-slate-900">{previewInv.customerDetails.studioName}</p>
                  <p>{previewInv.customerDetails.ownerName}</p>
                  <p>{previewInv.customerDetails.email}</p>
                  {previewInv.customerDetails.billingAddress && <p>{previewInv.customerDetails.billingAddress}</p>}
                  {previewInv.customerDetails.gstin && <p className="font-mono">GSTIN: {previewInv.customerDetails.gstin}</p>}
                </div>
                <div className="bg-slate-50 rounded-xl p-4 space-y-1">
                  <p className="font-bold uppercase text-slate-500 mb-1">Details</p>
                  <p>Invoice Date: <strong>{formatDate(previewInv.invoiceDate)}</strong></p>
                  <p>Due Date: <strong>{formatDate(previewInv.dueDate)}</strong></p>
                  <p>Plan: <strong className="capitalize">{previewInv.planId} ({previewInv.billingCycle})</strong></p>
                  {previewInv.subscriptionPeriod && <p>Period: <strong>{previewInv.subscriptionPeriod}</strong></p>}
                </div>
              </div>
              <div className="border-t border-slate-200 pt-4 space-y-1.5 text-xs max-w-xs ml-auto">
                <div className="flex justify-between"><span>Plan Amount</span><span>{formatINR(previewInv.planAmount)}</span></div>
                {previewInv.discount > 0 && (
                  <div className="flex justify-between text-emerald-700"><span>Discount</span><span>-{formatINR(previewInv.discount)}</span></div>
                )}
                <div className="flex justify-between"><span>Tax ({previewInv.taxRate}%)</span><span>{formatINR(previewInv.taxAmount)}</span></div>
                <div className="flex justify-between font-bold text-sm border-t border-slate-200 pt-1.5"><span>Total</span><span>{formatINR(previewInv.totalAmount)}</span></div>
                <div className="flex justify-between text-emerald-700"><span>Paid</span><span>{formatINR(previewInv.amountPaid)}</span></div>
                <div className="flex justify-between font-extrabold text-base bg-slate-900 text-white px-3 py-2 rounded-lg">
                  <span className="text-amber-400">Balance Due</span>
                  <span>{formatINR(previewInv.balanceDue)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Record Authorized Payment Modal */}
      {payTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleRecordPayment} className="glass-panel max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-[#F8FAFC]">Record Authorized Payment</h3>
                <p className="text-xs text-[#94A3B8]">
                  {payTarget.invoiceNumber} · Balance: {formatINR(payTarget.balanceDue)}
                </p>
              </div>
              <button type="button" onClick={() => setPayTarget(null)} className="text-[#94A3B8] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="text-xs space-y-3">
              <div>
                <label className="block text-[#94A3B8] mb-1">Amount Received (₹)</label>
                <input
                  type="number"
                  min={1}
                  max={payTarget.balanceDue}
                  step="0.01"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(Number(e.target.value))}
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Payment Method</label>
                <input
                  type="text"
                  required
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value)}
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Transaction / Bank Reference</label>
                <input
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="UTR / Razorpay ID / Receipt #"
                  className="input-field"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPayTarget(null)} className="btn-secondary text-xs">
                Cancel
              </button>
              <button type="submit" className="btn-primary text-xs">
                Confirm Authorized Payment
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Business & Numbering Settings Modal */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleSaveSettings} className="glass-panel max-w-lg w-full p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#F8FAFC]">PHOENIXORA Billing & Numbering Settings</h3>
              <button type="button" onClick={() => setSettingsOpen(false)} className="text-[#94A3B8] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <input
              type="text"
              value={settings.companyName}
              onChange={(e) => setSettings((s) => ({ ...s, companyName: e.target.value }))}
              placeholder="Company Name"
              className="input-field"
            />
            <input
              type="text"
              value={settings.address}
              onChange={(e) => setSettings((s) => ({ ...s, address: e.target.value }))}
              placeholder="Business Address"
              className="input-field"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="email"
                value={settings.email}
                onChange={(e) => setSettings((s) => ({ ...s, email: e.target.value }))}
                placeholder="Billing Email"
                className="input-field"
              />
              <input
                type="text"
                value={settings.phone}
                onChange={(e) => setSettings((s) => ({ ...s, phone: e.target.value }))}
                placeholder="Billing Phone"
                className="input-field"
              />
            </div>
            <label className="flex items-center gap-2 text-[#F8FAFC]">
              <input
                type="checkbox"
                checked={settings.gstRegistered}
                onChange={(e) => setSettings((s) => ({ ...s, gstRegistered: e.target.checked }))}
              />
              Business is GST-Registered
            </label>
            {settings.gstRegistered && (
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  value={settings.gstin}
                  onChange={(e) => setSettings((s) => ({ ...s, gstin: e.target.value }))}
                  placeholder="Registered GSTIN"
                  className="input-field"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={settings.defaultTaxRate}
                  onChange={(e) => setSettings((s) => ({ ...s, defaultTaxRate: Number(e.target.value) }))}
                  placeholder="Default GST %"
                  className="input-field"
                />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[#94A3B8] mb-1">Invoice Prefix</label>
                <input
                  type="text"
                  value={settings.invoicePrefix}
                  onChange={(e) => setSettings((s) => ({ ...s, invoicePrefix: e.target.value }))}
                  className="input-field"
                />
              </div>
              <div>
                <label className="block text-[#94A3B8] mb-1">Next Sequence #</label>
                <input
                  type="number"
                  min={1}
                  value={settings.nextSeq}
                  onChange={(e) => setSettings((s) => ({ ...s, nextSeq: Number(e.target.value) }))}
                  className="input-field"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSettingsOpen(false)} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" className="btn-primary">
                Save Billing Settings
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
