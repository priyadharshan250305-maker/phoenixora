import type { SupabaseClient } from '@supabase/supabase-js';
import mongoose from 'mongoose';
import { Booking, Client, IBooking, IClient, IInvoice, Invoice, Studio } from '../models';
import { getSupabaseServerClient, isSupabaseServerConfigured } from './supabaseServer';
import { resolveSupabaseStudioIdForOwner } from './supabaseBillingSync';

async function getSupabaseStudioId(mongoStudioId: string): Promise<string | null> {
  if (!isSupabaseServerConfigured()) return null;
  const studio = await Studio.findById(mongoStudioId);
  if (!studio) return null;
  return resolveSupabaseStudioIdForOwner(studio);
}

export async function syncCrmClientToSupabase(mongoStudioId: string, client: IClient): Promise<void> {
  try {
    const sbStudioId = await getSupabaseStudioId(mongoStudioId);
    if (!sbStudioId) return;

    const supabase = getSupabaseServerClient() as unknown as SupabaseClient;
    const { data: existing } = await supabase
      .from('clients')
      .select('id')
      .eq('studio_id', sbStudioId)
      .eq('email', client.email)
      .maybeSingle();

    const basePayload = {
      studio_id: sbStudioId,
      name: client.name,
      email: client.email,
      phone: client.phone || null,
      company: client.company || null,
      address: client.address || null,
      tags: client.tags || [],
      notes: client.notes || '',
      total_spend: client.totalSpend || 0,
      last_interaction_at: (client.lastInteractionAt || new Date()).toISOString(),
    };

    const fullPayload = { ...basePayload, event_type: client.eventType || null };

    if (existing?.id) {
      const { error } = await supabase.from('clients').update(fullPayload).eq('id', existing.id);
      if (error?.message?.includes('event_type')) {
        await supabase.from('clients').update(basePayload).eq('id', existing.id);
      }
    } else {
      const { error } = await supabase.from('clients').insert(fullPayload);
      if (error?.message?.includes('event_type')) {
        await supabase.from('clients').insert(basePayload);
      }
    }
  } catch (err) {
    console.warn('[SupabaseCrmSync] Warning:', err instanceof Error ? err.message : err);
  }
}

export async function hydrateCrmClientsFromSupabase(mongoStudioId: string): Promise<void> {
  try {
    const count = await Client.countDocuments({ studioId: mongoStudioId });
    if (count > 0) return;
    const sbStudioId = await getSupabaseStudioId(mongoStudioId);
    if (!sbStudioId) return;

    const supabase = getSupabaseServerClient() as unknown as SupabaseClient;
    const { data } = await supabase
      .from('clients')
      .select('*')
      .eq('studio_id', sbStudioId)
      .order('created_at', { ascending: false });

    if (!data || data.length === 0) return;

    for (const row of data as Array<Record<string, unknown>>) {
      await Client.findOneAndUpdate(
        { studioId: new mongoose.Types.ObjectId(mongoStudioId), email: String(row.email || '').toLowerCase() },
        {
          $setOnInsert: {
            studioId: new mongoose.Types.ObjectId(mongoStudioId),
            name: String(row.name || ''),
            email: String(row.email || '').toLowerCase(),
            phone: row.phone ? String(row.phone) : undefined,
            company: row.company ? String(row.company) : undefined,
            address: row.address ? String(row.address) : undefined,
            eventType: row.event_type ? String(row.event_type) : undefined,
            tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
            notes: String(row.notes || ''),
            totalSpend: Number(row.total_spend || 0),
          },
        },
        { upsert: true }
      );
    }
  } catch (err) {
    console.warn('[SupabaseCrmHydrate] Warning:', err instanceof Error ? err.message : err);
  }
}

