import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Client, Event, Invoice, InvoicePaymentStatus, InvoiceStatus, Studio } from '../models';
import { AuthenticatedRequest, requireAuth, requireRole, resolveStudioId } from '../middleware/auth';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { generateInvoicePdfBuffer } from '../services/invoicePdf';
import { createNotification, recordActivity } from '../services/activity';
import { hydrateInvoicesFromSupabase, syncInvoiceToSupabase } from '../services/supabaseCrmInvoiceSync';

const router = Router();
router.use(requireAuth, requireRole('studio_owner', 'studio_team', 'super_admin'));

const invoiceItemSchema = z.object({
  description: z.string().trim().min(1),
  quantity: z.number().min(1),
  unitPrice: z.number().min(0),
});

const studioDetailsSchema = z.object({
  studioName: z.string().trim().min(1).max(140),
  logoUrl: z.string().max(2_000_000).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  phone: z.string().max(50).optional().nullable(),
  email: z.string().max(140).optional().nullable(),
});

const customerDetailsSchema = z.object({
  name: z.string().trim().min(1, 'Customer name is required').max(140),
  phone: z.string().max(50).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  email: z.string().max(140).optional().nullable(),
});

const createInvoiceSchema = z.object({
  clientId: z.string().optional().nullable(),
  bookingId: z.string().optional().nullable(),
  eventId: z.string().optional().nullable(),
  eventName: z.string().trim().max(120).optional().nullable(),
  invoiceDate: z.string().optional().nullable(),
  eventDate: z.string().optional().nullable(),
  dueDate: z.string().optional().nullable(),
  serviceDescription: z.string().max(2000).optional().default(''),
  studioDetails: studioDetailsSchema.optional(),
  customerDetails: customerDetailsSchema,
  items: z.array(invoiceItemSchema).optional(),
  gstPercent: z.number().min(0).max(100).optional().default(0),
  tax: z.number().min(0).optional(),
  totalAmount: z.number().min(0).optional(),
  advanceAmount: z.number().min(0).optional().default(0),
  paymentStatus: z.enum(['paid', 'partially_paid', 'unpaid']).optional(),
  paymentMethod: z.string().max(60).optional().nullable(),
  paidAt: z.string().optional().nullable(),
  paymentTerms: z.string().max(2000).optional().default(''),
  notes: z.string().max(2000).optional().default(''),
});

const updateInvoiceSchema = createInvoiceSchema.partial();

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function computeFinancials(params: {
  items?: Array<{ description: string; quantity: number; unitPrice: number }>;
  gstPercent?: number;
  tax?: number;
  totalAmount?: number;
  advanceAmount?: number;
  requestedPaymentStatus?: InvoicePaymentStatus;
  fallbackLabel: string;
}): {
  items: Array<{ description: string; quantity: number; unitPrice: number; total: number }>;
  subtotal: number;
  gstPercent: number;
  tax: number;
  totalAmount: number;
  advanceAmount: number;
  balanceAmount: number;
  paymentStatus: InvoicePaymentStatus;
  status: InvoiceStatus;
} {
  const gstPercent = Number(params.gstPercent ?? 0);
  let items = (params.items || []).map((it) => ({
    description: it.description.trim(),
    quantity: it.quantity,
    unitPrice: it.unitPrice,
    total: Number((it.quantity * it.unitPrice).toFixed(2)),
  }));

  let subtotal = Number(items.reduce((sum, it) => sum + it.total, 0).toFixed(2));
  let tax =
    params.tax !== undefined
      ? Number(params.tax.toFixed(2))
      : gstPercent > 0 && items.length > 0
        ? Number(((subtotal * gstPercent) / 100).toFixed(2))
        : 0;

  let totalAmount =
    params.totalAmount !== undefined
      ? Number(params.totalAmount.toFixed(2))
      : Number((subtotal + tax).toFixed(2));

  if (items.length === 0) {
    const baseAmount =
      gstPercent > 0 && params.tax === undefined
        ? Number((totalAmount / (1 + gstPercent / 100)).toFixed(2))
        : Math.max(0, Number((totalAmount - tax).toFixed(2)));
    tax = Number((totalAmount - baseAmount).toFixed(2));
    items = [
      {
        description: params.fallbackLabel || 'Photography Services',
        quantity: 1,
        unitPrice: baseAmount,
        total: baseAmount,
      },
    ];
    subtotal = baseAmount;
  }

  let advanceAmount = Number((params.advanceAmount ?? 0).toFixed(2));
  if (params.requestedPaymentStatus === 'paid' && params.advanceAmount === undefined) {
    advanceAmount = totalAmount;
  }

  if (advanceAmount < 0) {
    throw new AppError('Advance amount cannot be negative.', 400, 'INVALID_ADVANCE_AMOUNT');
  }
  if (advanceAmount > totalAmount) {
    throw new AppError(
      `Advance amount (${advanceAmount}) cannot exceed total amount (${totalAmount}).`,
      400,
      'ADVANCE_EXCEEDS_TOTAL'
    );
  }

  const balanceAmount = Number((totalAmount - advanceAmount).toFixed(2));
  let paymentStatus: InvoicePaymentStatus;
  if (balanceAmount === 0 && (totalAmount > 0 || params.requestedPaymentStatus === 'paid')) {
    paymentStatus = 'paid';
  } else if (advanceAmount > 0 && balanceAmount > 0) {
    paymentStatus = 'partially_paid';
  } else {
    paymentStatus = 'unpaid';
  }

  const status: InvoiceStatus = paymentStatus === 'paid' ? 'paid' : 'sent';

  return {
    items,
    subtotal,
    gstPercent,
    tax,
    totalAmount,
    advanceAmount,
    balanceAmount,
    paymentStatus,
    status,
  };
}

