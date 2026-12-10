import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import healthRoutes from './routes/health.routes';
import authRoutes from './routes/auth.routes';
import dashboardRoutes from './routes/dashboard.routes';
import cloudRoutes from './routes/cloud.routes';
import photosRoutes from './routes/photos.routes';
import galleriesRoutes from './routes/galleries.routes';
import publicGalleriesRoutes from './routes/publicGalleries.routes';
import crmRoutes from './routes/crm.routes';
import eventsRoutes from './routes/events.routes';
import invoicesRoutes from './routes/invoices.routes';
import storageRoutes from './routes/storage.routes';
import transfersRoutes from './routes/transfers.routes';
import publicTransfersRoutes from './routes/publicTransfers.routes';
import flipbooksRoutes from './routes/flipbooks.routes';
import publicFlipbooksRoutes from './routes/publicFlipbooks.routes';
import billingRoutes, { razorpayWebhookHandler } from './routes/billing.routes';
import subscriptionsRoutes, { canonicalRazorpayWebhookHandler } from './routes/subscriptions.routes';
import publicContactRoutes from './routes/publicContact.routes';
import adminRoutes from './routes/admin.routes';
import { webhookLimiter } from './middleware/rateLimiter';

export function createApp(): express.Application {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

const VERCEL_PROJECT_ORIGIN_RE = /^https:\/\/phoenixora-gsy[gq](?:-[a-z0-9-]+)?\.vercel\.app$/i;

function isAllowedCorsOrigin(origin: string): boolean {
  return (
    env.CORS_ORIGINS.includes(origin) ||
    env.ADMIN_ALLOWED_ORIGINS.includes(origin) ||
    VERCEL_PROJECT_ORIGIN_RE.test(origin) ||
    !env.isProd
  );
}

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || isAllowedCorsOrigin(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin ${origin} not allowed by CORS`));
      },
      credentials: true,
    })
  );

  app.use(cookieParser());

  // Razorpay webhooks MUST receive raw Buffer body before express.json()
  app.post(
    '/api/webhooks/razorpay',
    webhookLimiter,
    express.raw({ type: 'application/json' }),
    canonicalRazorpayWebhookHandler
  );
  app.post(
    '/api/billing/webhook/razorpay',
    webhookLimiter,
    express.raw({ type: 'application/json' }),
    razorpayWebhookHandler
  );

  // Skip JSON body parsing on binary local-upload PUT routes
  app.use((req, res, next) => {
    if (
      req.path.startsWith('/api/photos/local-upload/') ||
      req.path.startsWith('/api/transfers/local-upload/')
    ) {
      next();
      return;
    }
    express.json({ limit: '10mb' })(req, res, next);
  });

  app.use(express.urlencoded({ extended: true }));

  // API Routes
  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/cloud', cloudRoutes);
  app.use('/api/photos', photosRoutes);
  app.use('/api/galleries', galleriesRoutes);
  app.use('/api/public/galleries', publicGalleriesRoutes);
  app.use('/api/public', publicContactRoutes);
  app.use('/api/crm', crmRoutes);
  app.use('/api/events', eventsRoutes);
  app.use('/api/invoices', invoicesRoutes);
  app.use('/api/storage', storageRoutes);
  app.use('/api/transfers', transfersRoutes);
  app.use('/api/public/transfers', publicTransfersRoutes);
  app.use('/api/flipbooks', flipbooksRoutes);
  app.use('/api/public/flipbooks', publicFlipbooksRoutes);
  app.use('/api/billing', billingRoutes);
  app.use('/api/subscriptions', subscriptionsRoutes);
  app.use('/api/admin', adminRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
