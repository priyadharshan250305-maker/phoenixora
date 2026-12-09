import { Router } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { Booking, Client, Gallery, Invoice, Notification } from '../models';
import { AuthenticatedRequest, requireAuth, requireRole, resolveStudioId } from '../middleware/auth';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { createNotification, recordActivity } from '../services/activity';
import {
  deleteCrmBookingFromSupabase,
  hydrateCrmBookingsFromSupabase,
  hydrateCrmClientsFromSupabase,
  syncCrmBookingToSupabase,
  syncCrmClientToSupabase,
} from '../services/supabaseCrmInvoiceSync';

const router = Router();
router.use(requireAuth, requireRole('studio_owner', 'studio_team', 'super_admin'));

// ───────────────────── CLIENTS ─────────────────────
const clientSchema = z.object({
  name: z.string().min(1).max(140),
  email: z.string().email().toLowerCase(),
  phone: z.string().max(40).optional(),
  company: z.string().max(120).optional(),
  address: z.string().max(250).optional(),
  eventType: z.string().max(120).optional(),
  tags: z.array(z.string()).optional(),
  notes: z.string().max(4000).optional(),
  reminders: z
    .array(
      z.object({
        id: z.string().optional(),
        text: z.string().min(1),
        dueDate: z.string().optional().nullable(),
        completed: z.boolean().optional(),
      })
    )
    .optional(),
});

router.get(
  '/clients',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    await hydrateCrmClientsFromSupabase(studioId);
    const filter: Record<string, unknown> = { studioId };
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const q = req.query.search.trim();
      filter.$or = [{ name: { $regex: q, $options: 'i' } }, { email: { $regex: q, $options: 'i' } }];
    }

    const clients = await Client.find(filter).sort({ updatedAt: -1 }).lean();
    res.json({ success: true, clients: clients.map((c) => ({ ...c, id: String(c._id) })) });
  })
);

router.post(
  '/clients',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = clientSchema.parse(req.body);

    const existingClient = await Client.findOne({ studioId, email: body.email }).lean();
    if (existingClient) {
      throw new AppError(
        'A client with this email already exists in your studio.',
        409,
        'DUPLICATE_CLIENT'
      );
    }

    const client = await Client.create({
      studioId,
      name: body.name.trim(),
      email: body.email,
      phone: body.phone,
      company: body.company,
      address: body.address,
      eventType: body.eventType,
      tags: body.tags || [],
      notes: body.notes || '',
      reminders: (body.reminders || []).map((r) => ({
        id: r.id || crypto.randomBytes(4).toString('hex'),
        text: r.text,
        dueDate: r.dueDate ? new Date(r.dueDate) : undefined,
        completed: r.completed ?? false,
      })),
    });

    await syncCrmClientToSupabase(studioId, client);

    res.status(201).json({ success: true, client: { ...client.toObject(), id: String(client._id) } });
  })
);

router.get(
  '/clients/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const client = await Client.findOne({ _id: req.params.id, studioId }).lean();
    if (!client) throw new AppError('Client not found.', 404, 'CLIENT_NOT_FOUND');

    const [bookings, invoices, galleries] = await Promise.all([
      Booking.find({ studioId, clientId: client._id }).sort({ eventDate: -1 }).lean(),
      Invoice.find({ studioId, clientId: client._id }).sort({ createdAt: -1 }).lean(),
      Gallery.find({ studioId, clientId: client._id }).select('-passwordHash').sort({ createdAt: -1 }).lean(),
    ]);

    res.json({
      success: true,
      client: { ...client, id: String(client._id) },
      history: { bookings, invoices, galleries },
    });
  })
);

router.patch(
  '/clients/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = clientSchema.partial().parse(req.body);
    const client = await Client.findOne({ _id: req.params.id, studioId });
    if (!client) throw new AppError('Client not found.', 404, 'CLIENT_NOT_FOUND');

    if (body.name !== undefined) client.name = body.name.trim();
    if (body.email !== undefined) client.email = body.email;
    if (body.phone !== undefined) client.phone = body.phone;
    if (body.company !== undefined) client.company = body.company;
    if (body.address !== undefined) client.address = body.address;
    if (body.eventType !== undefined) client.eventType = body.eventType;
    if (body.tags !== undefined) client.tags = body.tags;
    if (body.notes !== undefined) client.notes = body.notes;
    if (body.reminders !== undefined) {
      client.reminders = body.reminders.map((r) => ({
        id: r.id || crypto.randomBytes(4).toString('hex'),
        text: r.text,
        dueDate: r.dueDate ? new Date(r.dueDate) : undefined,
        completed: r.completed ?? false,
      }));
    }
    client.lastInteractionAt = new Date();
    await client.save();
    await syncCrmClientToSupabase(studioId, client);

    res.json({ success: true, client: { ...client.toObject(), id: String(client._id) } });
  })
);

