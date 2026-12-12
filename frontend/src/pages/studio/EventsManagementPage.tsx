import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  Edit3,
  Plus,
  Power,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api } from '@/lib/api';
import { getStudioCache, setStudioCache, STUDIO_CACHE_KEYS } from '@/lib/studioCache';
import { useToast } from '@/context/ToastContext';
import { cn, formatINR } from '@/lib/constants';
import { StudioEvent, StudioEventStatus } from '@/types';
import { Modal } from '@/components/ui/Modal';
import { StatusBadge } from '@/components/ui/StatusBadge';

export const EventsManagementPage: React.FC = () => {
  const { toast } = useToast();

  const [events, setEvents] = useState<StudioEvent[]>(
    () => getStudioCache<StudioEvent[]>(STUDIO_CACHE_KEYS.allEvents) ?? []
  );
  const [loading, setLoading] = useState(
    () => getStudioCache<StudioEvent[]>(STUDIO_CACHE_KEYS.allEvents) === undefined
  );
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | StudioEventStatus>('all');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<StudioEvent | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    eventName: '',
    description: '',
    price: '',
    status: 'active' as StudioEventStatus,
  });

  const [deleteTarget, setDeleteTarget] = useState<StudioEvent | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadEvents = useCallback(async () => {
    const isDefaultFilter = !search.trim() && statusFilter === 'all';
    const hasCached = isDefaultFilter && getStudioCache<StudioEvent[]>(STUDIO_CACHE_KEYS.allEvents) !== undefined;
    if (!hasCached) setLoading(true);
    setError('');
    try {
      const list = await api.events.list({
        search: search.trim() || undefined,
        status: statusFilter,
      });
      if (isDefaultFilter) {
        setStudioCache(STUDIO_CACHE_KEYS.allEvents, list);
        setStudioCache(
          STUDIO_CACHE_KEYS.activeEvents,
          list.filter((e) => e.status === 'active')
        );
      }
      setEvents(list);
    } catch (err) {
      if (!hasCached) {
        setError(err instanceof Error ? err.message : 'Unable to load studio events');
      }
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  const counts = useMemo(() => {
    const active = events.filter((e) => e.status === 'active').length;
    const inactive = events.filter((e) => e.status === 'inactive').length;
    return { total: events.length, active, inactive };
  }, [events]);

  const openCreate = () => {
    setEditing(null);
    setForm({ eventName: '', description: '', price: '', status: 'active' });
    setFormOpen(true);
  };

  const openEdit = (ev: StudioEvent) => {
    setEditing(ev);
    setForm({
      eventName: ev.eventName,
      description: ev.description || '',
      price: ev.price !== undefined && ev.price !== null ? String(ev.price) : '',
      status: ev.status,
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.eventName.trim()) return;
    setSaving(true);
    try {
      const parsedPrice = form.price.trim() !== '' ? Number(form.price) : null;
      if (parsedPrice !== null && (Number.isNaN(parsedPrice) || parsedPrice < 0)) {
        toast('Invalid price', { description: 'Event price must be 0 or higher.', variant: 'error' });
        setSaving(false);
        return;
      }

      const payload = {
        eventName: form.eventName.trim(),
        description: form.description.trim(),
        price: parsedPrice,
        status: form.status,
      };

      if (editing) {
        await api.events.update(editing.id || editing._id || '', payload);
        toast('Event updated', { description: `${payload.eventName} saved.`, variant: 'success' });
      } else {
        await api.events.create(payload);
        toast('Event added', { description: `${payload.eventName} is now available for invoicing.`, variant: 'success' });
      }
      setFormOpen(false);
      await loadEvents();
    } catch (err) {
      toast('Could not save event', {
        description: err instanceof Error ? err.message : 'Please check your input.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (ev: StudioEvent) => {
    const id = ev.id || ev._id || '';
    const nextStatus: StudioEventStatus = ev.status === 'active' ? 'inactive' : 'active';
    try {
      await api.events.update(id, { status: nextStatus });
      setEvents((prev) => prev.map((item) => ((item.id || item._id) === id ? { ...item, status: nextStatus } : item)));
      toast(`Event ${nextStatus === 'active' ? 'activated' : 'deactivated'}`, {
        description: ev.eventName,
        variant: 'success',
      });
    } catch (err) {
      toast('Status update failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const id = deleteTarget.id || deleteTarget._id || '';
    setDeleting(true);
    try {
      await api.events.delete(id);
      toast('Event deleted', { description: deleteTarget.eventName, variant: 'success' });
      setDeleteTarget(null);
      await loadEvents();
    } catch (err) {
      toast('Could not delete event', {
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
          <h1 className="text-2xl sm:text-3xl font-extrabold">Events Catalog</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Manage default &amp; custom photography event types used dynamically in studio invoicing.
          </p>
        </div>

        <button type="button" onClick={openCreate} className="btn-primary py-2.5 px-5 text-xs self-start">
          <Plus className="w-4 h-4" />
          Add Event
        </button>
      </div>

      {/* Stats & Filters */}
      <div className="glass-panel p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          {(['all', 'active', 'inactive'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={cn(
                'px-3.5 py-1.5 rounded-xl text-xs font-semibold capitalize transition-all',
                statusFilter === tab
                  ? 'bg-[#F59E0B] text-[#080B14]'
                  : 'bg-white/5 text-[#94A3B8] hover:text-[#F8FAFC]'
              )}
            >
              {tab === 'all' ? `All (${counts.total})` : tab === 'active' ? `Active (${counts.active})` : `Inactive (${counts.inactive})`}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search events…"
            className="input-field pl-9 py-2 text-xs"
          />
        </div>
      </div>

      {error && (
        <div className="glass-panel p-4 border-rose-500/35 bg-rose-500/10 flex items-center gap-3 text-xs text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="glass-panel p-12 text-center text-sm text-[#94A3B8]">Loading studio events…</div>
      ) : events.length === 0 ? (
        <div className="glass-panel p-12 text-center space-y-3">
          <CalendarRange className="w-10 h-10 text-[#F59E0B]/70 mx-auto" />
          <h2 className="text-lg font-bold">No matching events</h2>
          <p className="text-xs text-[#94A3B8] max-w-md mx-auto">
            Add a custom photography event or adjust your status filter and search query.
          </p>
          <button type="button" onClick={openCreate} className="btn-primary text-xs">
            <Plus className="w-3.5 h-3.5" /> Add Event
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {events.map((ev) => {
            const eid = ev.id || ev._id || '';
            const isActive = ev.status === 'active';
            return (
              <div
                key={eid}
                className={cn(
                  'glass-panel p-5 flex flex-col justify-between gap-4 transition-all',
                  !isActive && 'opacity-75'
                )}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-bold text-[#F8FAFC] truncate">{ev.eventName}</h3>
                        {ev.isDefault ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[#3B82F6]/15 text-[#60A5FA] border border-[#3B82F6]/30">
                            Default
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[#F59E0B]/15 text-[#FBBF24] border border-[#F59E0B]/30">
                            <Sparkles className="w-2.5 h-2.5" /> Custom
                          </span>
                        )}
                      </div>
                    </div>
                    <StatusBadge status={ev.status} />
                  </div>

                  <p className="mt-2.5 text-xs text-[#94A3B8] min-h-[32px] line-clamp-2">
                    {ev.description || 'No description provided.'}
                  </p>

                  <div className="mt-4 rounded-xl bg-[#080B14]/75 border border-white/10 px-3.5 py-2.5 flex items-center justify-between">
                    <span className="text-[11px] text-[#94A3B8]">Base Package Price</span>
                    <span className="text-sm font-bold font-mono text-[#F59E0B]">
                      {ev.price !== null && ev.price !== undefined ? formatINR(ev.price) : 'Custom Quote'}
                    </span>
                  </div>
                </div>

                <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggleStatus(ev)}
                    className={cn(
                      'btn-secondary py-1.5 px-3 text-xs',
                      isActive
                        ? 'text-amber-200 hover:border-[#F59E0B]/40'
                        : 'text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/10'
                    )}
                  >
                    {isActive ? (
                      <>
                        <Power className="w-3.5 h-3.5" /> Deactivate
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" /> Activate
                      </>
                    )}
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEdit(ev)}
                      className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/10"
                      title="Edit event"
                      aria-label={`Edit ${ev.eventName}`}
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(ev)}
                      className="p-2 rounded-lg text-[#94A3B8] hover:text-rose-400 hover:bg-white/10"
                      title="Delete event"
                      aria-label={`Delete ${ev.eventName}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Event Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? 'Edit Event' : 'Add Studio Event'}
        subtitle="Active events appear automatically in the Invoice Generator Event Type dropdown."
        size="sm"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Event Name *</label>
            <input
              type="text"
              required
              autoFocus
              maxLength={120}
              value={form.eventName}
              onChange={(e) => setForm({ ...form, eventName: e.target.value })}
              placeholder="e.g., Sangeet Night / Corporate Gala"
              className="input-field"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Event Description (Optional)</label>
            <textarea
              rows={3}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Coverage details, deliverables, or album inclusions…"
              className="input-field resize-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Event Price (INR, Optional)</label>
              <input
                type="number"
                min={0}
                step="1"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
                placeholder="e.g., 25000"
                className="input-field"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as StudioEventStatus })}
                className="input-field"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setFormOpen(false)} className="btn-secondary text-xs">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary text-xs">
              {saving ? 'Saving…' : 'Save Event'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Event"
        size="sm"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-sm text-[#94A3B8]">
              Are you sure you want to delete{' '}
              <span className="font-bold text-[#F8FAFC]">{deleteTarget.eventName}</span>? Existing
              invoices keep their saved event name, and this event will no longer appear in future dropdowns.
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
                {deleting ? 'Deleting…' : 'Delete Event'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