function formatInvoiceNumber(seq: number): string {
  return `PNX-INV-${String(seq).padStart(4, '0')}`;
}

// Next invoice number preview + studio defaults
router.get(
  '/next-number',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const studio = await Studio.findById(studioId).lean();
    if (!studio) throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');

    const nextSeq = (studio.invoiceSeq || 0) + 1;
    res.json({
      success: true,
      nextInvoiceNumber: formatInvoiceNumber(nextSeq),
      studioDetails: {
        studioName: studio.name,
        logoUrl: studio.logoUrl || '',
        address: studio.address || '',
        phone: studio.phone || '',
        email: studio.contactEmail || '',
      },
    });
  })
);

// List & filter invoices
router.get(
  '/',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    await hydrateInvoicesFromSupabase(studioId);
    const filter: Record<string, unknown> = { studioId };

    const paymentStatus = typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus.trim() : '';
    if (paymentStatus === 'paid' || paymentStatus === 'partially_paid' || paymentStatus === 'unpaid') {
      filter.paymentStatus = paymentStatus;
    }

    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const rx = new RegExp(escapeRegex(req.query.search.trim()), 'i');
      filter.$or = [
        { invoiceNumber: rx },
        { 'customerDetails.name': rx },
        { 'customerDetails.phone': rx },
        { eventName: rx },
        { serviceDescription: rx },
      ];
    }

    if (typeof req.query.from === 'string' || typeof req.query.to === 'string') {
      const range: Record<string, Date> = {};
      if (typeof req.query.from === 'string' && req.query.from.trim()) {
        const d = new Date(req.query.from);
        if (!Number.isNaN(d.getTime())) range.$gte = d;
      }
      if (typeof req.query.to === 'string' && req.query.to.trim()) {
        const d = new Date(req.query.to);
        if (!Number.isNaN(d.getTime())) {
          d.setHours(23, 59, 59, 999);
          range.$lte = d;
        }
      }
      if (Object.keys(range).length > 0) {
        filter.invoiceDate = range;
      }
    }

    const invoices = await Invoice.find(filter)
      .populate('clientId', 'name email phone')
      .sort({ invoiceDate: -1, createdAt: -1 })
      .lean();

    res.json({
      success: true,
      invoices: invoices.map((inv) => ({
        ...inv,
        id: String(inv._id),
        totalAmount: inv.totalAmount ?? inv.total,
        advanceAmount: inv.advanceAmount ?? (inv.status === 'paid' ? inv.total : 0),
        balanceAmount: inv.balanceAmount ?? (inv.status === 'paid' ? 0 : inv.total),
        paymentStatus: inv.paymentStatus || (inv.status === 'paid' ? 'paid' : 'unpaid'),
      })),
    });
  })
);

