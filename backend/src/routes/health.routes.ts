import { Router } from 'express';
import mongoose from 'mongoose';
import { env, isR2Configured, isRazorpayConfigured, isS3Configured } from '../config/env';
import { isUsingMemoryDb } from '../config/db';

const router = Router();

router.get('/', (_req, res) => {
  res.json({
    success: true,
    service: 'phoenixora-backend',
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: env.NODE_ENV,
    database: {
      connected: mongoose.connection.readyState === 1,
      mode: isUsingMemoryDb() ? 'mongodb-memory-server' : 'mongodb',
    },
    storage: {
      provider: isS3Configured ? 'aws-s3' : isR2Configured ? 'cloudflare-r2' : 'local-disk-fallback',
    },
    payments: {
      provider: isRazorpayConfigured ? 'razorpay-test-keys' : 'razorpay-local-test-mode',
    },
  });
});

export default router;
