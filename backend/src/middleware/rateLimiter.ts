import rateLimit from 'express-rate-limit';
import { MongoRateLimitStore } from './MongoRateLimitStore';

function sharedStore(namespace: string): MongoRateLimitStore {
  return new MongoRateLimitStore(namespace);
}

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  store: sharedStore('auth'),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many authentication attempts. Please try again shortly.',
    },
  },
});

export const adminAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  store: sharedStore('admin-auth'),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'ADMIN_RATE_LIMITED',
      message: 'Too many administrator authentication attempts. Temporarily locked.',
    },
  },
});

export const publicLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  store: sharedStore('public'),
  standardHeaders: true,
  legacyHeaders: false,
});

export const publicGalleryWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  store: sharedStore('public-gallery-write'),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'GALLERY_RATE_LIMITED',
      message: 'Too many gallery updates. Please try again shortly.',
    },
  },
});

export const publicGallerySubmitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  store: sharedStore('public-gallery-submit'),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'GALLERY_SUBMIT_RATE_LIMITED',
      message: 'Too many gallery selection submissions. Please try again shortly.',
    },
  },
});

export const publicGalleryUnlockLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  store: sharedStore('public-gallery-unlock'),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'GALLERY_UNLOCK_RATE_LIMITED',
      message: 'Too many gallery unlock attempts. Please try again shortly.',
    },
  },
});

export const subscriptionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  store: sharedStore('subscription'),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'SUBSCRIPTION_RATE_LIMITED',
      message: 'Too many subscription requests. Please try again shortly.',
    },
  },
});

export const storageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 240,
  store: sharedStore('storage'),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'STORAGE_RATE_LIMITED',
      message: 'Too many storage requests. Please try again shortly.',
    },
  },
});

export const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  store: sharedStore('webhook'),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'WEBHOOK_RATE_LIMITED',
      message: 'Webhook rate limit exceeded.',
    },
  },
});