// Get single invoice (tenant-scoped)
router.get(
  '/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');
    }

    const invoice = await Invoice.findOne({ _id: req.params.id, studioId })
      .populate('clientId', 'name email phone')
      .lean();
    if (!invoice) {
      throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');
    }

    res.json({
      success: true,
      invoice: {
        ...invoice,
        id: String(invoice._id),
        totalAmount: invoice.totalAmount ?? invoice.total,
        advanceAmount: invoice.advanceAmount ?? 0,
        balanceAmount: invoice.balanceAmount ?? invoice.total,
      },
    });
  })
);

// Create invoice with atomic PNX-INV-XXXX numbering
router.post(
  '/',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = createInvoiceSchema.parse(req.body);

    const existingStudio = await Studio.findById(studioId).lean();
    if (!existingStudio) throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');

    let resolvedEventName = body.eventName || undefined;
    let resolvedEventId: string | undefined;
    if (body.eventId) {
      if (!mongoose.isValidObjectId(body.eventId)) {
        throw new AppError('Selected event not found.', 404, 'EVENT_NOT_FOUND');
      }
      const ev = await Event.findOne({ _id: body.eventId, studioId }).lean();
      if (!ev) {
        throw new AppError('Selected event not found.', 404, 'EVENT_NOT_FOUND');
      }
      resolvedEventId = String(ev._id);
      resolvedEventName = resolvedEventName || ev.eventName;
    }

    const financials = computeFinancials({
      items: body.items,
      gstPercent: body.gstPercent,
      tax: body.tax,
      totalAmount: body.totalAmount,
      advanceAmount: body.advanceAmount,
      requestedPaymentStatus: body.paymentStatus,
      fallbackLabel: resolvedEventName || body.serviceDescription || 'Photography Services',
    });

    const studioUpdates: Record<string, unknown> = {};
    if (body.studioDetails) {
      if (body.studioDetails.logoUrl !== undefined && body.studioDetails.logoUrl !== null) {
        studioUpdates.logoUrl = body.studioDetails.logoUrl;
      }
      if (body.studioDetails.address !== undefined && body.studioDetails.address !== null) {
        studioUpdates.address = body.studioDetails.address;
      }
      if (body.studioDetails.phone !== undefined && body.studioDetails.phone !== null) {
        studioUpdates.phone = body.studioDetails.phone;
      }
      if (body.studioDetails.email !== undefined && body.studioDetails.email !== null) {
        studioUpdates.contactEmail = body.studioDetails.email;
      }
    }

    // Atomic sequence increment so concurrent creates never collide
    const updatedStudio = await Studio.findByIdAndUpdate(
      studioId,
      {
        $inc: { invoiceSeq: 1 },
        ...(Object.keys(studioUpdates).length > 0 ? { $set: studioUpdates } : {}),
      },
      { new: true }
    );
    if (!updatedStudio) throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');

    const invoiceNumber = formatInvoiceNumber(updatedStudio.invoiceSeq);

    const studioDetails = {
      studioName: body.studioDetails?.studioName || updatedStudio.name,
      logoUrl:
        body.studioDetails?.logoUrl !== undefined
          ? body.studioDetails.logoUrl || undefined
          : updatedStudio.logoUrl,
      address:
        body.studioDetails?.address !== undefined
          ? body.studioDetails.address || undefined
          : updatedStudio.address,
      phone:
        body.studioDetails?.phone !== undefined ? body.studioDetails.phone || undefined : updatedStudio.phone,
      email:
        body.studioDetails?.email !== undefined
          ? body.studioDetails.email || undefined
          : updatedStudio.contactEmail,
    };

    const customerDetails = {
      name: body.customerDetails.name,
      phone: body.customerDetails.phone || undefined,
      address: body.customerDetails.address || undefined,
      email: body.customerDetails.email || undefined,
    };

    const invoice = await Invoice.create({
      studioId,
      clientId: body.clientId || undefined,
      bookingId: body.bookingId || undefined,
      invoiceNumber,
      studioDetails,
      customerDetails,
      eventId: resolvedEventId || undefined,
      eventName: resolvedEventName,
      invoiceDate: body.invoiceDate ? new Date(body.invoiceDate) : new Date(),
      eventDate: body.eventDate ? new Date(body.eventDate) : undefined,
      dueDate: body.dueDate ? new Date(body.dueDate) : undefined,
      serviceDescription: body.serviceDescription || '',
      items: financials.items,
      subtotal: financials.subtotal,
      gstPercent: financials.gstPercent,
      tax: financials.tax,
      total: financials.totalAmount,
      totalAmount: financials.totalAmount,
      advanceAmount: financials.advanceAmount,
      balanceAmount: financials.balanceAmount,
      currency: 'INR',
      status: financials.status,
      paymentStatus: financials.paymentStatus,
      paymentMethod: body.paymentMethod || undefined,
      paymentTerms: body.paymentTerms || '',
      notes: body.notes || '',
      paidAt: body.paidAt
        ? new Date(body.paidAt)
        : financials.advanceAmount > 0
          ? new Date()
          : undefined,
    });

    await syncInvoiceToSupabase(studioId, invoice);

    if (financials.paymentStatus === 'paid' && invoice.clientId) {
      await Client.findByIdAndUpdate(invoice.clientId, {
        $inc: { totalSpend: financials.totalAmount },
        lastInteractionAt: new Date(),
      });
    }

    await recordActivity({
      studioId,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'invoice.created',
      resourceType: 'Invoice',
      resourceId: String(invoice._id),
      details: {
        invoiceNumber,
        totalAmount: financials.totalAmount,
        paymentStatus: financials.paymentStatus,
      },
    });

    res.status(201).json({
      success: true,
      invoice: { ...invoice.toObject(), id: String(invoice._id) },
    });
  })
);

