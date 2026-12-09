import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Event } from '../models';
import { AuthenticatedRequest, requireAuth, requireRole, resolveStudioId } from '../middleware/auth';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { ensureStudioDefaultEvents } from '../services/events';
import { recordActivity } from '../services/activity';

const router = Router();
router.use(requireAuth, requireRole('studio_owner', 'studio_team', 'super_admin'));

const createEventSchema = z.object({
  eventName: z.string().trim().min(1, 'Event name is required').max(120),
  description: z.string().trim().max(1000).optional().default(''),
  price: z.number().min(0).optional().nullable(),
  status: z.enum(['active', 'inactive']).optional().default('active'),
});

const updateEventSchema = createEventSchema.partial();

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

router.get(
  '/',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    await ensureStudioDefaultEvents(studioId);

    const filter: Record<string, unknown> = { studioId };
    const statusParam = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : '';
    if (statusParam === 'active' || statusParam === 'inactive') {
      filter.status = statusParam;
    }

    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const rx = new RegExp(escapeRegex(req.query.search.trim()), 'i');
      filter.$or = [{ eventName: rx }, { description: rx }];
    }

    const events = await Event.find(filter).sort({ isDefault: -1, eventName: 1 }).lean();
    res.json({
      success: true,
      events: events.map((ev) => ({ ...ev, id: String(ev._id) })),
    });
  })
);

router.post(
  '/',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = createEventSchema.parse(req.body);

    const duplicate = await Event.findOne({
      studioId,
      eventName: { $regex: new RegExp(`^${escapeRegex(body.eventName)}$`, 'i') },
    });
    if (duplicate) {
      throw new AppError(`An event named "${body.eventName}" already exists.`, 409, 'DUPLICATE_EVENT');
    }

    const event = await Event.create({
      studioId,
      eventName: body.eventName,
      description: body.description || '',
      price: body.price === null ? undefined : body.price,
      status: body.status || 'active',
      isDefault: false,
    });

    await recordActivity({
      studioId,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'event.created',
      resourceType: 'Event',
      resourceId: String(event._id),
      details: { eventName: event.eventName, price: event.price },
    });

    res.status(201).json({
      success: true,
      event: { ...event.toObject(), id: String(event._id) },
    });
  })
);

router.patch(
  '/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Event not found.', 404, 'EVENT_NOT_FOUND');
    }

    const body = updateEventSchema.parse(req.body);
    const event = await Event.findOne({ _id: req.params.id, studioId });
    if (!event) {
      throw new AppError('Event not found.', 404, 'EVENT_NOT_FOUND');
    }

    if (body.eventName !== undefined && body.eventName.toLowerCase() !== event.eventName.toLowerCase()) {
      const duplicate = await Event.findOne({
        studioId,
        _id: { $ne: event._id },
        eventName: { $regex: new RegExp(`^${escapeRegex(body.eventName)}$`, 'i') },
      });
      if (duplicate) {
        throw new AppError(`An event named "${body.eventName}" already exists.`, 409, 'DUPLICATE_EVENT');
      }
      event.eventName = body.eventName;
    }

    if (body.description !== undefined) event.description = body.description;
    if (body.price !== undefined) event.price = body.price === null ? undefined : body.price;
    if (body.status !== undefined) event.status = body.status;

    await event.save();

    res.json({
      success: true,
      event: { ...event.toObject(), id: String(event._id) },
    });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Event not found.', 404, 'EVENT_NOT_FOUND');
    }

    const deleted = await Event.findOneAndDelete({ _id: req.params.id, studioId });
    if (!deleted) {
      throw new AppError('Event not found.', 404, 'EVENT_NOT_FOUND');
    }

    await recordActivity({
      studioId,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'event.deleted',
      resourceType: 'Event',
      resourceId: req.params.id,
      details: { eventName: deleted.eventName },
    });

    res.json({ success: true, message: 'Event deleted.' });
  })
);

export default router;