export async function syncInvoiceToSupabase(mongoStudioId: string, invoice: IInvoice): Promise<void> {
  try {
    const sbStudioId = await getSupabaseStudioId(mongoStudioId);
    if (!sbStudioId) return;

    const supabase = getSupabaseServerClient() as unknown as SupabaseClient;
    let sbClientId: string | null = null;
    if (invoice.customerDetails?.email) {
      const { data: sbClient } = await supabase
        .from('clients')
        .select('id')
        .eq('studio_id', sbStudioId)
        .eq('email', invoice.customerDetails.email.toLowerCase())
        .maybeSingle();
      sbClientId = sbClient?.id ? String(sbClient.id) : null;
    }

    const basePayload = {
      studio_id: sbStudioId,
      client_id: sbClientId,
      invoice_number: invoice.invoiceNumber,
      studio_details: invoice.studioDetails || {},
      customer_details: invoice.customerDetails || {},
      event_name: invoice.eventName || null,
      invoice_date: (invoice.invoiceDate || new Date()).toISOString(),
      event_date: invoice.eventDate ? invoice.eventDate.toISOString() : null,
      service_description: invoice.serviceDescription || '',
      items: invoice.items || [],
      subtotal: invoice.subtotal || 0,
      tax: invoice.tax || 0,
      total: invoice.totalAmount ?? invoice.total ?? 0,
      total_amount: invoice.totalAmount ?? invoice.total ?? 0,
      advance_amount: invoice.advanceAmount || 0,
      balance_amount: invoice.balanceAmount || 0,
      currency: invoice.currency || 'INR',
      status: invoice.status || 'sent',
      payment_status: invoice.paymentStatus || 'unpaid',
      payment_terms: invoice.paymentTerms || '',
      due_date: invoice.dueDate ? invoice.dueDate.toISOString() : null,
      paid_at: invoice.paidAt ? invoice.paidAt.toISOString() : null,
      notes: invoice.notes || '',
    };

    const fullPayload = {
      ...basePayload,
      gst_percent: invoice.gstPercent ?? 0,
      payment_method: invoice.paymentMethod || null,
    };

    const { error } = await supabase
      .from('invoices')
      .upsert(fullPayload, { onConflict: 'studio_id,invoice_number' });
    if (error?.message && (error.message.includes('gst_percent') || error.message.includes('payment_method'))) {
      await supabase.from('invoices').upsert(basePayload, { onConflict: 'studio_id,invoice_number' });
    }
  } catch (err) {
    console.warn('[SupabaseInvoiceSync] Warning:', err instanceof Error ? err.message : err);
  }
}

export async function hydrateInvoicesFromSupabase(mongoStudioId: string): Promise<void> {
  try {
    const count = await Invoice.countDocuments({ studioId: mongoStudioId });
    if (count > 0) return;
    const sbStudioId = await getSupabaseStudioId(mongoStudioId);
    if (!sbStudioId) return;

    const supabase = getSupabaseServerClient() as unknown as SupabaseClient;
    const { data } = await supabase
      .from('invoices')
      .select('*')
      .eq('studio_id', sbStudioId)
      .order('invoice_date', { ascending: false });

    if (!data || data.length === 0) return;

    let maxSeq = 0;
    for (const row of data as Array<Record<string, unknown>>) {
      const invNum = String(row.invoice_number || '');
      const m = invNum.match(/(\d+)$/);
      if (m) maxSeq = Math.max(maxSeq, Number(m[1]));

      await Invoice.findOneAndUpdate(
        { studioId: new mongoose.Types.ObjectId(mongoStudioId), invoiceNumber: invNum },
        {
          $setOnInsert: {
            studioId: new mongoose.Types.ObjectId(mongoStudioId),
            invoiceNumber: invNum,
            studioDetails: row.studio_details || undefined,
            customerDetails: row.customer_details || undefined,
            eventName: row.event_name ? String(row.event_name) : undefined,
            invoiceDate: row.invoice_date ? new Date(String(row.invoice_date)) : new Date(),
            eventDate: row.event_date ? new Date(String(row.event_date)) : undefined,
            serviceDescription: String(row.service_description || ''),
            items: Array.isArray(row.items) ? row.items : [],
            subtotal: Number(row.subtotal || 0),
            gstPercent: Number(row.gst_percent || 0),
            tax: Number(row.tax || 0),
            total: Number(row.total_amount ?? row.total ?? 0),
            totalAmount: Number(row.total_amount ?? row.total ?? 0),
            advanceAmount: Number(row.advance_amount || 0),
            balanceAmount: Number(row.balance_amount || 0),
            currency: String(row.currency || 'INR'),
            status: String(row.status || 'sent'),
            paymentStatus: String(row.payment_status || 'unpaid'),
            paymentMethod: row.payment_method ? String(row.payment_method) : undefined,
            paymentTerms: String(row.payment_terms || ''),
            paidAt: row.paid_at ? new Date(String(row.paid_at)) : undefined,
            notes: String(row.notes || ''),
          },
        },
        { upsert: true }
      );
    }

    if (maxSeq > 0) {
      await Studio.updateOne(
        { _id: mongoStudioId, invoiceSeq: { $lt: maxSeq } },
        { $set: { invoiceSeq: maxSeq } }
      );
    }
  } catch (err) {
    console.warn('[SupabaseInvoiceHydrate] Warning:', err instanceof Error ? err.message : err);
  }
}