// Update invoice
router.patch(
  '/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');
    }

    const body = updateInvoiceSchema.parse(req.body);
    const invoice = await Invoice.findOne({ _id: req.params.id, studioId });
    if (!invoice) throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');

    let resolvedEventName = body.eventName !== undefined ? body.eventName || undefined : invoice.eventName;
    if (body.eventId !== undefined) {
      if (body.eventId) {
        if (!mongoose.isValidObjectId(body.eventId)) {
          throw new AppError('Selected event not found.', 404, 'EVENT_NOT_FOUND');
        }
        const ev = await Event.findOne({ _id: body.eventId, studioId }).lean();
        if (!ev) throw new AppError('Selected event not found.', 404, 'EVENT_NOT_FOUND');
        invoice.eventId = ev._id;
        resolvedEventName = body.eventName || ev.eventName;
      } else {
        invoice.eventId = undefined;
      }
    }
    invoice.eventName = resolvedEventName;

    if (body.studioDetails) {
      invoice.studioDetails = {
        studioName: body.studioDetails.studioName || invoice.studioDetails?.studioName || 'Studio',
        logoUrl:
          body.studioDetails.logoUrl !== undefined
            ? body.studioDetails.logoUrl || undefined
            : invoice.studioDetails?.logoUrl,
        address:
          body.studioDetails.address !== undefined
            ? body.studioDetails.address || undefined
            : invoice.studioDetails?.address,
        phone:
          body.studioDetails.phone !== undefined
            ? body.studioDetails.phone || undefined
            : invoice.studioDetails?.phone,
        email:
          body.studioDetails.email !== undefined
            ? body.studioDetails.email || undefined
            : invoice.studioDetails?.email,
      };

      const studioSet: Record<string, unknown> = {};
      if (body.studioDetails.logoUrl !== undefined && body.studioDetails.logoUrl !== null) {
        studioSet.logoUrl = body.studioDetails.logoUrl;
      }
      if (body.studioDetails.address !== undefined && body.studioDetails.address !== null) {
        studioSet.address = body.studioDetails.address;
      }
      if (body.studioDetails.phone !== undefined && body.studioDetails.phone !== null) {
        studioSet.phone = body.studioDetails.phone;
      }
      if (body.studioDetails.email !== undefined && body.studioDetails.email !== null) {
        studioSet.contactEmail = body.studioDetails.email;
      }
      if (Object.keys(studioSet).length > 0) {
        await Studio.findByIdAndUpdate(studioId, { $set: studioSet });
      }
    }

    if (body.customerDetails) {
      invoice.customerDetails = {
        name: body.customerDetails.name,
        phone: body.customerDetails.phone || undefined,
        address: body.customerDetails.address || undefined,
        email: body.customerDetails.email || undefined,
      };
    }

    if (body.invoiceDate !== undefined) {
      invoice.invoiceDate = body.invoiceDate ? new Date(body.invoiceDate) : invoice.invoiceDate;
    }
    if (body.eventDate !== undefined) {
      invoice.eventDate = body.eventDate ? new Date(body.eventDate) : undefined;
    }
    if (body.dueDate !== undefined) {
      invoice.dueDate = body.dueDate ? new Date(body.dueDate) : undefined;
    }
    if (body.serviceDescription !== undefined) invoice.serviceDescription = body.serviceDescription;
    if (body.paymentTerms !== undefined) invoice.paymentTerms = body.paymentTerms;
    if (body.notes !== undefined) invoice.notes = body.notes;

    const wasPaid = invoice.paymentStatus === 'paid';
    const financials = computeFinancials({
      items: body.items !== undefined ? body.items : invoice.items,
      gstPercent: body.gstPercent !== undefined ? body.gstPercent : invoice.gstPercent,
      tax: body.tax !== undefined ? body.tax : undefined,
      totalAmount:
        body.totalAmount !== undefined
          ? body.totalAmount
          : body.items !== undefined || body.gstPercent !== undefined
            ? undefined
            : invoice.totalAmount ?? invoice.total,
      advanceAmount: body.advanceAmount !== undefined ? body.advanceAmount : invoice.advanceAmount,
      requestedPaymentStatus: body.paymentStatus,
      fallbackLabel: invoice.eventName || invoice.serviceDescription || 'Photography Services',
    });

    invoice.items = financials.items;
    invoice.subtotal = financials.subtotal;
    invoice.gstPercent = financials.gstPercent;
    invoice.tax = financials.tax;
    invoice.total = financials.totalAmount;
    invoice.totalAmount = financials.totalAmount;
    invoice.advanceAmount = financials.advanceAmount;
    invoice.balanceAmount = financials.balanceAmount;
    invoice.paymentStatus = financials.paymentStatus;
    invoice.status = financials.status;
    if (body.paymentMethod !== undefined) {
      invoice.paymentMethod = body.paymentMethod || undefined;
    }
    if (body.paidAt !== undefined) {
      invoice.paidAt = body.paidAt ? new Date(body.paidAt) : undefined;
    } else if (financials.paymentStatus === 'paid' && !invoice.paidAt) {
      invoice.paidAt = new Date();
    } else if (financials.paymentStatus === 'unpaid') {
      invoice.paidAt = undefined;
    }

    await invoice.save();
    await syncInvoiceToSupabase(studioId, invoice);

    if (!wasPaid && financials.paymentStatus === 'paid') {
      await createNotification({
        studioId,
        userId: req.user!._id,
        type: 'payment_received',
        title: `Invoice ${invoice.invoiceNumber} Paid`,
        message: `Recorded full payment of Rs. ${financials.totalAmount.toLocaleString('en-IN')}.`,
        link: '/studio/invoices',
      });
    }

    res.json({
      success: true,
      invoice: { ...invoice.toObject(), id: String(invoice._id) },
    });
  })
);

