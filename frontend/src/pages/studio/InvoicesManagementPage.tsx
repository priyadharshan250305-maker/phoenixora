import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Edit3,
  Eye,
  FileText,
  ImagePlus,
  MessageCircle,
  Plus,
  Printer,
  Receipt,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { getStudioCache, setStudioCache, STUDIO_CACHE_KEYS } from '@/lib/studioCache';
import { shareInvoiceViaWhatsApp } from '@/lib/whatsappInvoice';
import { useToast } from '@/context/ToastContext';
import { CANONICAL_EVENT_TYPES, cn, formatDate, formatINR } from '@/lib/constants';
import {
  CrmBooking,
  CrmClient,
  InvoiceLineItem,
  StudioEvent,
  StudioInvoice,
  StudioInvoicePaymentStatus,
} from '@/types';
import { Modal } from '@/components/ui/Modal';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { InvoiceA4Preview } from '@/components/invoices/InvoiceA4Preview';

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function derivePaymentStatus(total: number, advance: number): StudioInvoicePaymentStatus {
  if (total > 0 && advance >= total) return 'paid';
  if (advance > 0 && advance < total) return 'partially_paid';
  return 'unpaid';
}

async function compressLogoToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 320;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const outputType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        resolve(canvas.toDataURL(outputType, 0.85));
      };
      img.onerror = () => reject(new Error('Invalid image file'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Unable to read logo file'));
    reader.readAsDataURL(file);
  });
}

