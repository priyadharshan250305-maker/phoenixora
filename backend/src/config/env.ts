import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const isProd = process.env.NODE_ENV === 'production';

function requireSecret(name: string, devFallback: string): string {
  const val = process.env[name];
  if (val && val.trim().length > 0) return val.trim();
  if (isProd) {
    throw new Error(`Missing required environment variable in production: ${name}`);
  }
  return devFallback;
}

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '');
}

const frontendUrl = normalizeOrigin(process.env.FRONTEND_URL || 'http://localhost:5173');

export const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  isProd,
  PORT: Number(process.env.PORT || 5000),
  APP_URL: process.env.APP_URL || `http://localhost:${process.env.PORT || 5000}`,
  FRONTEND_URL: frontendUrl,
  CORS_ORIGINS: Array.from(
    new Set([
      frontendUrl,
      ...(process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:5174,http://localhost:3000')
        .split(',')
        .map(normalizeOrigin)
        .filter(Boolean),
    ])
  ),
  ADMIN_ALLOWED_ORIGINS: (
    process.env.ADMIN_ALLOWED_ORIGINS || 'https://admin.phoenixora.com,http://localhost:5174'
  )
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean),

  MONGODB_URI: (process.env.MONGODB_URI || '').trim(),
  SEED_DEMO_DATA: (process.env.SEED_DEMO_DATA || 'false').toLowerCase() === 'true',
  SUPABASE_URL: (process.env.SUPABASE_URL || '').trim(),
  SUPABASE_PUBLISHABLE_KEY: (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ''
  ).trim(),
  SUPABASE_SERVICE_ROLE_KEY: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),

  JWT_ACCESS_SECRET: requireSecret('JWT_ACCESS_SECRET', 'dev-phoenixora-access-secret-32chars'),
  JWT_REFRESH_SECRET: requireSecret('JWT_REFRESH_SECRET', 'dev-phoenixora-refresh-secret-32chars'),
  JWT_ADMIN_SECRET: requireSecret('JWT_ADMIN_SECRET', 'dev-phoenixora-superadmin-secret-48ch'),
  JWT_GALLERY_SECRET: requireSecret('JWT_GALLERY_SECRET', 'dev-phoenixora-gallery-secret-32chars'),
  LOCAL_SIGNING_SECRET: requireSecret('LOCAL_SIGNING_SECRET', 'dev-phoenixora-local-upload-secret-32c'),
  MFA_ENCRYPTION_KEY: requireSecret('MFA_ENCRYPTION_KEY', 'dev-phoenixora-mfa-aes256-key-32ch!'),
  JWT_ACCESS_EXPIRES_IN: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  JWT_REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  ADMIN_SESSION_MINUTES: Number(process.env.ADMIN_SESSION_MINUTES || 15),
  ADMIN_REFRESH_HOURS: Number(process.env.ADMIN_REFRESH_HOURS || 4),

  CF_ACCESS_ENABLED: (process.env.CF_ACCESS_ENABLED || 'false').toLowerCase() === 'true',
  CF_ACCESS_TEAM_DOMAIN: (process.env.CF_ACCESS_TEAM_DOMAIN || '').trim(),
  CF_ACCESS_AUD: (process.env.CF_ACCESS_AUD || '').trim(),
  CF_ACCESS_ALLOWED_EMAILS: (process.env.CF_ACCESS_ALLOWED_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  ADMIN_SEED_TOTP_SECRET: (process.env.ADMIN_SEED_TOTP_SECRET || 'JBSWY3DPEHPK3PXP').trim(),
  ADMIN_SEED_EMAIL: (process.env.ADMIN_SEED_EMAIL || 'admin@phoenixora.io').trim().toLowerCase(),
  ADMIN_SEED_PASSWORD: process.env.ADMIN_SEED_PASSWORD || 'Admin@123456',
  ADMIN_BOOTSTRAP_TOKEN: (process.env.ADMIN_BOOTSTRAP_TOKEN || '').trim(),
  ADMIN_RECOVERY_TOKEN: (process.env.ADMIN_RECOVERY_TOKEN || '').trim(),

  R2_ACCOUNT_ID: (process.env.R2_ACCOUNT_ID || '').trim(),
  R2_ACCESS_KEY_ID: (process.env.R2_ACCESS_KEY_ID || '').trim(),
  R2_SECRET_ACCESS_KEY: (process.env.R2_SECRET_ACCESS_KEY || '').trim(),
  R2_BUCKET_NAME: (process.env.R2_BUCKET_NAME || 'phoenixora-media').trim(),
  R2_PUBLIC_URL: (process.env.R2_PUBLIC_URL || '').trim(),

  AWS_REGION: (process.env.AWS_REGION || 'ap-south-1').trim(),
  AWS_ACCESS_KEY_ID: (process.env.AWS_ACCESS_KEY_ID || '').trim(),
  AWS_SECRET_ACCESS_KEY: (process.env.AWS_SECRET_ACCESS_KEY || '').trim(),
  AWS_S3_BUCKET: (process.env.AWS_S3_BUCKET || '').trim(),

  MAX_FILE_SIZE_BYTES: Number(process.env.MAX_FILE_SIZE_BYTES || 524288000), // 500 MB
  MAX_TRANSFER_FILE_SIZE_BYTES: Number(process.env.MAX_TRANSFER_FILE_SIZE_BYTES || 10737418240), // 10 GB
  LOCAL_STORAGE_DIR: path.resolve(process.cwd(), process.env.LOCAL_STORAGE_DIR || '.local-storage'),

  RAZORPAY_KEY_ID: (process.env.RAZORPAY_KEY_ID || '').trim(),
  RAZORPAY_KEY_SECRET: (process.env.RAZORPAY_KEY_SECRET || '').trim(),
  RAZORPAY_WEBHOOK_SECRET: (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
  RAZORPAY_TEST_FALLBACK_SECRET: 'rzp_test_phoenixora_dev_secret',
  RAZORPAY_PLAN_IDS: {
    starter_monthly: (process.env.RAZORPAY_PLAN_ID_STARTER_MONTHLY || '').trim(),
    starter_annual: (process.env.RAZORPAY_PLAN_ID_STARTER_ANNUAL || '').trim(),
    professional_monthly: (process.env.RAZORPAY_PLAN_ID_PROFESSIONAL_MONTHLY || '').trim(),
    professional_annual: (process.env.RAZORPAY_PLAN_ID_PROFESSIONAL_ANNUAL || '').trim(),
    business_monthly: (process.env.RAZORPAY_PLAN_ID_BUSINESS_MONTHLY || '').trim(),
    business_annual: (process.env.RAZORPAY_PLAN_ID_BUSINESS_ANNUAL || '').trim(),
  },
};

export const isS3Configured = Boolean(
  env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY && env.AWS_S3_BUCKET
);

export const isR2Configured = Boolean(
  env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET_NAME
);

export const isCloudStorageConfigured = isS3Configured || isR2Configured;

export const isRazorpayConfigured = Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
export const isSupabaseConfigured = Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
export const isSupabaseAuthConfigured = Boolean(
  env.SUPABASE_URL && (env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_SERVICE_ROLE_KEY)
);
