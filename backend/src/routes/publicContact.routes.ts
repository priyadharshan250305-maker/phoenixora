import { Router } from 'express';
import { z } from 'zod';
import { ActivityLog, Notification, User } from '../models';
import { asyncHandler } from '../middleware/errorHandler';
import { publicLimiter } from '../middleware/rateLimiter';

const router = Router();

router.post(
  '/contact',
  publicLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().min(2).max(120),
        email: z.string().email(),
        subject: z.string().min(2).max(200).optional(),
        message: z.string().min(5).max(4000),
        studioName: z.string().max(140).optional(),
      })
      .parse(req.body);

    const admin = await User.findOne({ role: 'super_admin' }).lean();
    if (admin) {
      await Notification.create({
        userId: admin._id,
        type: 'contact_inquiry',
        title: `Contact Inquiry from ${body.name}`,
        message: `${body.subject || 'General Inquiry'}: ${body.message.slice(0, 140)}`,
        metadata: body,
      });
    }

    await ActivityLog.create({
      actorEmail: body.email,
      actorRole: 'public',
      action: 'public.contact_submitted',
      resourceType: 'Contact',
      details: { name: body.name, subject: body.subject, studioName: body.studioName },
      ipAddress: req.ip,
    });

    res.status(201).json({
      success: true,
      message: 'Thank you for reaching out! Our team will respond shortly.',
    });
  })
);

export default router;