// Delete invoice
router.delete(
  '/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');
    }

    const deleted = await Invoice.findOneAndDelete({ _id: req.params.id, studioId });
    if (!deleted) throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');

    await recordActivity({
      studioId,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'invoice.deleted',
      resourceType: 'Invoice',
      resourceId: req.params.id,
      details: { invoiceNumber: deleted.invoiceNumber },
    });

    res.json({ success: true, message: 'Invoice deleted.' });
  })
);

// Stream genuine A4 PDF
router.get(
  '/:id/pdf',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');
    }

    const invoice = await Invoice.findOne({ _id: req.params.id, studioId });
    if (!invoice) {
      throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');
    }

    // Backfill studioDetails from Studio if an older CRM invoice is downloaded as PDF
    if (!invoice.studioDetails) {
      const studio = await Studio.findById(studioId).lean();
      if (studio) {
        invoice.studioDetails = {
          studioName: studio.name,
          logoUrl: studio.logoUrl,
          address: studio.address,
          phone: studio.phone,
          email: studio.contactEmail,
        };
      }
    }

    const pdfBuffer = await generateInvoicePdfBuffer(invoice);
    const safeCust = (invoice.customerDetails?.name || 'client')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 32);
    const filename = `${invoice.invoiceNumber}-${safeCust || 'invoice'}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(pdfBuffer.length));
    res.send(pdfBuffer);
  })
);

export default router;