export async function syncCrmBookingToSupabase(mongoStudioId: string, booking: IBooking): Promise<void> {
  try {
    const sbStudioId = await getSupabaseStudioId(mongoStudioId);
    if (!sbStudioId) return;

    const supabase = getSupabaseServerClient() as unknown as SupabaseClient;

    let sbClientId: string | null = null;
    if (booking.clientId) {
      const mongoClient = await Client.findById(booking.clientId).select('email').lean();
      if (mongoClient?.email) {
        const { data: sbClient } = await supabase
          .from('clients')
          .select('id')
          .eq('studio_id', sbStudioId)
          .eq('email', mongoClient.email)
          .maybeSingle();
        sbClientId = sbClient?.id || null;
      }
    }

    const { data: existing } = await supabase
      .from('bookings')
      .select('id')
      .eq('studio_id', sbStudioId)
      .eq('title', booking.title)
      .eq('event_date', booking.eventDate.toISOString())
      .maybeSingle();

    const payload = {
      studio_id: sbStudioId,
      client_id: sbClientId,
      title: booking.title,
      event_type: booking.eventType || 'Shoot',
      event_date: booking.eventDate.toISOString(),
      end_date: booking.endDate ? booking.endDate.toISOString() : null,
      location: booking.location || '',
      status: booking.status || 'confirmed',
      amount: Number(booking.amount || 0),
      notes: booking.notes || '',
    };

    if (existing?.id) {
      await supabase.from('bookings').update(payload).eq('id', existing.id);
    } else {
      await supabase.from('bookings').insert(payload);
    }
  } catch (err) {
    console.warn('[SupabaseBookingSync] Warning:', err instanceof Error ? err.message : err);
  }
}

export async function hydrateCrmBookingsFromSupabase(mongoStudioId: string): Promise<void> {
  try {
    const count = await Booking.countDocuments({ studioId: mongoStudioId });
    if (count > 0) return;

    const sbStudioId = await getSupabaseStudioId(mongoStudioId);
    if (!sbStudioId) return;

    const supabase = getSupabaseServerClient() as unknown as SupabaseClient;
    const { data } = await supabase
      .from('bookings')
      .select('*')
      .eq('studio_id', sbStudioId)
      .order('event_date', { ascending: true });

    if (!data || data.length === 0) return;

    const clientIds = Array.from(
      new Set(
        (data as Array<Record<string, unknown>>)
          .map((r) => (r.client_id ? String(r.client_id) : null))
          .filter((x): x is string => Boolean(x))
      )
    );
    const sbClientEmailMap = new Map<string, string>();
    if (clientIds.length > 0) {
      const { data: sbClients } = await supabase
        .from('clients')
        .select('id,email')
        .in('id', clientIds);
      for (const c of (sbClients || []) as Array<{ id: string; email?: string }>) {
        if (c.email) sbClientEmailMap.set(c.id, c.email.toLowerCase());
      }
    }

    for (const row of data as Array<Record<string, unknown>>) {
      const eventDate = row.event_date ? new Date(String(row.event_date)) : new Date();
      let mongoClientId: mongoose.Types.ObjectId | undefined;
      const sbCid = row.client_id ? String(row.client_id) : null;
      const email = sbCid ? sbClientEmailMap.get(sbCid) : undefined;
      if (email) {
        const mc = await Client.findOne({ studioId: mongoStudioId, email }).select('_id').lean();
        if (mc?._id) mongoClientId = mc._id as mongoose.Types.ObjectId;
      }

      await Booking.findOneAndUpdate(
        {
          studioId: new mongoose.Types.ObjectId(mongoStudioId),
          title: String(row.title || 'Booking'),
          eventDate,
        },
        {
          $setOnInsert: {
            studioId: new mongoose.Types.ObjectId(mongoStudioId),
            clientId: mongoClientId,
            title: String(row.title || 'Booking'),
            eventType: String(row.event_type || 'Shoot'),
            eventDate,
            endDate: row.end_date ? new Date(String(row.end_date)) : undefined,
            location: String(row.location || ''),
            status: (String(row.status || 'confirmed') as IBooking['status']),
            amount: Number(row.amount || 0),
            notes: String(row.notes || ''),
          },
        },
        { upsert: true }
      );
    }
  } catch (err) {
    console.warn('[SupabaseBookingHydrate] Warning:', err instanceof Error ? err.message : err);
  }
}

export async function deleteCrmBookingFromSupabase(
  mongoStudioId: string,
  title: string,
  eventDate: Date
): Promise<void> {
  try {
    const sbStudioId = await getSupabaseStudioId(mongoStudioId);
    if (!sbStudioId) return;
    const supabase = getSupabaseServerClient() as unknown as SupabaseClient;
    await supabase
      .from('bookings')
      .delete()
      .eq('studio_id', sbStudioId)
      .eq('title', title)
      .eq('event_date', eventDate.toISOString());
  } catch (err) {
    console.warn('[SupabaseBookingDelete] Warning:', err instanceof Error ? err.message : err);
  }
}