router.delete(
  '/clients/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const deleted = await Client.findOneAndDelete({ _id: req.params.id, studioId });
    if (!deleted) throw new AppError('Client not found.', 404, 'CLIENT_NOT_FOUND');
    res.json({ success: true, message: 'Client deleted.' });
  })
);

// ───────────────────── BOOKINGS ─────────────────────
const bookingSchema = z.object({
  clientId: z.string().optional().nullable(),
  title: z.string().min(1).max(160),
  eventType: z.string().max(80).optional(),
  eventDate: z.string(),
  endDate: z.string().optional().nullable(),
  location: z.string().max(200).optional(),
  status: z.enum(['inquiry', 'confirmed', 'completed', 'canceled']).optional(),
  amount: z.number().min(0).optional(),
  notes: z.string().max(2000).optional(),
});

router.get(
  '/bookings',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    await hydrateCrmClientsFromSupabase(studioId);
    await hydrateCrmBookingsFromSupabase(studioId);
    const filter: Record<string, unknown> = { studioId };
    if (req.query.status) filter.status = req.query.status;
    if (req.query.from || req.query.to) {
      const range: Record<string, Date> = {};
      if (typeof req.query.from === 'string') range.$gte = new Date(req.query.from);
      if (typeof req.query.to === 'string') range.$lte = new Date(req.query.to);
      filter.eventDate = range;
    }

    const bookings = await Booking.find(filter)
      .populate('clientId', 'name email phone')
      .sort({ eventDate: 1 })
      .lean();
    res.json({ success: true, bookings: bookings.map((b) => ({ ...b, id: String(b._id) })) });
  })
);

router.post(
  '/bookings',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = bookingSchema.parse(req.body);
    const eventDate = new Date(body.eventDate);

    const existingBooking = await Booking.findOne({
      studioId,
      title: body.title.trim(),
      eventDate,
      ...(body.clientId ? { clientId: body.clientId } : {}),
    }).lean();
    if (existingBooking) {
      throw new AppError(
        'An identical booking for this title and date already exists.',
        409,
        'DUPLICATE_BOOKING'
      );
    }

    const booking = await Booking.create({
      studioId,
      clientId: body.clientId || undefined,
      title: body.title.trim(),
      eventType: body.eventType || 'Shoot',
      eventDate,
      endDate: body.endDate ? new Date(body.endDate) : undefined,
      location: body.location,
      status: body.status || 'confirmed',
      amount: body.amount ?? 0,
      notes: body.notes || '',
    });

    await syncCrmBookingToSupabase(studioId, booking);

    res.status(201).json({ success: true, booking: { ...booking.toObject(), id: String(booking._id) } });
  })
);

router.patch(
  '/bookings/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = bookingSchema.partial().parse(req.body);
    const booking = await Booking.findOne({ _id: req.params.id, studioId });
    if (!booking) throw new AppError('Booking not found.', 404, 'BOOKING_NOT_FOUND');

    if (body.clientId !== undefined) booking.clientId = body.clientId ? (body.clientId as never) : undefined;
    if (body.title !== undefined) booking.title = body.title.trim();
    if (body.eventType !== undefined) booking.eventType = body.eventType;
    if (body.eventDate !== undefined) booking.eventDate = new Date(body.eventDate);
    if (body.endDate !== undefined) booking.endDate = body.endDate ? new Date(body.endDate) : undefined;
    if (body.location !== undefined) booking.location = body.location;
    if (body.status !== undefined) booking.status = body.status;
    if (body.amount !== undefined) booking.amount = body.amount;
    if (body.notes !== undefined) booking.notes = body.notes;
    await booking.save();
    await syncCrmBookingToSupabase(studioId, booking);

    res.json({ success: true, booking: { ...booking.toObject(), id: String(booking._id) } });
  })
);

router.delete(
  '/bookings/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const deleted = await Booking.findOneAndDelete({ _id: req.params.id, studioId });
    if (!deleted) throw new AppError('Booking not found.', 404, 'BOOKING_NOT_FOUND');
    await deleteCrmBookingFromSupabase(studioId, deleted.title, deleted.eventDate);
    res.json({ success: true, message: 'Booking deleted.' });
  })
);

// ───────────────────── INVOICES ─────────────────────
const invoiceItemSchema = z.object({
  description: z.string().min(1),
  quantity: z.number().min(1),
  unitPrice: z.number().min(0),
});

const invoiceSchema = z.object({
  clientId: z.string().optional().nullable(),
  bookingId: z.string().optional().nullable(),
  invoiceNumber: z.string().min(1).optional(),
  items: z.array(invoiceItemSchema).min(1),
  tax: z.number().min(0).optional().default(0),
  status: z.enum(['draft', 'sent', 'paid', 'overdue', 'canceled']).optional(),
  dueDate: z.string().optional().nullable(),
  notes: z.string().max(2000).optional(),
});