function buildPdfFilename(inv: StudioInvoice): string {
  const safeName = (inv.customerDetails.name || 'Customer')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${inv.invoiceNumber || 'PNX-INV'}-${safeName || 'Customer'}.pdf`;
}

export const InvoicesManagementPage: React.FC = () => {
  const { toast } = useToast();
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const [invoices, setInvoices] = useState<StudioInvoice[]>(
    () => getStudioCache<StudioInvoice[]>(STUDIO_CACHE_KEYS.invoices) ?? []
  );
  const [activeEvents, setActiveEvents] = useState<StudioEvent[]>(
    () => getStudioCache<StudioEvent[]>(STUDIO_CACHE_KEYS.activeEvents) ?? []
  );
  const [crmClients, setCrmClients] = useState<CrmClient[]>(
    () => getStudioCache<CrmClient[]>(STUDIO_CACHE_KEYS.clients) ?? []
  );
  const [crmBookings, setCrmBookings] = useState<CrmBooking[]>(
    () => getStudioCache<CrmBooking[]>(STUDIO_CACHE_KEYS.bookings) ?? []
  );
  const [loading, setLoading] = useState(
    () => getStudioCache<StudioInvoice[]>(STUDIO_CACHE_KEYS.invoices) === undefined
  );
  const [error, setError] = useState('');

  // History Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | StudioInvoicePaymentStatus>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Create / Edit Form Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<StudioInvoice | null>(null);
  const [saving, setSaving] = useState(false);

  const [invoiceNumber, setInvoiceNumber] = useState('PNX-INV-0001');
  const [studioDetails, setStudioDetails] = useState({
    studioName: '',
    logoUrl: '',
    address: '',
    phone: '',
    email: '',
  });
  const [selectedClientId, setSelectedClientId] = useState('');
  const [customerDetails, setCustomerDetails] = useState({
    name: '',
    email: '',
    phone: '',
    address: '',
  });
  const [invoiceDate, setInvoiceDate] = useState(todayIsoDate());
  const [eventDate, setEventDate] = useState('');
  const [selectedEventId, setSelectedEventId] = useState('');
  const [eventName, setEventName] = useState('');
  const [serviceDescription, setServiceDescription] = useState('');
  const [lineItems, setLineItems] = useState<InvoiceLineItem[]>([]);
  const [subtotalAmount, setSubtotalAmount] = useState<number>(0);
  const [gstPercent, setGstPercent] = useState<number>(0);
  const [totalAmount, setTotalAmount] = useState<number>(0);
  const [advanceAmount, setAdvanceAmount] = useState<number>(0);
  const [paymentDate, setPaymentDate] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('UPI');
  const [paymentStatus, setPaymentStatus] = useState<StudioInvoicePaymentStatus>('unpaid');
  const [paymentTerms, setPaymentTerms] = useState('50% advance at booking, balance upon final gallery delivery.');

  // Preview, PDF & Delete States
  const [previewInvoice, setPreviewInvoice] = useState<StudioInvoice | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [sharingWaId, setSharingWaId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StudioInvoice | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    const isDefaultFilter = !search.trim() && statusFilter === 'all' && !dateFrom && !dateTo;
    const hasCached = isDefaultFilter && getStudioCache<StudioInvoice[]>(STUDIO_CACHE_KEYS.invoices) !== undefined;
    if (!hasCached) setLoading(true);
    setError('');
    // Fetch dropdown data in background so invoice list isn't blocked by CRM/events.
    void api.events
      .list({ status: 'active' })
      .then((evList) => {
        setStudioCache(STUDIO_CACHE_KEYS.activeEvents, evList);
        setActiveEvents(evList);
      })
      .catch(() => {});
    void api.crm
      .listClients()
      .then((clientList) => {
        setStudioCache(STUDIO_CACHE_KEYS.clients, clientList);
        setCrmClients(clientList);
      })
      .catch(() => {});
    void api.crm
      .listBookings()
      .then((bookingList) => {
        setStudioCache(STUDIO_CACHE_KEYS.bookings, bookingList);
        setCrmBookings(bookingList);
      })
      .catch(() => {});

    try {
      const invList = await api.invoices.list({
        search: search.trim() || undefined,
        paymentStatus: statusFilter,
        from: dateFrom || undefined,
        to: dateTo || undefined,
      });
      if (isDefaultFilter) {
        setStudioCache(STUDIO_CACHE_KEYS.invoices, invList);
      }
      setInvoices(invList);
    } catch (err) {
      if (!hasCached) {
        setError(err instanceof Error ? err.message : 'Unable to load invoices');
      }
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, dateFrom, dateTo]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const summary = useMemo(() => {
    const totalBilled = invoices.reduce((s, inv) => s + (inv.totalAmount || 0), 0);
    const totalAdvance = invoices.reduce((s, inv) => s + (inv.advanceAmount || 0), 0);
    const totalBalance = invoices.reduce((s, inv) => s + (inv.balanceAmount || 0), 0);
    return { count: invoices.length, totalBilled, totalAdvance, totalBalance };
  }, [invoices]);

  const computedGstAmount = Number((((Number(subtotalAmount) || 0) * (Number(gstPercent) || 0)) / 100).toFixed(2));
  const computedBalance = Math.max(0, Number(((Number(totalAmount) || 0) - (Number(advanceAmount) || 0)).toFixed(2)));
  const advanceExceedsTotal = (Number(advanceAmount) || 0) > (Number(totalAmount) || 0);

  const recalculateTotals = (nextSub: number, nextGstPct: number, nextAdv: number) => {
    const cleanSub = Math.max(0, Number(nextSub) || 0);
    const cleanPct = Math.max(0, Math.min(100, Number(nextGstPct) || 0));
    const gst = Number(((cleanSub * cleanPct) / 100).toFixed(2));
    const grand = Number((cleanSub + gst).toFixed(2));
    setSubtotalAmount(cleanSub);
    setGstPercent(cleanPct);
    setTotalAmount(grand);
    setPaymentStatus(derivePaymentStatus(grand, nextAdv));
  };

  const openCreateModal = async () => {
    setEditing(null);
    setSelectedClientId('');
    setCustomerDetails({ name: '', email: '', phone: '', address: '' });
    setInvoiceDate(todayIsoDate());
    setEventDate('');
    setSelectedEventId('');
    setEventName('');
    setServiceDescription('');
    setLineItems([]);
    setSubtotalAmount(0);
    setGstPercent(0);
    setTotalAmount(0);
    setAdvanceAmount(0);
    setPaymentDate('');
    setPaymentMethod('UPI');
    setPaymentStatus('unpaid');
    setPaymentTerms('50% advance at booking, balance upon final gallery delivery.');
    setFormOpen(true);

    try {
      const [nextRes, evList, clientList, bookingList] = await Promise.all([
        api.invoices.nextNumber(),
        api.events.list({ status: 'active' }).catch(() => activeEvents),
        api.crm.listClients().catch(() => crmClients),
        api.crm.listBookings().catch(() => crmBookings),
      ]);
      setInvoiceNumber(nextRes.nextInvoiceNumber || 'PNX-INV-0001');
      setStudioDetails({
        studioName: nextRes.studioDetails.studioName || '',
        logoUrl: nextRes.studioDetails.logoUrl || '',
        address: nextRes.studioDetails.address || '',
        phone: nextRes.studioDetails.phone || '',
        email: nextRes.studioDetails.email || '',
      });
      setActiveEvents(evList);
      setCrmClients(clientList);
      setCrmBookings(bookingList);
    } catch {
      // keep editable defaults if offline
    }
  };

  const openEditModal = async (inv: StudioInvoice) => {
    setEditing(inv);
    setInvoiceNumber(inv.invoiceNumber);
    setStudioDetails({
      studioName: inv.studioDetails.studioName || '',
      logoUrl: inv.studioDetails.logoUrl || '',
      address: inv.studioDetails.address || '',
      phone: inv.studioDetails.phone || '',
      email: inv.studioDetails.email || '',
    });
    setSelectedClientId(inv.clientId || '');
    setCustomerDetails({
      name: inv.customerDetails.name || '',
      email: inv.customerDetails.email || '',
      phone: inv.customerDetails.phone || '',
      address: inv.customerDetails.address || '',
    });
    setInvoiceDate((inv.invoiceDate || todayIsoDate()).slice(0, 10));
    setEventDate(inv.eventDate ? inv.eventDate.slice(0, 10) : '');
    setSelectedEventId(inv.eventId || '');
    setEventName(inv.eventName || '');
    setServiceDescription(inv.serviceDescription || '');
    setLineItems(inv.items && inv.items.length > 0 ? inv.items : []);
    setSubtotalAmount(inv.subtotal ?? inv.totalAmount ?? 0);
    setGstPercent(inv.gstPercent ?? inv.taxPercent ?? 0);
    setTotalAmount(inv.totalAmount || 0);
    setAdvanceAmount(inv.advanceAmount || 0);
    setPaymentDate(inv.paidAt ? inv.paidAt.slice(0, 10) : '');
    setPaymentMethod(inv.paymentMethod || 'UPI');
    setPaymentStatus(inv.paymentStatus || 'unpaid');
    setPaymentTerms(inv.paymentTerms || '');
    setFormOpen(true);

    api.events
      .list({ status: 'active' })
      .then((evList) => setActiveEvents(evList))
      .catch(() => {});
  };

  const handleSelectCrmClient = (clientId: string) => {
    setSelectedClientId(clientId);
    const client = crmClients.find((c) => (c.id || c._id) === clientId);
    if (!client) return;
    setCustomerDetails({
      name: client.name || '',
      email: client.email || '',
      phone: client.phone || '',
      address: client.address || '',
    });

    const clientBooking = crmBookings.find((b) => b.clientId === clientId);
    if (clientBooking?.eventDate) {
      setEventDate(clientBooking.eventDate.slice(0, 10));
    }

    const resolvedEventType = clientBooking?.eventType || client.eventType || '';
    if (resolvedEventType) {
      setEventName(resolvedEventType);
      const matchedEvent = activeEvents.find(
        (ev) => ev.eventName.toLowerCase() === resolvedEventType.toLowerCase()
      );
      if (matchedEvent) {
        setSelectedEventId(matchedEvent.id || matchedEvent._id || '');
        if (!serviceDescription.trim() && matchedEvent.description) {
          setServiceDescription(matchedEvent.description);
        }
        const pkgAmt = clientBooking?.packageAmount ?? matchedEvent.price;
        if ((Number(subtotalAmount) || 0) === 0 && pkgAmt !== null && pkgAmt !== undefined) {
          recalculateTotals(pkgAmt, gstPercent, advanceAmount);
        }
      } else {
        setSelectedEventId('');
        if ((Number(subtotalAmount) || 0) === 0 && clientBooking?.packageAmount) {
          recalculateTotals(clientBooking.packageAmount, gstPercent, advanceAmount);
        }
      }
    }
  };

  const handleEventSelection = (value: string) => {
    if (value.startsWith('type:')) {
      setSelectedEventId('');
      setEventName(value.slice(5));
      return;
    }
    setSelectedEventId(value);
    const matched = activeEvents.find((e) => (e.id || e._id) === value);
    if (!matched) {
      setEventName('');
      return;
    }
    setEventName(matched.eventName);
    if (!serviceDescription.trim() && matched.description) {
      setServiceDescription(matched.description);
    }
    if ((Number(subtotalAmount) || 0) === 0 && matched.price !== null && matched.price !== undefined) {
      recalculateTotals(matched.price, gstPercent, advanceAmount);
    }
  };

  const handleLineItemsChange = (nextItems: InvoiceLineItem[]) => {
    setLineItems(nextItems);
    if (nextItems.length > 0) {
      const summed = nextItems.reduce((sum, it) => sum + (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0), 0);
      recalculateTotals(summed, gstPercent, advanceAmount);
    }
  };

  const handleTotalChange = (val: number) => {
    const clean = Math.max(0, val);
    setSubtotalAmount(clean);
    setGstPercent(0);
    setTotalAmount(clean);
    setPaymentStatus(derivePaymentStatus(clean, advanceAmount));
  };

  const handleAdvanceChange = (val: number) => {
    const clean = Math.max(0, val);
    setAdvanceAmount(clean);
    setPaymentStatus(derivePaymentStatus(totalAmount, clean));
  };

  const handleLogoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/jpg'].includes(file.type)) {
      toast('Unsupported logo format', {
        description: 'Please upload a PNG or JPG image for PDF compatibility.',
        variant: 'error',
      });
      return;
    }
    try {
      const dataUrl = await compressLogoToDataUrl(file);
      setStudioDetails((prev) => ({ ...prev, logoUrl: dataUrl }));
      toast('Studio logo attached', { variant: 'success' });
    } catch (err) {
      toast('Logo upload failed', {
        description: err instanceof Error ? err.message : 'Could not process image',
        variant: 'error',
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studioDetails.studioName.trim()) {
      toast('Studio name is required', { variant: 'error' });
      return;
    }
    if (!customerDetails.name.trim()) {
      toast('Customer name is required', { variant: 'error' });
      return;
    }
    if (advanceExceedsTotal) {
      toast('Invalid advance amount', {
        description: 'Advance amount cannot exceed Total Amount.',
        variant: 'error',
      });
      return;
    }

    setSaving(true);
    try {
      const cleanItems = lineItems
        .filter((it) => it.description.trim() !== '')
        .map((it) => ({
          description: it.description.trim(),
          quantity: Math.max(1, Number(it.quantity) || 1),
          unitPrice: Math.max(0, Number(it.unitPrice) || 0),
        }));

      const payload: Partial<StudioInvoice> = {
        clientId: selectedClientId || undefined,
        invoiceNumber: invoiceNumber.trim() || undefined,
        studioDetails: {
          studioName: studioDetails.studioName.trim(),
          logoUrl: studioDetails.logoUrl.trim() || undefined,
          address: studioDetails.address.trim() || undefined,
          phone: studioDetails.phone.trim() || undefined,
          email: studioDetails.email.trim() || undefined,
        },
        customerDetails: {
          name: customerDetails.name.trim(),
          email: customerDetails.email.trim() || undefined,
          phone: customerDetails.phone.trim() || undefined,
          address: customerDetails.address.trim() || undefined,
        },
        eventId: selectedEventId || undefined,
        eventName: eventName.trim() || undefined,
        invoiceDate,
        eventDate: eventDate || undefined,
        serviceDescription: serviceDescription.trim(),
        items: cleanItems,
        subtotal: Number(subtotalAmount) || 0,
        gstPercent: Number(gstPercent) || 0,
        tax: computedGstAmount,
        totalAmount: Number(totalAmount) || 0,
        advanceAmount: Number(advanceAmount) || 0,
        balanceAmount: computedBalance,
        paymentStatus,
        paymentMethod: paymentMethod.trim() || undefined,
        paidAt: paymentDate || undefined,
        paymentTerms: paymentTerms.trim() || undefined,
      };

      let saved: StudioInvoice;
      if (editing) {
        saved = await api.invoices.update(editing.id || editing._id || '', payload);
        toast('Invoice updated', { description: saved.invoiceNumber, variant: 'success' });
      } else {
        saved = await api.invoices.create(payload);
        toast('Invoice created', { description: saved.invoiceNumber, variant: 'success' });
      }
      setFormOpen(false);
      setPreviewInvoice(saved);
      await loadData();
    } catch (err) {
      toast('Could not save invoice', {
        description: err instanceof Error ? err.message : 'Please check your input.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadPdf = async (inv: StudioInvoice) => {
    const id = inv.id || inv._id || '';
    if (!id) return;
    setDownloadingId(id);
    try {
      await api.invoices.downloadPdf(id, buildPdfFilename(inv));
      toast('Invoice PDF downloaded', { description: buildPdfFilename(inv), variant: 'success' });
    } catch (err) {
      toast('PDF download failed', {
        description: err instanceof Error ? err.message : 'Unable to generate PDF',
        variant: 'error',
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const handlePrintInvoice = (inv: StudioInvoice) => {
    setPreviewInvoice(inv);
    window.setTimeout(() => {
      document.body.classList.add('printing-invoice');
      const cleanup = () => {
        document.body.classList.remove('printing-invoice');
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup);
      window.print();
      window.setTimeout(cleanup, 1500);
    }, 120);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const id = deleteTarget.id || deleteTarget._id || '';
    setDeleting(true);
    try {
      await api.invoices.delete(id);
      if (previewInvoice && (previewInvoice.id || previewInvoice._id) === id) {
        setPreviewInvoice(null);
      }
      toast('Invoice deleted', { description: deleteTarget.invoiceNumber, variant: 'success' });
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      toast('Delete failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">Invoice Generator</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Create branded A4 studio invoices, track advance &amp; balance payments, preview, print, or export PDF.
          </p>
        </div>

        <button type="button" onClick={() => void openCreateModal()} className="btn-primary py-2.5 px-5 text-xs self-start">
          <Plus className="w-4 h-4" />
          Create Invoice
        </button>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-panel p-4">
          <p className="text-xs text-[#94A3B8]">Total Invoices</p>
          <p className="mt-1.5 text-2xl font-extrabold font-mono">{summary.count}</p>
        </div>
        <div className="glass-panel p-4">
          <p className="text-xs text-[#94A3B8]">Total Billed</p>
          <p className="mt-1.5 text-2xl font-extrabold font-mono text-[#F8FAFC]">{formatINR(summary.totalBilled)}</p>
        </div>
        <div className="glass-panel p-4">
          <p className="text-xs text-[#94A3B8]">Advance / Collected</p>
          <p className="mt-1.5 text-2xl font-extrabold font-mono text-emerald-400">{formatINR(summary.totalAdvance)}</p>
        </div>
        <div className="glass-panel p-4">
          <p className="text-xs text-[#94A3B8]">Pending Balance</p>
          <p className="mt-1.5 text-2xl font-extrabold font-mono text-[#F59E0B]">{formatINR(summary.totalBalance)}</p>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="glass-panel p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
        <div className="lg:col-span-2">
          <label className="block text-[11px] font-medium text-[#94A3B8] mb-1">Search</label>
          <div className="relative">
            <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Invoice #, customer, event…"
              className="input-field pl-9 py-2 text-xs"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#94A3B8] mb-1">Payment Status</label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="input-field py-2 text-xs"
          >
            <option value="all">All Statuses</option>
            <option value="paid">Paid</option>
            <option value="partially_paid">Partially Paid</option>
            <option value="unpaid">Unpaid</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#94A3B8] mb-1">From Date</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="input-field py-2 text-xs"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#94A3B8] mb-1">To Date</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="input-field py-2 text-xs"
          />
        </div>
      </div>

      {error && (
        <div className="glass-panel p-4 border-rose-500/35 bg-rose-500/10 flex items-center gap-3 text-xs text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Invoice History Table */}
      <div className="glass-panel overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-sm text-[#94A3B8]">Loading invoices…</div>
        ) : invoices.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <Receipt className="w-10 h-10 text-[#F59E0B]/70 mx-auto" />
            <h2 className="text-lg font-bold">No invoices found</h2>
            <p className="text-xs text-[#94A3B8] max-w-md mx-auto">
              Create your first branded studio invoice with automatic numbering, logo support, and one-click PDF export.
            </p>
            <button type="button" onClick={() => void openCreateModal()} className="btn-primary text-xs">
              <Plus className="w-3.5 h-3.5" /> Create Invoice
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#080B14]/75 text-xs uppercase text-[#94A3B8]">
                <tr>
                  <th className="py-3.5 px-5">Invoice #</th>
                  <th className="py-3.5 px-5">Customer</th>
                  <th className="py-3.5 px-5">Event &amp; Dates</th>
                  <th className="py-3.5 px-5">Total / Advance / Balance</th>
                  <th className="py-3.5 px-5">Status</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {invoices.map((inv) => {
                  const iid = inv.id || inv._id || '';
                  const isDownloading = downloadingId === iid;
                  return (
                    <tr key={iid} className="hover:bg-white/[0.02]">
                      <td className="py-3.5 px-5 font-mono text-xs font-bold text-[#F59E0B]">
                        {inv.invoiceNumber}
                      </td>
                      <td className="py-3.5 px-5">
                        <p className="text-sm font-semibold">{inv.customerDetails.name}</p>
                        {inv.customerDetails.phone && (
                          <p className="text-[11px] font-mono text-[#94A3B8]">{inv.customerDetails.phone}</p>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-xs">
                        <p className="font-medium text-[#F8FAFC]">{inv.eventName || 'Photography Service'}</p>
                        <p className="text-[#94A3B8]">
                          Issued: {formatDate(inv.invoiceDate)}
                          {inv.eventDate ? ` • Event: ${formatDate(inv.eventDate)}` : ''}
                        </p>
                      </td>
                      <td className="py-3.5 px-5 text-xs font-mono">
                        <p className="text-[#F8FAFC] font-bold">{formatINR(inv.totalAmount)}</p>
                        <p className="text-[11px] text-[#94A3B8]">
                          Adv: <span className="text-emerald-400">{formatINR(inv.advanceAmount)}</span> • Bal:{' '}
                          <span className="text-[#FBBF24]">{formatINR(inv.balanceAmount)}</span>
                        </p>
                      </td>
                      <td className="py-3.5 px-5">
                        <StatusBadge status={inv.paymentStatus} />
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPreviewInvoice(inv)}
                            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/10"
                            title="Preview Invoice"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={isDownloading}
                            onClick={() => void handleDownloadPdf(inv)}
                            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F59E0B] hover:bg-white/10 disabled:opacity-50"
                            title="Download PDF"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePrintInvoice(inv)}
                            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#60A5FA] hover:bg-white/10"
                            title="Print Invoice"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void openEditModal(inv)}
                            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/10"
                            title="Edit Invoice"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(inv)}
                            className="p-2 rounded-lg text-[#94A3B8] hover:text-rose-400 hover:bg-white/10"
                            title="Delete Invoice"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Invoice Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Edit Invoice — ${editing.invoiceNumber}` : 'Create Studio Invoice'}
        subtitle="Configure studio branding, customer info, event scope, and payment breakdown."
        size="xl"
      >
        <form onSubmit={handleSaveInvoice} className="space-y-6">
          {/* 1. STUDIO DETAILS */}
          <section className="rounded-xl bg-[#080B14]/70 border border-white/10 p-4 space-y-4">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#F59E0B]">
              1. Studio Details
            </h4>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
              <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#94A3B8] mb-1">Studio Name *</label>
                  <input
                    type="text"
                    required
                    value={studioDetails.studioName}
                    onChange={(e) => setStudioDetails({ ...studioDetails, studioName: e.target.value })}
                    placeholder="Lumen & Grace Studio"
                    className="input-field text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8] mb-1">Studio Phone</label>
                  <input
                    type="text"
                    value={studioDetails.phone}
                    onChange={(e) => setStudioDetails({ ...studioDetails, phone: e.target.value })}
                    placeholder="+91 98765 43210"
                    className="input-field text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8] mb-1">Studio Email</label>
                  <input
                    type="email"
                    value={studioDetails.email}
                    onChange={(e) => setStudioDetails({ ...studioDetails, email: e.target.value })}
                    placeholder="studio@phoenixora.app"
                    className="input-field text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8] mb-1">Studio Address</label>
                  <input
                    type="text"
                    value={studioDetails.address}
                    onChange={(e) => setStudioDetails({ ...studioDetails, address: e.target.value })}
                    placeholder="Indiranagar, Bengaluru"
                    className="input-field text-xs"
                  />
                </div>
              </div>

              {/* Studio Logo Upload + Preview */}
              <div className="rounded-xl bg-[#111827]/70 border border-white/10 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#94A3B8]">Studio Logo</span>
                  {studioDetails.logoUrl && (
                    <button
                      type="button"
                      onClick={() => setStudioDetails({ ...studioDetails, logoUrl: '' })}
                      className="text-[11px] text-rose-300 hover:underline flex items-center gap-1"
                    >
                      <X className="w-3 h-3" /> Remove
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  {studioDetails.logoUrl ? (
                    <img
                      src={studioDetails.logoUrl}
                      alt="Studio Logo Preview"
                      className="w-12 h-12 rounded-lg object-contain bg-white p-1 border border-white/15 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-lg bg-[#080B14] border border-dashed border-white/20 flex items-center justify-center text-[#94A3B8] shrink-0">
                      <ImagePlus className="w-5 h-5" />
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="btn-secondary py-1.5 px-3 text-xs w-full justify-center"
                  >
                    Upload PNG/JPG
                  </button>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg"
                    onChange={(e) => void handleLogoFileUpload(e)}
                    className="hidden"
                  />
                </div>

                <input
                  type="text"
                  value={studioDetails.logoUrl}
                  onChange={(e) => setStudioDetails({ ...studioDetails, logoUrl: e.target.value })}
                  placeholder="Or paste logo image URL"
                  className="input-field py-1.5 text-[11px]"
                />
              </div>
            </div>
          </section>

          {/* 2. CUSTOMER DETAILS */}
          <section className="rounded-xl bg-[#080B14]/70 border border-white/10 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#60A5FA]">
                2. Customer Details
              </h4>
              <div className="w-full sm:w-64">
                <select
                  value={selectedClientId}
                  onChange={(e) => handleSelectCrmClient(e.target.value)}
                  className="input-field text-xs py-1.5"
                >
                  <option value="">Auto-fill from CRM Client…</option>
                  {crmClients.map((c) => {
                    const cid = c.id || c._id || '';
                    return (
                      <option key={cid} value={cid}>
                        {c.name} ({c.email})
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Customer Name *</label>
                <input
                  type="text"
                  required
                  value={customerDetails.name}
                  onChange={(e) => setCustomerDetails({ ...customerDetails, name: e.target.value })}
                  placeholder="Aarav & Meera"
                  className="input-field text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Customer Email</label>
                <input
                  type="email"
                  value={customerDetails.email}
                  onChange={(e) => setCustomerDetails({ ...customerDetails, email: e.target.value })}
                  placeholder="client@example.com"
                  className="input-field text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Customer Phone</label>
                <input
                  type="text"
                  value={customerDetails.phone}
                  onChange={(e) => setCustomerDetails({ ...customerDetails, phone: e.target.value })}
                  placeholder="+91 99001 12233"
                  className="input-field text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Customer Address</label>
                <input
                  type="text"
                  value={customerDetails.address}
                  onChange={(e) => setCustomerDetails({ ...customerDetails, address: e.target.value })}
                  placeholder="Koramangala, Bengaluru"
                  className="input-field text-xs"
                />
              </div>
            </div>
          </section>

          {/* 3. INVOICE DETAILS */}
          <section className="rounded-xl bg-[#080B14]/70 border border-white/10 p-4 space-y-4">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#F59E0B]">
              3. Invoice &amp; Event Details
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Invoice Number</label>
                <input
                  type="text"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  className="input-field text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Invoice Date *</label>
                <input
                  type="date"
                  required
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  className="input-field text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Event Date</label>
                <input
                  type="date"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  className="input-field text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Event Type</label>
                <select
                  value={selectedEventId || (eventName ? `type:${eventName}` : '')}
                  onChange={(e) => handleEventSelection(e.target.value)}
                  className="input-field text-xs"
                >
                  <option value="">Select Event Type…</option>
                  {activeEvents.map((ev) => (
                    <option key={ev.id || ev._id} value={ev.id || ev._id}>
                      {ev.eventName}
                      {ev.price !== null && ev.price !== undefined ? ` (${formatINR(ev.price)})` : ''}
                    </option>
                  ))}
                  {CANONICAL_EVENT_TYPES.filter(
                    (t) => !activeEvents.some((ev) => ev.eventName.toLowerCase() === t.toLowerCase())
                  ).map((t) => (
                    <option key={t} value={`type:${t}`}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {!selectedEventId && (
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Or Custom Event Label</label>
                <input
                  type="text"
                  value={eventName}
                  onChange={(e) => setEventName(e.target.value)}
                  placeholder="e.g., Destination Wedding Coverage"
                  className="input-field text-xs"
                />
              </div>
            )}

            <div>
              <label className="block text-xs text-[#94A3B8] mb-1">Service Description</label>
              <textarea
                rows={2}
                value={serviceDescription}
                onChange={(e) => setServiceDescription(e.target.value)}
                placeholder="Candid + traditional coverage, 2 photographers, edited gallery & 40-sheet album"
                className="input-field text-xs resize-none"
              />
            </div>

            {/* Optional Multi-Line Items Builder */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#94A3B8]">
                  Itemized Line Items (Optional — auto-sums Total Amount)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    handleLineItemsChange([
                      ...lineItems,
                      { description: eventName || 'Photography Coverage', quantity: 1, unitPrice: 0 },
                    ])
                  }
                  className="inline-flex items-center gap-1 text-xs text-[#F59E0B] hover:underline font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Line Item
                </button>
              </div>

              {lineItems.map((item, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2">
                  <input
                    type="text"
                    placeholder="Line description"
                    value={item.description}
                    onChange={(e) =>
                      handleLineItemsChange(
                        lineItems.map((row, i) => (i === idx ? { ...row, description: e.target.value } : row))
                      )
                    }
                    className="input-field col-span-6 text-xs py-2"
                  />
                  <input
                    type="number"
                    min={1}
                    value={item.quantity}
                    onChange={(e) =>
                      handleLineItemsChange(
                        lineItems.map((row, i) =>
                          i === idx ? { ...row, quantity: Number(e.target.value) } : row
                        )
                      )
                    }
                    className="input-field col-span-2 text-xs py-2"
                  />
                  <input
                    type="number"
                    min={0}
                    value={item.unitPrice}
                    onChange={(e) =>
                      handleLineItemsChange(
                        lineItems.map((row, i) =>
                          i === idx ? { ...row, unitPrice: Number(e.target.value) } : row
                        )
                      )
                    }
                    className="input-field col-span-3 text-xs py-2"
                  />
                  <button
                    type="button"
                    onClick={() => handleLineItemsChange(lineItems.filter((_, i) => i !== idx))}
                    className="col-span-1 text-[#94A3B8] hover:text-rose-400 flex items-center justify-center"
                    aria-label="Remove line item"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* 4. PAYMENT DETAILS */}
          <section className="rounded-xl bg-[#080B14]/70 border border-white/10 p-4 space-y-4">
            <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
              4. Payment Details
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Subtotal (INR)</label>
                <input
                  type="number"
                  min={0}
                  value={subtotalAmount}
                  onChange={(e) => recalculateTotals(Number(e.target.value), gstPercent, advanceAmount)}
                  className="input-field text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">GST %</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={gstPercent}
                  onChange={(e) => recalculateTotals(subtotalAmount, Number(e.target.value), advanceAmount)}
                  className="input-field text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">GST Amount (Auto)</label>
                <div className="input-field text-xs font-mono bg-[#111827]/70 flex items-center text-[#94A3B8]">
                  {formatINR(computedGstAmount)}
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Grand Total (INR) *</label>
                <input
                  type="number"
                  min={0}
                  required
                  value={totalAmount}
                  onChange={(e) => handleTotalChange(Number(e.target.value))}
                  className="input-field text-xs font-mono font-bold"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Advance Amount Paid (INR)</label>
                <input
                  type="number"
                  min={0}
                  value={advanceAmount}
                  onChange={(e) => handleAdvanceChange(Number(e.target.value))}
                  className={cn(
                    'input-field text-xs font-mono',
                    advanceExceedsTotal && 'border-rose-500 focus:border-rose-500'
                  )}
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Pending Balance (Auto)</label>
                <div className="input-field text-xs font-mono font-bold text-[#F59E0B] bg-[#111827]/70 flex items-center">
                  {formatINR(computedBalance)}
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Payment Date</label>
                <input
                  type="date"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="input-field text-xs"
                />
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Payment Method</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="input-field text-xs"
                >
                  <option value="UPI">UPI</option>
                  <option value="Cash">Cash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Card">Card</option>
                  <option value="Razorpay">Razorpay</option>
                  <option value="Cheque">Cheque</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Payment Status</label>
                <select
                  value={paymentStatus}
                  onChange={(e) => setPaymentStatus(e.target.value as StudioInvoicePaymentStatus)}
                  className="input-field text-xs"
                >
                  <option value="paid">Paid</option>
                  <option value="partially_paid">Partially Paid</option>
                  <option value="unpaid">Unpaid</option>
                </select>
              </div>
            </div>

            {advanceExceedsTotal && (
              <p className="text-xs text-rose-400">
                Advance amount ({formatINR(advanceAmount)}) cannot exceed Total Amount ({formatINR(totalAmount)}).
              </p>
            )}

            <div>
              <label className="block text-xs text-[#94A3B8] mb-1">Payment Terms (Optional)</label>
              <input
                type="text"
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
                placeholder="Payment terms, UPI/bank instructions, or delivery milestones"
                className="input-field text-xs"
              />
            </div>
          </section>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setFormOpen(false)} className="btn-secondary text-xs">
              Cancel
            </button>
            <button type="submit" disabled={saving || advanceExceedsTotal} className="btn-primary text-xs">
              <FileText className="w-4 h-4" />
              {saving ? 'Saving Invoice…' : editing ? 'Update Invoice' : 'Save & Preview Invoice'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Clean White A4 Preview Modal */}
      <Modal
        open={Boolean(previewInvoice)}
        onClose={() => setPreviewInvoice(null)}
        title={previewInvoice ? `Invoice Preview — ${previewInvoice.invoiceNumber}` : 'Invoice Preview'}
        subtitle="Clean white A4 printable layout"
        size="xl"
      >
        {previewInvoice && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void openEditModal(previewInvoice)}
                className="btn-secondary py-1.5 px-3 text-xs"
              >
                <Edit3 className="w-3.5 h-3.5" /> Edit
              </button>
              <button
                type="button"
                onClick={() => handlePrintInvoice(previewInvoice)}
                className="btn-secondary py-1.5 px-3 text-xs"
              >
                <Printer className="w-3.5 h-3.5" /> Print Invoice
              </button>
              <button
                type="button"
                disabled={downloadingId === (previewInvoice.id || previewInvoice._id)}
                onClick={() => void handleDownloadPdf(previewInvoice)}
                className="btn-primary py-1.5 px-4 text-xs"
              >
                <Download className="w-3.5 h-3.5" />
                {downloadingId === (previewInvoice.id || previewInvoice._id) ? 'Generating PDF…' : 'Download PDF'}
              </button>
              <button
                type="button"
                disabled={sharingWaId === (previewInvoice.id || previewInvoice._id)}
                onClick={async () => {
                  const id = previewInvoice.id || previewInvoice._id || '';
                  setSharingWaId(id);
                  try {
                    const outcome = await shareInvoiceViaWhatsApp(
                      previewInvoice,
                      buildPdfFilename(previewInvoice)
                    );
                    if (outcome.mode === 'native_share') {
                      toast('Share sheet opened', {
                        description: 'Select WhatsApp and confirm Send to deliver the PDF.',
                        variant: 'info',
                      });
                    } else if (outcome.mode === 'whatsapp_web_fallback') {
                      toast('PDF downloaded & WhatsApp opened', {
                        description: `Attach "${outcome.filename}" in the WhatsApp chat and press Send.`,
                        variant: 'info',
                      });
                    }
                  } catch (err) {
                    toast('WhatsApp share failed', {
                      description: err instanceof Error ? err.message : 'Unable to share via WhatsApp',
                      variant: 'error',
                    });
                  } finally {
                    setSharingWaId(null);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25 transition-colors disabled:opacity-50"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                {sharingWaId === (previewInvoice.id || previewInvoice._id) ? 'Preparing PDF…' : 'Send via WhatsApp'}
              </button>
            </div>

            <InvoiceA4Preview invoice={previewInvoice} />
          </div>
        )}
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Invoice"
        size="sm"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-sm text-[#94A3B8]">
              Delete invoice <span className="font-mono font-bold text-[#F8FAFC]">{deleteTarget.invoiceNumber}</span>{' '}
              for <span className="font-semibold text-[#F8FAFC]">{deleteTarget.customerDetails.name}</span>?
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeleteTarget(null)} className="btn-secondary text-xs">
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="btn-primary bg-gradient-to-r from-rose-500 to-rose-600 text-white shadow-none hover:from-rose-400 hover:to-rose-500 text-xs"
              >
                {deleting ? 'Deleting…' : 'Delete Invoice'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
