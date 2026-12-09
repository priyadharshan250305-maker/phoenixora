import mongoose from 'mongoose';
import { ActivityLog, Notification, NotificationType } from '../models';

interface LogParams {
  studioId?: mongoose.Types.ObjectId | string;
  userId?: mongoose.Types.ObjectId | string;
  actorSupabaseId?: string;
  actorEmail?: string;
  actorRole?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
}

export async function recordActivity(params: LogParams): Promise<void> {
  try {
    await ActivityLog.create({
      studioId: params.studioId,
      userId: params.userId,
      actorSupabaseId: params.actorSupabaseId,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      details: params.details,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });
  } catch (err) {
    console.error('[ActivityLog] Failed to record activity:', err);
  }
}

interface NotifyParams {
  studioId?: mongoose.Types.ObjectId | string;
  userId?: mongoose.Types.ObjectId | string;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
  metadata?: Record<string, unknown>;
}

export async function createNotification(params: NotifyParams): Promise<void> {
  try {
    await Notification.create({
      studioId: params.studioId,
      userId: params.userId,
      type: params.type,
      title: params.title,
      message: params.message,
      link: params.link,
      metadata: params.metadata,
    });
  } catch (err) {
    console.error('[Notification] Failed to create notification:', err);
  }
}