router.get(
  '/invoices',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const invoices = await Invoice.find({ studioId })
      .populate('clientId', 'name email')
      .sort({ createdAt: -1 })
      .lean();
    res.json({ success: true, invoices: invoices.map((inv) => ({ ...inv, id: String(inv._id) })) });
  })
);

router.post(
  '/invoices',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = invoiceSchema.parse(req.body);

    const items = body.items.map((it) => ({
      description: it.description,
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      total: it.quantity * it.unitPrice,
    }));
    const subtotal = items.reduce((s, it) => s + it.total, 0);
    const tax = body.tax || 0;
    const total = subtotal + tax;

    const count = await Invoice.countDocuments({ studioId });
    const invoiceNumber = body.invoiceNumber || `INV-${new Date().getFullYear()}-${String(count + 1).padStart(3, '0')}`;

    const invoice = await Invoice.create({
      studioId,
      clientId: body.clientId || undefined,
      bookingId: body.bookingId || undefined,
      invoiceNumber,
      items,
      subtotal,
      tax,
      total,
      totalAmount: total,
      advanceAmount: body.status === 'paid' ? total : 0,
      balanceAmount: body.status === 'paid' ? 0 : total,
      currency: 'INR',
      status: body.status || 'sent',
      paymentStatus: body.status === 'paid' ? 'paid' : 'unpaid',
      dueDate: body.dueDate ? new Date(body.dueDate) : undefined,
      notes: body.notes || '',
    });

    res.status(201).json({ success: true, invoice: { ...invoice.toObject(), id: String(invoice._id) } });
  })
);

router.patch(
  '/invoices/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = invoiceSchema.partial().parse(req.body);
    const invoice = await Invoice.findOne({ _id: req.params.id, studioId });
    if (!invoice) throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');

    if (body.items) {
      invoice.items = body.items.map((it) => ({
        description: it.description,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        total: it.quantity * it.unitPrice,
      }));
      invoice.subtotal = invoice.items.reduce((s, it) => s + it.total, 0);
    }
    if (body.tax !== undefined) invoice.tax = body.tax;
    invoice.total = invoice.subtotal + invoice.tax;

    if (body.status !== undefined) {
      invoice.status = body.status;
      if (body.status === 'paid' && !invoice.paidAt) invoice.paidAt = new Date();
    }
    if (body.dueDate !== undefined) invoice.dueDate = body.dueDate ? new Date(body.dueDate) : undefined;
    if (body.notes !== undefined) invoice.notes = body.notes;
    await invoice.save();

    res.json({ success: true, invoice: { ...invoice.toObject(), id: String(invoice._id) } });
  })
);

router.post(
  '/invoices/:id/mark-paid',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const invoice = await Invoice.findOne({ _id: req.params.id, studioId });
    if (!invoice) throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');

    const wasPaid = invoice.status === 'paid';
    invoice.status = 'paid';
    invoice.paymentStatus = 'paid';
    invoice.advanceAmount = invoice.totalAmount ?? invoice.total;
    invoice.balanceAmount = 0;
    invoice.paidAt = new Date();
    await invoice.save();

    if (!wasPaid && invoice.clientId) {
      await Client.findByIdAndUpdate(invoice.clientId, {
        $inc: { totalSpend: invoice.total },
        lastInteractionAt: new Date(),
      });
    }

    await createNotification({
      studioId,
      userId: req.user!._id,
      type: 'payment_received',
      title: `Invoice ${invoice.invoiceNumber} Marked Paid`,
      message: `Recorded ₹${invoice.total.toLocaleString('en-IN')} payment for ${invoice.invoiceNumber}.`,
      link: '/studio/crm',
    });

    await recordActivity({
      studioId,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'invoice.marked_paid',
      resourceType: 'Invoice',
      resourceId: String(invoice._id),
      details: { invoiceNumber: invoice.invoiceNumber, total: invoice.total },
    });

    res.json({ success: true, invoice: { ...invoice.toObject(), id: String(invoice._id) } });
  })
);

// ───────────────────── NOTIFICATIONS ─────────────────────
router.get(
  '/notifications',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const notifications = await Notification.find({ studioId }).sort({ createdAt: -1 }).limit(50).lean();
    const unreadCount = await Notification.countDocuments({ studioId, isRead: false });
    res.json({
      success: true,
      unreadCount,
      notifications: notifications.map((n) => ({ ...n, id: String(n._id) })),
    });
  })
);

router.patch(
  '/notifications/:id/read',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, studioId },
      { isRead: true, readAt: new Date() },
      { new: true }
    );
    if (!notification) throw new AppError('Notification not found.', 404, 'NOTIFICATION_NOT_FOUND');
    res.json({ success: true, notification });
  })
);

export default router;
