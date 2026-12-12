import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Eye,
  FileText,
  MessageCircle,
  Plus,
  StickyNote,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { getStudioCache, setStudioCache, STUDIO_CACHE_KEYS } from '@/lib/studioCache';
import { shareInvoiceViaWhatsApp } from '@/lib/whatsappInvoice';
import { useToast } from '@/context/ToastContext';
import { CANONICAL_EVENT_TYPES, cn, formatDate, formatINR } from '@/lib/constants';
import { CrmBooking, CrmClient, InvoiceLineItem, StudioEvent, StudioInvoice, StudioInvoicePaymentStatus } from '@/types';
import { Modal } from '@/components/ui/Modal';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { InvoiceA4Preview } from '@/components/invoices/InvoiceA4Preview';

type CrmTab = 'clients' | 'bookings' | 'invoices' | 'notes';

export const StudioCrmPage: React.FC<{ initialTab?: CrmTab }> = ({ initialTab = 'clients' }) => {
  const { toast } = useToast();
  const [tab, setTab] = useState<CrmTab>(initialTab);
  const [clients, setClients] = useState<CrmClient[]>(
    () => getStudioCache<CrmClient[]>(STUDIO_CACHE_KEYS.clients) ?? []
  );
  const [bookings, setBookings] = useState<CrmBooking[]>(
    () => getStudioCache<CrmBooking[]>(STUDIO_CACHE_KEYS.bookings) ?? []
  );
  const [invoices, setInvoices] = useState<StudioInvoice[]>(
    () => getStudioCache<StudioInvoice[]>(STUDIO_CACHE_KEYS.invoices) ?? []
  );
  const [studioEvents, setStudioEvents] = useState<StudioEvent[]>(
    () => getStudioCache<StudioEvent[]>(STUDIO_CACHE_KEYS.activeEvents) ?? []
  );
  const [previewInvoice, setPreviewInvoice] = useState<StudioInvoice | null>(null);
  const [sharingWaId, setSharingWaId] = useState<string | null>(null);
  const [loading, setLoading] = useState(
    () =>
      getStudioCache<CrmClient[]>(STUDIO_CACHE_KEYS.clients) === undefined ||
      getStudioCache<CrmBooking[]>(STUDIO_CACHE_KEYS.bookings) === undefined
  );

  const [selectedClient, setSelectedClient] = useState<CrmClient | null>(null);
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [editingClientId, setEditingClientId] = useState<string | null>(null);
  const [savingClient, setSavingClient] = useState(false);
  const [clientForm, setClientForm] = useState({
    name: '',
    email: '',
    phone: '',
    address: '',
    eventType: 'Wedding',
    notes: '',
  });

  const [bookingModalOpen, setBookingModalOpen] = useState(false);
  const [editingBookingId, setEditingBookingId] = useState<string | null>(null);
  const [savingBooking, setSavingBooking] = useState(false);
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);
  const [expandedBookingId, setExpandedBookingId] = useState<string | null>(null);
  const [bookingForm, setBookingForm] = useState({
    title: '',
    clientId: '',
    eventType: 'Wedding',
    eventDate: '',
    venue: '',
    packageAmount: '',
    status: 'confirmed' as CrmBooking['status'],
    notes: '',
  });

  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [savingInvoice, setSavingInvoice] = useState(false);
  const [invoiceForm, setInvoiceForm] = useState({
    clientId: '',
    bookingId: '',
    customerName: '',
    customerEmail: '',
    customerPhone: '',
    customerAddress: '',
    eventType: 'Wedding',
    eventDate: '',
    invoiceDate: new Date().toISOString().slice(0, 10),
    dueDate: '',
    serviceDescription: '',
    taxPercent: 18,
    advanceAmount: 0,
    paymentDate: '',
    paymentMethod: 'UPI',
    notes: '',
  });
  const [lineItems, setLineItems] = useState<InvoiceLineItem[]>([
    { description: 'Photography Coverage Package', quantity: 1, unitPrice: 0 },
  ]);

  const eventTypeOptions = useMemo(() => {
    const merged = [...CANONICAL_EVENT_TYPES];
    for (const ev of studioEvents) {
      const label = (ev.eventName || '').trim();
      if (label && !merged.some((item) => item.toLowerCase() === label.toLowerCase())) {
        merged.push(label);
      }
    }
    return merged;
  }, [studioEvents]);

  const loadAll = useCallback(async () => {
    const hasCached =
      getStudioCache<CrmClient[]>(STUDIO_CACHE_KEYS.clients) !== undefined &&
      getStudioCache<CrmBooking[]>(STUDIO_CACHE_KEYS.bookings) !== undefined;
    if (!hasCached) setLoading(true);
    try {
      const [c, b, inv, ev] = await Promise.all([
        api.crm.listClients().catch(() => null),
        api.crm.listBookings().catch(() => null),
        api.invoices.list().catch(() => null),
        api.events.list({ status: 'active' }).catch(() => null),
      ]);
      if (Array.isArray(c)) {
        setStudioCache(STUDIO_CACHE_KEYS.clients, c);
        setClients(c);
      }
      if (Array.isArray(b)) {
        setStudioCache(STUDIO_CACHE_KEYS.bookings, b);
        setBookings(b);
      }
      if (Array.isArray(inv)) {
        setStudioCache(STUDIO_CACHE_KEYS.invoices, inv);
        setInvoices(inv);
      }
      if (Array.isArray(ev)) {
        setStudioCache(STUDIO_CACHE_KEYS.activeEvents, ev);
        setStudioEvents(ev);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openAddClientModal = () => {
    setEditingClientId(null);
    setClientForm({ name: '', email: '', phone: '', address: '', eventType: 'Wedding', notes: '' });
    setClientModalOpen(true);
  };

  const openEditClientModal = (c: CrmClient) => {
    setEditingClientId(c.id || c._id || null);
    setClientForm({
      name: c.name || '',
      email: c.email || '',
      phone: c.phone || '',
      address: c.address || '',
      eventType: c.eventType || 'Wedding',
      notes: c.notes || '',
    });
    setClientModalOpen(true);
  };

  const handleSaveClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingClient) return;
    setSavingClient(true);
    try {
      const payload = {
        name: clientForm.name.trim(),
        email: clientForm.email.trim(),
        phone: clientForm.phone.trim() || undefined,
        address: clientForm.address.trim() || undefined,
        eventType: clientForm.eventType,
        notes: clientForm.notes.trim() || undefined,
      };
      if (editingClientId) {
        await api.crm.updateClient(editingClientId, payload);
        toast('Client updated in CRM', { variant: 'success' });
      } else {
        await api.crm.createClient(payload);
        toast('Client added to CRM', { variant: 'success' });
      }
      setClientModalOpen(false);
      setEditingClientId(null);
      setClientForm({ name: '', email: '', phone: '', address: '', eventType: 'Wedding', notes: '' });
      await loadAll();
    } catch (err) {
      toast(editingClientId ? 'Could not update client' : 'Could not add client', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setSavingClient(false);
    }
  };

  const handleDeleteClient = async (id: string) => {
    try {
      await api.crm.deleteClient(id);
      if (selectedClient && (selectedClient.id === id || selectedClient._id === id)) {
        setSelectedClient(null);
      }
      toast('Client deleted', { variant: 'success' });
      await loadAll();
    } catch (err) {
      toast('Delete failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const openEditBookingModal = (b: CrmBooking) => {
    setEditingBookingId(b.id || b._id || null);
    setBookingForm({
      title: b.title || '',
      clientId: b.clientId || '',
      eventType: b.eventType || 'Wedding',
      eventDate: b.eventDate ? b.eventDate.slice(0, 10) : '',
      venue: b.venue || '',
      packageAmount: b.packageAmount !== undefined && b.packageAmount !== null ? String(b.packageAmount) : '',
      status: b.status || 'confirmed',
      notes: b.notes || '',
    });
    setBookingModalOpen(true);
  };

  const handleCreateBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingBooking) return;
    setSavingBooking(true);
    try {
      const payload = {
        title: bookingForm.title.trim(),
        clientId: bookingForm.clientId || undefined,
        eventType: bookingForm.eventType,
        eventDate: bookingForm.eventDate,
        venue: bookingForm.venue.trim() || undefined,
        packageAmount: bookingForm.packageAmount ? Number(bookingForm.packageAmount) : undefined,
        status: bookingForm.status,
        notes: bookingForm.notes.trim() || undefined,
      };
      if (editingBookingId) {
        await api.crm.updateBooking(editingBookingId, payload);
        toast('Booking updated', { variant: 'success' });
      } else {
        await api.crm.createBooking(payload);
        toast('Booking scheduled', { variant: 'success' });
      }
      setBookingModalOpen(false);
      setEditingBookingId(null);
      setBookingForm({
        title: '',
        clientId: '',
        eventType: 'Wedding',
        eventDate: '',
        venue: '',
        packageAmount: '',
        status: 'confirmed',
        notes: '',
      });
      await loadAll();
    } catch (err) {
      toast(editingBookingId ? 'Could not update booking' : 'Could not create booking', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setSavingBooking(false);
    }
  };

  const handleBookingStatus = async (id: string, status: CrmBooking['status']) => {
    try {
      await api.crm.updateBooking(id, { status });
      toast('Booking updated', { variant: 'success' });
      await loadAll();
    } catch (err) {
      toast('Update failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const invoiceSubtotal = useMemo(
    () => lineItems.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0), 0),
    [lineItems]
  );
  const invoiceGstAmount = Number(((invoiceSubtotal * (Number(invoiceForm.taxPercent) || 0)) / 100).toFixed(2));
  const invoiceTotal = Number((invoiceSubtotal + invoiceGstAmount).toFixed(2));
  const invoiceAdvance = Math.max(0, Number(invoiceForm.advanceAmount) || 0);
  const invoiceBalance = Math.max(0, Number((invoiceTotal - invoiceAdvance).toFixed(2)));
  const invoicePaymentStatus: StudioInvoicePaymentStatus =
    invoiceTotal > 0 && invoiceAdvance >= invoiceTotal
      ? 'paid'
      : invoiceAdvance > 0
        ? 'partially_paid'
        : 'unpaid';

  const handleSelectInvoiceClient = (clientId: string) => {
    const client = clients.find((c) => (c.id || c._id) === clientId);
    if (!client) {
      setInvoiceForm((prev) => ({
        ...prev,
        clientId: '',
        bookingId: '',
        customerName: '',
        customerEmail: '',
        customerPhone: '',
        customerAddress: '',
      }));
      return;
    }
    const clientBooking = bookings.find((b) => b.clientId === clientId);
    const resolvedEventType = clientBooking?.eventType || client.eventType || 'Wedding';
    const matchedEvent = studioEvents.find(
      (ev) => ev.eventName.toLowerCase() === resolvedEventType.toLowerCase()
    );
    const pkgAmount = clientBooking?.packageAmount ?? matchedEvent?.price ?? 0;

    setInvoiceForm((prev) => ({
      ...prev,
      clientId,
      bookingId: clientBooking ? clientBooking.id || clientBooking._id || '' : '',
      customerName: client.name || '',
      customerEmail: client.email || '',
      customerPhone: client.phone || '',
      customerAddress: client.address || '',
      eventType: resolvedEventType,
      eventDate: clientBooking?.eventDate ? clientBooking.eventDate.slice(0, 10) : prev.eventDate,
      serviceDescription:
        prev.serviceDescription || matchedEvent?.description || `${resolvedEventType} Photography Coverage`,
    }));

    if (pkgAmount > 0 && lineItems.length === 1 && (lineItems[0].unitPrice || 0) === 0) {
      setLineItems([
        {
          description: `${resolvedEventType} Photography Package`,
          quantity: 1,
          unitPrice: pkgAmount,
        },
      ]);
    }
  };

  const handleSelectInvoiceBooking = (bookingId: string) => {
    const booking = bookings.find((b) => (b.id || b._id) === bookingId);
    if (!booking) {
      setInvoiceForm((prev) => ({ ...prev, bookingId: '' }));
      return;
    }
    setInvoiceForm((prev) => ({
      ...prev,
      bookingId,
      eventType: booking.eventType || prev.eventType,
      eventDate: booking.eventDate ? booking.eventDate.slice(0, 10) : prev.eventDate,
      serviceDescription: booking.title || prev.serviceDescription,
    }));
    if (booking.packageAmount && booking.packageAmount > 0) {
      setLineItems([
        {
          description: booking.title || `${booking.eventType} Photography Package`,
          quantity: 1,
          unitPrice: booking.packageAmount,
        },
      ]);
    }
  };

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingInvoice) return;
    if (!invoiceForm.customerName.trim()) {
      toast('Client name is required', { variant: 'error' });
      return;
    }
    if (invoiceAdvance > invoiceTotal) {
      toast('Advance paid cannot exceed Grand Total', { variant: 'error' });
      return;
    }
    setSavingInvoice(true);
    try {
      const cleanItems = lineItems
        .filter((it) => it.description.trim() !== '')
        .map((it) => ({
          description: it.description.trim(),
          quantity: Math.max(1, Number(it.quantity) || 1),
          unitPrice: Math.max(0, Number(it.unitPrice) || 0),
        }));

      const created = await api.invoices.create({
        clientId: invoiceForm.clientId || undefined,
        customerDetails: {
          name: invoiceForm.customerName.trim(),
          email: invoiceForm.customerEmail.trim() || undefined,
          phone: invoiceForm.customerPhone.trim() || undefined,
          address: invoiceForm.customerAddress.trim() || undefined,
        },
        eventName: invoiceForm.eventType || undefined,
        invoiceDate: invoiceForm.invoiceDate || new Date().toISOString().slice(0, 10),
        eventDate: invoiceForm.eventDate || undefined,
        serviceDescription: invoiceForm.serviceDescription.trim(),
        items: cleanItems,
        subtotal: invoiceSubtotal,
        gstPercent: Number(invoiceForm.taxPercent) || 0,
        tax: invoiceGstAmount,
        totalAmount: invoiceTotal,
        advanceAmount: invoiceAdvance,
        balanceAmount: invoiceBalance,
        paymentStatus: invoicePaymentStatus,
        paymentMethod: invoiceForm.paymentMethod || undefined,
        paidAt: invoiceForm.paymentDate || undefined,
        paymentTerms: invoiceForm.notes.trim() || undefined,
      });
      toast('Invoice created', { description: created.invoiceNumber, variant: 'success' });
      setInvoiceModalOpen(false);
      setPreviewInvoice(created);
      await loadAll();
    } catch (err) {
      toast('Could not create invoice', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setSavingInvoice(false);
    }
  };

  const handleMarkPaid = async (inv: StudioInvoice) => {
    const iid = inv.id || inv._id || '';
    try {
      await api.invoices.update(iid, {
        advanceAmount: inv.totalAmount,
        paymentStatus: 'paid',
        paidAt: new Date().toISOString().slice(0, 10),
      });
      toast('Invoice marked as paid', { variant: 'success' });
      await loadAll();
    } catch (err) {
      toast('Action failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  // Interactive Event Calendar days
  const calendarDays = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const firstDay = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ day: number | null; dateStr?: string }> = [];
    for (let i = 0; i < firstDay; i += 1) cells.push({ day: null });
    for (let d = 1; d <= totalDays; d += 1) {
      const mm = String(month + 1).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      cells.push({ day: d, dateStr: `${year}-${mm}-${dd}` });
    }
    return cells;
  }, [calendarMonth]);

  const bookingsByDate = useMemo(() => {
    const map: Record<string, CrmBooking[]> = {};
    bookings.forEach((b) => {
      const key = (b.eventDate || '').slice(0, 10);
      if (!key) return;
      if (!map[key]) map[key] = [];
      map[key].push(b);
    });
    return map;
  }, [bookings]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">Studio CRM</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Clients, interactive shoot calendar, wedding bookings, invoices, and reminders.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={openAddClientModal} className="btn-secondary py-2 px-3 text-xs">
            <Plus className="w-3.5 h-3.5" /> Add Client
          </button>
          <button type="button" onClick={() => setBookingModalOpen(true)} className="btn-secondary py-2 px-3 text-xs">
            <CalendarDays className="w-3.5 h-3.5" /> Add Booking
          </button>
          <button type="button" onClick={() => setInvoiceModalOpen(true)} className="btn-primary py-2 px-3.5 text-xs">
            <FileText className="w-3.5 h-3.5" /> New Invoice
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-white/10 pb-3">
        {[
          { id: 'clients', label: `Clients (${clients.length})`, icon: Users },
          { id: 'bookings', label: `Bookings & Calendar (${bookings.length})`, icon: CalendarDays },
          { id: 'invoices', label: `Invoices (${invoices.length})`, icon: FileText },
          { id: 'notes', label: 'Notes & Reminders', icon: StickyNote },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as CrmTab)}
              className={cn(
                'inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all',
                tab === item.id
                  ? 'bg-[#F59E0B] text-[#080B14]'
                  : 'bg-white/5 text-[#94A3B8] hover:text-[#F8FAFC]'
              )}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="glass-panel p-12 text-center text-sm text-[#94A3B8]">Loading Studio CRM…</div>
      ) : (
        <>
          {/* Clients Directory */}
          {tab === 'clients' && (
            <div className="glass-panel overflow-hidden">
              {clients.length === 0 ? (
                <div className="p-12 text-center space-y-2">
                  <Users className="w-9 h-9 text-[#94A3B8]/50 mx-auto" />
                  <p className="text-sm font-semibold">No clients yet</p>
                  <button type="button" onClick={openAddClientModal} className="btn-primary text-xs mt-2">
                    Add First Client
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-[#080B14]/70 text-xs uppercase text-[#94A3B8]">
                      <tr>
                        <th className="py-3 px-5">Client</th>
                        <th className="py-3 px-5">Contact</th>
                        <th className="py-3 px-5">Event Type</th>
                        <th className="py-3 px-5">Notes</th>
                        <th className="py-3 px-5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {clients.map((c) => {
                        const cid = c.id || c._id || '';
                        return (
                          <tr key={cid} className="hover:bg-white/[0.02]">
                            <td className="py-3.5 px-5 font-semibold">
                              <button
                                type="button"
                                onClick={() => setSelectedClient(c)}
                                className="hover:text-[#F59E0B] text-left"
                              >
                                {c.name}
                              </button>
                            </td>
                            <td className="py-3.5 px-5 text-xs text-[#94A3B8]">
                              <p>{c.email}</p>
                              {c.phone && <p className="font-mono">{c.phone}</p>}
                            </td>
                            <td className="py-3.5 px-5 text-xs">{c.eventType || 'General'}</td>
                            <td className="py-3.5 px-5 text-xs text-[#94A3B8] max-w-xs truncate">
                              {c.notes || '—'}
                            </td>
                            <td className="py-3.5 px-5 text-right space-x-2">
                              <button
                                type="button"
                                onClick={() => openEditClientModal(c)}
                                className="text-xs text-[#F59E0B] hover:underline inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelectedClient(c)}
                                className="text-xs text-[#60A5FA] hover:underline"
                              >
                                History
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteClient(cid)}
                                className="text-[#94A3B8] hover:text-rose-400 p-1"
                                aria-label="Delete client"
                              >
                                <Trash2 className="w-4 h-4 inline" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Bookings & Interactive Event Calendar */}
          {tab === 'bookings' && (
            <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
              <div className="xl:col-span-3 glass-panel p-5">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-base font-bold">
                    {calendarMonth.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
                  </h2>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setCalendarMonth(
                          (d) => new Date(d.getFullYear(), d.getMonth() - 1, 1)
                        )
                      }
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCalendarMonth(
                          (d) => new Date(d.getFullYear(), d.getMonth() + 1, 1)
                        )
                      }
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold text-[#94A3B8] mb-2">
                  {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                    <div key={d}>{d}</div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1.5">
                  {calendarDays.map((cell, idx) => {
                    const events = cell.dateStr ? bookingsByDate[cell.dateStr] || [] : [];
                    const hasEvents = events.length > 0;
                    const hasConfirmed = events.some((ev) => ev.status === 'confirmed' || ev.status === 'completed');
                    const hasPending = events.some((ev) => ev.status === 'inquiry');
                    const hasCancelled = events.some((ev) => ev.status === 'cancelled');
                    const isSelected = Boolean(cell.dateStr && selectedCalendarDate === cell.dateStr);

                    if (!cell.day || !cell.dateStr) {
                      return <div key={idx} className="min-h-[76px] rounded-xl p-1.5" />;
                    }

                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setSelectedCalendarDate(cell.dateStr!);
                          setExpandedBookingId(null);
                        }}
                        className={cn(
                          'min-h-[76px] rounded-xl p-1.5 border text-left transition-all flex flex-col justify-between cursor-pointer',
                          hasEvents
                            ? 'bg-gradient-to-br from-[#F59E0B]/15 to-[#3B82F6]/10 border-[#F59E0B]/45 shadow-[0_0_16px_rgba(245,158,11,0.16)] hover:border-[#F59E0B]'
                            : 'bg-[#080B14]/70 border-white/10 hover:border-white/25 hover:bg-white/[0.03]',
                          isSelected && 'ring-2 ring-[#F59E0B] border-[#F59E0B]'
                        )}
                      >
                        <div className="flex items-center justify-between w-full">
                          <span
                            className={cn(
                              'text-[11px] font-mono',
                              hasEvents ? 'font-bold text-[#FBBF24]' : 'text-[#94A3B8]'
                            )}
                          >
                            {cell.day}
                          </span>
                          {hasEvents && (
                            <span className="inline-flex items-center gap-1">
                              {hasConfirmed && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" title="Confirmed" />}
                              {hasPending && <span className="w-1.5 h-1.5 rounded-full bg-[#60A5FA]" title="Pending / Inquiry" />}
                              {hasCancelled && <span className="w-1.5 h-1.5 rounded-full bg-rose-400" title="Cancelled" />}
                              {events.length > 1 && (
                                <span className="px-1 rounded bg-[#F59E0B]/25 text-[#FBBF24] text-[9px] font-bold">
                                  {events.length}
                                </span>
                              )}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 space-y-1 w-full">
                          {events.slice(0, 2).map((ev) => (
                            <div
                              key={ev.id || ev._id}
                              title={`${ev.title} (${ev.venue || ev.eventType})`}
                              className={cn(
                                'px-1.5 py-0.5 rounded text-[10px] truncate',
                                ev.status === 'cancelled'
                                  ? 'bg-rose-500/15 text-rose-300 line-through'
                                  : ev.status === 'inquiry'
                                    ? 'bg-[#3B82F6]/20 text-blue-200'
                                    : 'bg-[#F59E0B]/20 text-[#FBBF24]'
                              )}
                            >
                              {ev.title}
                            </div>
                          ))}
                          {events.length > 2 && (
                            <p className="text-[9px] text-[#94A3B8] px-1">+{events.length - 2} more</p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3 pt-3 border-t border-white/10 flex flex-wrap items-center gap-4 text-[11px] text-[#94A3B8]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400" /> Confirmed / Completed
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#60A5FA]" /> Pending / Inquiry
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-rose-400" /> Cancelled
                  </span>
                </div>
              </div>

              <div className="xl:col-span-2 glass-panel p-5 space-y-3">
                <h2 className="text-base font-bold">Upcoming Events</h2>
                {bookings.length === 0 ? (
                  <p className="text-xs text-[#94A3B8] py-8 text-center">No bookings scheduled yet.</p>
                ) : (
                  <div className="space-y-3 max-h-[460px] overflow-y-auto">
                    {bookings.map((b) => {
                      const bid = b.id || b._id || '';
                      return (
                        <div key={bid} className="rounded-xl bg-[#080B14]/75 border border-white/10 p-3.5 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-sm font-bold">{b.title}</p>
                              <p className="text-xs text-[#94A3B8]">
                                {formatDate(b.eventDate)} • {b.eventType}
                              </p>
                            </div>
                            <StatusBadge status={b.status} />
                          </div>
                          {b.venue && <p className="text-xs text-[#94A3B8]">Venue: {b.venue}</p>}
                          <div className="flex items-center justify-between pt-2 border-t border-white/5 text-xs">
                            <span className="font-mono text-[#F59E0B]">
                              {b.packageAmount ? formatINR(b.packageAmount) : 'Package TBD'}
                            </span>
                            <select
                              value={b.status}
                              onChange={(e) => void handleBookingStatus(bid, e.target.value as CrmBooking['status'])}
                              className="bg-[#111827] border border-white/15 rounded-lg px-2 py-1 text-[11px]"
                            >
                              <option value="inquiry">Inquiry</option>
                              <option value="confirmed">Confirmed</option>
                              <option value="completed">Completed</option>
                              <option value="cancelled">Cancelled</option>
                            </select>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Invoices */}
          {tab === 'invoices' && (
            <div className="glass-panel overflow-hidden">
              {invoices.length === 0 ? (
                <div className="p-12 text-center space-y-2">
                  <FileText className="w-9 h-9 text-[#94A3B8]/50 mx-auto" />
                  <p className="text-sm font-semibold">No invoices generated yet</p>
                  <button type="button" onClick={() => setInvoiceModalOpen(true)} className="btn-primary text-xs mt-2">
                    Generate First Invoice
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-[#080B14]/70 text-xs uppercase text-[#94A3B8]">
                      <tr>
                        <th className="py-3 px-5">Invoice #</th>
                        <th className="py-3 px-5">Client</th>
                        <th className="py-3 px-5">Event</th>
                        <th className="py-3 px-5">Total</th>
                        <th className="py-3 px-5">Advance</th>
                        <th className="py-3 px-5">Balance</th>
                        <th className="py-3 px-5">Status</th>
                        <th className="py-3 px-5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {invoices.map((inv) => {
                        const iid = inv.id || inv._id || '';
                        return (
                          <tr key={iid} className="hover:bg-white/[0.02]">
                            <td className="py-3.5 px-5 font-mono text-xs font-bold">{inv.invoiceNumber || iid.slice(-6)}</td>
                            <td className="py-3.5 px-5 text-xs">
                              <p className="font-semibold text-[#F8FAFC]">{inv.customerDetails?.name || 'Studio Client'}</p>
                              {inv.customerDetails?.email && (
                                <p className="text-[11px] text-[#94A3B8]">{inv.customerDetails.email}</p>
                              )}
                            </td>
                            <td className="py-3.5 px-5 text-xs text-[#94A3B8]">{inv.eventName || '—'}</td>
                            <td className="py-3.5 px-5 font-mono text-xs font-bold text-[#F8FAFC]">
                              {formatINR(inv.totalAmount)}
                            </td>
                            <td className="py-3.5 px-5 font-mono text-xs text-emerald-400">
                              {formatINR(inv.advanceAmount)}
                            </td>
                            <td className="py-3.5 px-5 font-mono text-xs font-bold text-[#F59E0B]">
                              {formatINR(inv.balanceAmount)}
                            </td>
                            <td className="py-3.5 px-5">
                              <StatusBadge status={inv.paymentStatus} />
                            </td>
                            <td className="py-3.5 px-5 text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setPreviewInvoice(inv)}
                                  className="btn-secondary py-1 px-2.5 text-xs"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  Preview
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void api.invoices.downloadPdf(iid, `${inv.invoiceNumber || 'Invoice'}.pdf`)}
                                  className="btn-secondary py-1 px-2.5 text-xs"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  PDF
                                </button>
                                {inv.paymentStatus !== 'paid' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleMarkPaid(inv)}
                                    className="btn-secondary py-1 px-2.5 text-xs"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                                    Mark Paid
                                  </button>
                                )}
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
          )}

          {/* Notes & Reminders */}
          {tab === 'notes' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="glass-panel p-6 space-y-3">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[#F59E0B]" /> Client Notes
                </h2>
                {clients.filter((c) => c.notes).length === 0 ? (
                  <p className="text-xs text-[#94A3B8]">No client notes recorded yet.</p>
                ) : (
                  clients
                    .filter((c) => c.notes)
                    .map((c) => (
                      <div key={c.id || c._id} className="p-3 rounded-xl bg-[#080B14]/75 border border-white/10 text-xs">
                        <p className="font-semibold text-[#F8FAFC]">{c.name}</p>
                        <p className="text-[#94A3B8] mt-1">{c.notes}</p>
                      </div>
                    ))
                )}
              </div>

              <div className="glass-panel p-6 space-y-3">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <CalendarDays className="w-4 h-4 text-[#3B82F6]" /> Event Shoot Reminders
                </h2>
                {bookings.filter((b) => b.status !== 'cancelled').length === 0 ? (
                  <p className="text-xs text-[#94A3B8]">No active booking reminders.</p>
                ) : (
                  bookings
                    .filter((b) => b.status !== 'cancelled')
                    .map((b) => (
                      <div key={b.id || b._id} className="p-3 rounded-xl bg-[#080B14]/75 border border-white/10 text-xs flex justify-between gap-3">
                        <div>
                          <p className="font-semibold text-[#F8FAFC]">{b.title}</p>
                          <p className="text-[#94A3B8] mt-0.5">{b.notes || b.venue || b.eventType}</p>
                        </div>
                        <span className="font-mono text-[#F59E0B] shrink-0">{formatDate(b.eventDate)}</span>
                      </div>
                    ))
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Client History Slide-over Drawer */}
      {selectedClient && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="fixed inset-0 bg-black/70" onClick={() => setSelectedClient(null)} />
          <div className="relative z-10 w-full max-w-md bg-[#111827] border-l border-white/15 p-6 overflow-y-auto space-y-6">
            <div className="flex items-start justify-between border-b border-white/10 pb-4">
              <div>
                <h3 className="text-lg font-bold">{selectedClient.name}</h3>
                <p className="text-xs text-[#94A3B8]">{selectedClient.email}</p>
                {selectedClient.phone && (
                  <p className="text-xs font-mono text-[#94A3B8]">{selectedClient.phone}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedClient(null)}
                className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {selectedClient.notes && (
              <div className="rounded-xl bg-[#080B14]/80 border border-white/10 p-3 text-xs text-[#94A3B8]">
                <p className="font-semibold text-[#F8FAFC] mb-1">Studio Notes</p>
                {selectedClient.notes}
              </div>
            )}

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#F59E0B] mb-2">Bookings</h4>
              {bookings.filter((b) => b.clientId === (selectedClient.id || selectedClient._id)).length === 0 ? (
                <p className="text-xs text-[#94A3B8]">No bookings linked to this client.</p>
              ) : (
                <div className="space-y-2">
                  {bookings
                    .filter((b) => b.clientId === (selectedClient.id || selectedClient._id))
                    .map((b) => (
                      <div key={b.id || b._id} className="p-3 rounded-xl bg-[#080B14] border border-white/10 text-xs">
                        <p className="font-semibold">{b.title}</p>
                        <p className="text-[#94A3B8]">
                          {formatDate(b.eventDate)} • <StatusBadge status={b.status} />
                        </p>
                      </div>
                    ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#60A5FA] mb-2">Invoices</h4>
              {invoices.filter((i) => i.clientId === (selectedClient.id || selectedClient._id)).length === 0 ? (
                <p className="text-xs text-[#94A3B8]">No invoices linked to this client.</p>
              ) : (
                <div className="space-y-2">
                  {invoices
                    .filter((i) => i.clientId === (selectedClient.id || selectedClient._id))
                    .map((i) => (
                      <div key={i.id || i._id} className="p-3 rounded-xl bg-[#080B14] border border-white/10 text-xs flex justify-between">
                        <span>{i.invoiceNumber}</span>
                        <span className="font-mono text-[#F59E0B]">{formatINR(i.totalAmount)}</span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Client Modal */}
      <Modal
        open={clientModalOpen}
        onClose={() => {
          setClientModalOpen(false);
          setEditingClientId(null);
        }}
        title={editingClientId ? 'Edit CRM Client' : 'Add CRM Client'}
        size="sm"
      >
        <form onSubmit={handleSaveClient} className="space-y-4">
          <input
            type="text"
            required
            placeholder="Full Name *"
            value={clientForm.name}
            onChange={(e) => setClientForm({ ...clientForm, name: e.target.value })}
            className="input-field"
          />
          <input
            type="email"
            required
            placeholder="Email Address *"
            value={clientForm.email}
            onChange={(e) => setClientForm({ ...clientForm, email: e.target.value })}
            className="input-field"
          />
          <input
            type="text"
            placeholder="Phone Number (+91 ...)"
            value={clientForm.phone}
            onChange={(e) => setClientForm({ ...clientForm, phone: e.target.value })}
            className="input-field"
          />
          <input
            type="text"
            placeholder="Address"
            value={clientForm.address}
            onChange={(e) => setClientForm({ ...clientForm, address: e.target.value })}
            className="input-field"
          />
          <select
            value={clientForm.eventType}
            onChange={(e) => setClientForm({ ...clientForm, eventType: e.target.value })}
            className="input-field"
          >
            {eventTypeOptions.map((evType) => (
              <option key={evType} value={evType}>
                {evType}
              </option>
            ))}
          </select>
          <textarea
            rows={3}
            placeholder="Notes / preferences"
            value={clientForm.notes}
            onChange={(e) => setClientForm({ ...clientForm, notes: e.target.value })}
            className="input-field resize-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setClientModalOpen(false);
                setEditingClientId(null);
              }}
              className="btn-secondary text-xs"
            >
              Cancel
            </button>
            <button type="submit" disabled={savingClient} className="btn-primary text-xs">
              {savingClient ? 'Saving…' : editingClientId ? 'Update Client' : 'Save Client'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add / Edit Booking Modal */}
      <Modal
        open={bookingModalOpen}
        onClose={() => {
          setBookingModalOpen(false);
          setEditingBookingId(null);
        }}
        title={editingBookingId ? 'Edit Event Booking' : 'Schedule Event Booking'}
        size="md"
      >
        <form onSubmit={handleCreateBooking} className="space-y-4">
          <input
            type="text"
            required
            placeholder="Event Title * (e.g., Meera & Aarav Sangeet)"
            value={bookingForm.title}
            onChange={(e) => setBookingForm({ ...bookingForm, title: e.target.value })}
            className="input-field"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <select
              value={bookingForm.clientId}
              onChange={(e) => setBookingForm({ ...bookingForm, clientId: e.target.value })}
              className="input-field"
            >
              <option value="">Select Client (Optional)</option>
              {clients.map((c) => (
                <option key={c.id || c._id} value={c.id || c._id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={bookingForm.eventType}
              onChange={(e) => setBookingForm({ ...bookingForm, eventType: e.target.value })}
              className="input-field"
            >
              {eventTypeOptions.map((evType) => (
                <option key={evType} value={evType}>
                  {evType}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <input
              type="date"
              required
              value={bookingForm.eventDate}
              onChange={(e) => setBookingForm({ ...bookingForm, eventDate: e.target.value })}
              className="input-field"
            />
            <select
              value={bookingForm.status}
              onChange={(e) => setBookingForm({ ...bookingForm, status: e.target.value as CrmBooking['status'] })}
              className="input-field"
            >
              <option value="inquiry">Pending / Inquiry</option>
              <option value="confirmed">Confirmed</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <input
              type="text"
              placeholder="Venue / Location"
              value={bookingForm.venue}
              onChange={(e) => setBookingForm({ ...bookingForm, venue: e.target.value })}
              className="input-field"
            />
            <input
              type="number"
              placeholder="Package Amount (INR)"
              value={bookingForm.packageAmount}
              onChange={(e) => setBookingForm({ ...bookingForm, packageAmount: e.target.value })}
              className="input-field"
            />
          </div>
          <textarea
            rows={2}
            placeholder="Wedding / shoot schedule details"
            value={bookingForm.notes}
            onChange={(e) => setBookingForm({ ...bookingForm, notes: e.target.value })}
            className="input-field resize-none"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setBookingModalOpen(false);
                setEditingBookingId(null);
              }}
              className="btn-secondary text-xs"
            >
              Cancel
            </button>
            <button type="submit" disabled={savingBooking} className="btn-primary text-xs">
              {savingBooking ? 'Saving…' : editingBookingId ? 'Update Booking' : 'Create Booking'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Calendar Date Booking Details Modal */}
      <Modal
        open={Boolean(selectedCalendarDate)}
        onClose={() => {
          setSelectedCalendarDate(null);
          setExpandedBookingId(null);
        }}
        title={selectedCalendarDate ? `Bookings for ${formatDate(selectedCalendarDate)}` : 'Bookings'}
        size="lg"
      >
        {selectedCalendarDate && (() => {
          const dayBookings = bookingsByDate[selectedCalendarDate] || [];
          if (dayBookings.length === 0) {
            return (
              <div className="py-10 text-center space-y-3">
                <CalendarDays className="w-9 h-9 text-[#94A3B8]/50 mx-auto" />
                <p className="text-sm font-semibold text-[#F8FAFC]">No bookings scheduled for this date.</p>
                <p className="text-xs text-[#94A3B8]">
                  Click &ldquo;New Booking&rdquo; if you want to schedule an event on {formatDate(selectedCalendarDate)}.
                </p>
                <div className="pt-2 flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingBookingId(null);
                      setBookingForm((prev) => ({ ...prev, eventDate: selectedCalendarDate }));
                      setSelectedCalendarDate(null);
                      setBookingModalOpen(true);
                    }}
                    className="btn-primary text-xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Booking
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedCalendarDate(null)}
                    className="btn-secondary text-xs"
                  >
                    Close
                  </button>
                </div>
              </div>
            );
          }

          return (
            <div className="space-y-4">
              {dayBookings.map((b) => {
                const bid = b.id || b._id || '';
                const matchedClient = b.clientId
                  ? clients.find((c) => (c.id || c._id) === b.clientId)
                  : undefined;
                const clientName = b.clientName || matchedClient?.name || 'Walk-in / Unassigned';
                const clientEmail = b.clientEmail || matchedClient?.email;
                const clientPhone = b.clientPhone || matchedClient?.phone;
                const linkedInvoices = invoices.filter(
                  (inv) =>
                    (b.clientId && inv.clientId === b.clientId) ||
                    (clientEmail && inv.customerDetails?.email?.toLowerCase() === clientEmail.toLowerCase())
                );
                const totalAmount = b.packageAmount || 0;
                const advancePaid = linkedInvoices.reduce((sum, inv) => sum + (inv.advanceAmount || 0), 0);
                const pendingBalance = Math.max(0, totalAmount - advancePaid);
                const isExpanded = expandedBookingId === bid;
                const parsedDate = new Date(b.eventDate);
                const timeStr =
                  !Number.isNaN(parsedDate.getTime()) &&
                  (parsedDate.getHours() !== 0 || parsedDate.getMinutes() !== 0)
                    ? parsedDate.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
                    : 'Scheduled Date';

                return (
                  <div
                    key={bid}
                    className="rounded-xl bg-[#080B14]/80 border border-white/15 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-[#F8FAFC]">{b.title}</p>
                        <p className="text-xs text-[#F59E0B] font-medium">
                          {b.eventType} • {formatDate(b.eventDate)} ({timeStr})
                        </p>
                      </div>
                      <StatusBadge status={b.status} />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="space-y-1">
                        <p className="text-[#94A3B8]">
                          Client: <span className="text-[#F8FAFC] font-semibold">{clientName}</span>
                        </p>
                        {clientEmail && (
                          <p className="text-[#94A3B8]">
                            Email: <span className="text-[#F8FAFC]">{clientEmail}</span>
                          </p>
                        )}
                        {clientPhone && (
                          <p className="text-[#94A3B8]">
                            Phone: <span className="text-[#F8FAFC] font-mono">{clientPhone}</span>
                          </p>
                        )}
                        <p className="text-[#94A3B8]">
                          Venue: <span className="text-[#F8FAFC]">{b.venue || '—'}</span>
                        </p>
                      </div>

                      <div className="space-y-1">
                        <p className="text-[#94A3B8]">
                          Package / Service: <span className="text-[#F8FAFC]">{b.title}</span>
                        </p>
                        <p className="text-[#94A3B8]">
                          Total Booking Amount:{' '}
                          <span className="font-mono font-semibold text-[#F8FAFC]">
                            {totalAmount > 0 ? formatINR(totalAmount) : 'TBD'}
                          </span>
                        </p>
                        <p className="text-[#94A3B8]">
                          Advance Paid:{' '}
                          <span className="font-mono font-semibold text-emerald-400">
                            {formatINR(advancePaid)}
                          </span>
                        </p>
                        <p className="text-[#94A3B8]">
                          Pending Balance:{' '}
                          <span className="font-mono font-bold text-[#F59E0B]">
                            {totalAmount > 0 ? formatINR(pendingBalance) : '—'}
                          </span>
                        </p>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="rounded-lg bg-white/[0.03] border border-white/10 p-3 text-xs text-[#94A3B8] space-y-1">
                        <p className="font-semibold text-[#F8FAFC]">Booking Notes &amp; Details</p>
                        <p>{b.notes || 'No additional notes recorded for this booking.'}</p>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/10">
                      <button
                        type="button"
                        onClick={() => setExpandedBookingId(isExpanded ? null : bid)}
                        className="btn-secondary py-1.5 px-3 text-xs"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {isExpanded ? 'Hide Details' : 'View Booking'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCalendarDate(null);
                          openEditBookingModal(b);
                        }}
                        className="btn-primary py-1.5 px-3 text-xs"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit Booking
                      </button>
                    </div>
                  </div>
                );
              })}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCalendarDate(null);
                    setExpandedBookingId(null);
                  }}
                  className="btn-secondary text-xs"
                >
                  Close
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Create Invoice Modal */}
      <Modal open={invoiceModalOpen} onClose={() => setInvoiceModalOpen(false)} title="Invoice Generator" size="xl">
        <form onSubmit={handleCreateInvoice} className="space-y-4">
          <div className="rounded-xl bg-[#080B14]/70 border border-white/10 p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#60A5FA]">Client Details</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Select CRM Client</label>
                <select
                  value={invoiceForm.clientId}
                  onChange={(e) => handleSelectInvoiceClient(e.target.value)}
                  className="input-field text-xs"
                >
                  <option value="">Select Client…</option>
                  {clients.map((c) => (
                    <option key={c.id || c._id} value={c.id || c._id}>
                      {c.name} ({c.email})
                    </option>
                  ))}
                </select>
              </div>
              {invoiceForm.clientId && bookings.some((b) => b.clientId === invoiceForm.clientId) && (
                <div>
                  <label className="block text-xs text-[#94A3B8] mb-1">Client Booking / Event</label>
                  <select
                    value={invoiceForm.bookingId}
                    onChange={(e) => handleSelectInvoiceBooking(e.target.value)}
                    className="input-field text-xs"
                  >
                    <option value="">Select Booking…</option>
                    {bookings
                      .filter((b) => b.clientId === invoiceForm.clientId)
                      .map((b) => (
                        <option key={b.id || b._id} value={b.id || b._id}>
                          {b.title} • {b.eventType} ({formatDate(b.eventDate)})
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                required
                placeholder="Client Name *"
                value={invoiceForm.customerName}
                onChange={(e) => setInvoiceForm({ ...invoiceForm, customerName: e.target.value })}
                className="input-field text-xs"
              />
              <input
                type="email"
                placeholder="Email Address"
                value={invoiceForm.customerEmail}
                onChange={(e) => setInvoiceForm({ ...invoiceForm, customerEmail: e.target.value })}
                className="input-field text-xs"
              />
              <input
                type="text"
                placeholder="Phone Number"
                value={invoiceForm.customerPhone}
                onChange={(e) => setInvoiceForm({ ...invoiceForm, customerPhone: e.target.value })}
                className="input-field text-xs"
              />
              <input
                type="text"
                placeholder="Full Address"
                value={invoiceForm.customerAddress}
                onChange={(e) => setInvoiceForm({ ...invoiceForm, customerAddress: e.target.value })}
                className="input-field text-xs"
              />
            </div>
          </div>

          <div className="rounded-xl bg-[#080B14]/70 border border-white/10 p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#F59E0B]">Event &amp; Package Details</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Event Type</label>
                <select
                  value={invoiceForm.eventType}
                  onChange={(e) => setInvoiceForm({ ...invoiceForm, eventType: e.target.value })}
                  className="input-field text-xs"
                >
                  {eventTypeOptions.map((evType) => (
                    <option key={evType} value={evType}>
                      {evType}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Invoice Date *</label>
                <input
                  type="date"
                  required
                  value={invoiceForm.invoiceDate}
                  onChange={(e) => setInvoiceForm({ ...invoiceForm, invoiceDate: e.target.value })}
                  className="input-field text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Event Date</label>
                <input
                  type="date"
                  value={invoiceForm.eventDate}
                  onChange={(e) => setInvoiceForm({ ...invoiceForm, eventDate: e.target.value })}
                  className="input-field text-xs"
                />
              </div>
            </div>
            <textarea
              rows={2}
              placeholder="Photography Package / Service Description"
              value={invoiceForm.serviceDescription}
              onChange={(e) => setInvoiceForm({ ...invoiceForm, serviceDescription: e.target.value })}
              className="input-field text-xs resize-none"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase text-[#94A3B8]">Line Items</span>
              <button
                type="button"
                onClick={() =>
                  setLineItems((prev) => [...prev, { description: '', quantity: 1, unitPrice: 0 }])
                }
                className="inline-flex items-center gap-1 text-xs text-[#F59E0B] hover:underline"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Line
              </button>
            </div>

            {lineItems.map((item, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Service description"
                  value={item.description}
                  onChange={(e) =>
                    setLineItems((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, description: e.target.value } : row))
                    )
                  }
                  className="input-field col-span-6 text-xs"
                />
                <input
                  type="number"
                  min={1}
                  required
                  value={item.quantity}
                  onChange={(e) =>
                    setLineItems((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, quantity: Number(e.target.value) } : row))
                    )
                  }
                  className="input-field col-span-2 text-xs"
                />
                <input
                  type="number"
                  min={0}
                  required
                  value={item.unitPrice}
                  onChange={(e) =>
                    setLineItems((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, unitPrice: Number(e.target.value) } : row))
                    )
                  }
                  className="input-field col-span-3 text-xs"
                />
                <button
                  type="button"
                  onClick={() => setLineItems((prev) => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 text-[#94A3B8] hover:text-rose-400 flex items-center justify-center"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <div className="rounded-xl bg-[#080B14]/80 border border-white/10 p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-400">Payment Details</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">GST %</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={invoiceForm.taxPercent}
                  onChange={(e) => setInvoiceForm({ ...invoiceForm, taxPercent: Number(e.target.value) })}
                  className="input-field text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Advance Amount Paid (INR)</label>
                <input
                  type="number"
                  min={0}
                  value={invoiceForm.advanceAmount}
                  onChange={(e) => setInvoiceForm({ ...invoiceForm, advanceAmount: Number(e.target.value) })}
                  className="input-field text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Payment Date</label>
                <input
                  type="date"
                  value={invoiceForm.paymentDate}
                  onChange={(e) => setInvoiceForm({ ...invoiceForm, paymentDate: e.target.value })}
                  className="input-field text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">Payment Method</label>
                <select
                  value={invoiceForm.paymentMethod}
                  onChange={(e) => setInvoiceForm({ ...invoiceForm, paymentMethod: e.target.value })}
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

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2 border-t border-white/10 text-xs">
              <div>
                <span className="text-[#94A3B8] block">Subtotal</span>
                <span className="font-mono font-semibold text-[#F8FAFC]">{formatINR(invoiceSubtotal)}</span>
              </div>
              <div>
                <span className="text-[#94A3B8] block">GST ({invoiceForm.taxPercent}%)</span>
                <span className="font-mono font-semibold text-[#F8FAFC]">{formatINR(invoiceGstAmount)}</span>
              </div>
              <div>
                <span className="text-[#94A3B8] block">Grand Total</span>
                <span className="font-mono font-bold text-[#F8FAFC]">{formatINR(invoiceTotal)}</span>
              </div>
              <div>
                <span className="text-[#94A3B8] block">Advance Paid</span>
                <span className="font-mono font-semibold text-emerald-400">{formatINR(invoiceAdvance)}</span>
              </div>
              <div>
                <span className="text-[#94A3B8] block">Remaining Balance</span>
                <span className="font-mono font-bold text-[#F59E0B]">{formatINR(invoiceBalance)}</span>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setInvoiceModalOpen(false)} className="btn-secondary text-xs">
              Cancel
            </button>
            <button type="submit" disabled={savingInvoice || invoiceAdvance > invoiceTotal} className="btn-primary text-xs">
              {savingInvoice ? 'Generating…' : 'Generate Invoice'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(previewInvoice)}
        onClose={() => setPreviewInvoice(null)}
        title={previewInvoice ? `Invoice Preview — ${previewInvoice.invoiceNumber}` : 'Invoice Preview'}
        size="xl"
      >
        {previewInvoice && (
          <div className="space-y-4">
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  void api.invoices.downloadPdf(
                    previewInvoice.id || previewInvoice._id || '',
                    `${previewInvoice.invoiceNumber || 'Invoice'}.pdf`
                  )
                }
                className="btn-primary py-1.5 px-3 text-xs"
              >
                <Download className="w-3.5 h-3.5" />
                Download PDF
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
                      `${previewInvoice.invoiceNumber || 'Invoice'}.pdf`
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
    </div>
  );
};
