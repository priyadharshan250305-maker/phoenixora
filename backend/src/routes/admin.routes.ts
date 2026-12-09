import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env';
import {
  ActivityLog,
  Gallery,
  Payment,
  Photo,
  PlatformInvoice,
  StorageUsage,
  Studio,
  Subscription,
  SystemConfig,
  User,
} from '../models';
import {
  AuthenticatedRequest,
  requireAdminAuth,
  requireRole,
  requireSupabaseAdminAuth,
} from '../middleware/auth';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { adminAuthLimiter, publicLimiter } from '../middleware/rateLimiter';
import { zeroTrustAdminGate } from '../middleware/zeroTrust';
import { CANONICAL_PLANS, PLAN_ORDER, PlanId, getStarterTrialWindow } from '../config/plans';
import {
  ADMIN_REFRESH_COOKIE_NAME,
  clearAdminSessionCookies,
  hashToken,
  issueAdminSession,
  loadUserStudio,
  serializeUserSafe,
  signAdminMfaChallengeToken,
  verifyAdminMfaChallengeToken,
  verifyRefreshToken,
} from '../services/token';
import {
  buildOtpAuthUri,
  decryptMfaSecret,
  encryptMfaSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotpCode,
} from '../services/mfa';
import { recordActivity } from '../services/activity';
import { generatePlatformInvoicePdfBuffer } from '../services/platformInvoicePdf';
import { syncStorageUsageQuota } from '../services/storageUsage';
import { getSupabaseAuthClient, getSupabaseServerClient, isSupabaseServerConfigured } from '../services/supabaseServer';
import {
  getSupabaseAdminAnalyticsReport,
  getSupabaseAdminOverview,
  getSupabaseAdminStorageReport,
  getSupabaseAdminUserDetail,
  isVerifiedRealPayment,
  listSupabaseAdminPayments,
  listSupabaseAdminSessions,
  listSupabaseAdminStudios,
  listSupabaseAdminSubscriptions,
  listSupabaseAdminUsers,
} from '../services/supabaseAdminData';

const router = Router();
router.use(zeroTrustAdminGate);
router.use('/auth', (req, res, next) => {
  if (req.method === 'GET' && req.path === '/me') {
    next();
    return;
  }
  res.status(410).json({
    success: false,
    error: {
      code: 'LEGACY_ADMIN_AUTH_RETIRED',
      message: 'Use Supabase Auth for Super Admin authentication.',
    },
  });
});

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function csvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function resolveDateRange(range: string, fromStr?: string, toStr?: string): { start: Date; end: Date } {
  const end = toStr ? new Date(toStr) : new Date();
  if (Number.isNaN(end.getTime())) throw new AppError('Invalid end date.', 400, 'INVALID_DATE');
  end.setHours(23, 59, 59, 999);

  const start = new Date(end);
  if (range === 'today') {
    start.setHours(0, 0, 0, 0);
  } else if (range === '7d') {
    start.setDate(start.getDate() - 6);
    start.setHours(0, 0, 0, 0);
  } else if (range === '90d') {
    start.setDate(start.getDate() - 89);
    start.setHours(0, 0, 0, 0);
  } else if (range === 'year') {
    start.setMonth(0, 1);
    start.setHours(0, 0, 0, 0);
  } else if (range === 'custom' && fromStr) {
    const customStart = new Date(fromStr);
    if (Number.isNaN(customStart.getTime())) throw new AppError('Invalid start date.', 400, 'INVALID_DATE');
    customStart.setHours(0, 0, 0, 0);
    return { start: customStart, end };
  } else {
    // default 30d
    start.setDate(start.getDate() - 29);
    start.setHours(0, 0, 0, 0);
  }
  return { start, end };
}

function timingSafeTokenMatches(provided: string, configured: string): boolean {
  if (!configured || configured.length < 24) return false;
  const a = Buffer.from(provided.trim(), 'utf8');
  const b = Buffer.from(configured, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ───────────────────── 1. DEDICATED SUPER ADMIN AUTH + MANDATORY MFA ─────────────────────
router.get(
  '/auth/bootstrap-status',
  asyncHandler(async (_req, res) => {
    const [superAdminCount, completedDoc] = await Promise.all([
      User.countDocuments({ role: 'super_admin' }),
      SystemConfig.findOne({ key: 'admin_bootstrap_completed' }).lean(),
    ]);

    const bootstrapAvailable =
      superAdminCount === 0 && !completedDoc && env.ADMIN_BOOTSTRAP_TOKEN.length >= 24;
    const recoveryEnabled = env.ADMIN_RECOVERY_TOKEN.length >= 24;

    res.json({
      success: true,
      bootstrapAvailable,
      recoveryEnabled,
    });
  })
);

router.post(
  '/auth/bootstrap',
  adminAuthLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        setupToken: z.string().min(1),
        name: z.string().trim().min(2).max(120),
        email: z.string().email().toLowerCase(),
        password: z.string().min(12).max(128),
      })
      .parse(req.body);

    if (!timingSafeTokenMatches(body.setupToken, env.ADMIN_BOOTSTRAP_TOKEN)) {
      await recordActivity({
        actorEmail: body.email,
        action: 'admin.bootstrap_denied',
        resourceType: 'Security',
        details: { reason: 'invalid_or_disabled_setup_token' },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new AppError('Invalid or unavailable bootstrap token.', 403, 'BOOTSTRAP_DENIED');
    }

    const [superAdminCount, completedDoc, existingEmail] = await Promise.all([
      User.countDocuments({ role: 'super_admin' }),
      SystemConfig.findOne({ key: 'admin_bootstrap_completed' }).lean(),
      User.findOne({ email: body.email }).select('_id').lean(),
    ]);

    if (superAdminCount > 0 || completedDoc) {
      throw new AppError('One-time owner bootstrap is already completed or disabled.', 409, 'BOOTSTRAP_DISABLED');
    }
    if (existingEmail) {
      throw new AppError('An account with this email already exists.', 409, 'EMAIL_EXISTS');
    }

    // Atomically claim the one-time bootstrap marker before creating the account
    try {
      await SystemConfig.create({
        key: 'admin_bootstrap_completed',
        value: { completed: true, email: body.email, completedAt: new Date().toISOString() },
        description: 'One-time Super Admin owner bootstrap completion marker',
      });
    } catch (err: unknown) {
      const mongoErr = err as { code?: number };
      if (mongoErr?.code === 11000) {
        throw new AppError('One-time owner bootstrap is already completed.', 409, 'BOOTSTRAP_DISABLED');
      }
      throw err;
    }

    let user;
    try {
      const passwordHash = await bcrypt.hash(body.password, 12);
      user = await User.create({
        name: body.name,
        email: body.email,
        passwordHash,
        role: 'super_admin',
        emailVerified: true,
        mfaEnabled: false,
      });
    } catch (err) {
      await SystemConfig.deleteOne({ key: 'admin_bootstrap_completed' }).catch(() => {});
      throw err;
    }

    const secret = generateTotpSecret();
    const challengeToken = signAdminMfaChallengeToken({
      sub: String(user._id),
      purpose: 'admin_mfa_enroll',
      pendingSecretEnc: encryptMfaSecret(secret),
    });

    await recordActivity({
      userId: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'admin.owner_bootstrapped',
      resourceType: 'User',
      resourceId: String(user._id),
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    res.status(201).json({
      success: true,
      mfaEnrollmentRequired: true,
      challengeToken,
      otpauthUrl: buildOtpAuthUri(user.email, secret),
      manualSecret: secret,
    });
  })
);

router.post(
  '/auth/recover',
  adminAuthLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        recoveryToken: z.string().min(1),
        email: z.string().email().toLowerCase(),
        newPassword: z.string().min(12).max(128),
        mfaCode: z.string().min(6).max(24).optional(),
      })
      .parse(req.body);

    if (!timingSafeTokenMatches(body.recoveryToken, env.ADMIN_RECOVERY_TOKEN)) {
      await recordActivity({
        actorEmail: body.email,
        action: 'admin.recovery_denied',
        resourceType: 'Security',
        details: { reason: 'invalid_or_disabled_recovery_token' },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new AppError('Super Admin recovery denied.', 403, 'RECOVERY_DENIED');
    }

    const user = await User.findOne({ email: body.email, role: 'super_admin' });
    if (!user || user.isSuspended) {
      await recordActivity({
        actorEmail: body.email,
        action: 'admin.recovery_denied',
        resourceType: 'Security',
        details: { reason: 'account_unavailable' },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new AppError('Super Admin recovery denied.', 403, 'RECOVERY_DENIED');
    }

    let mfaMethod = 'not_enrolled';
    if (user.mfaEnabled && user.mfaSecretEncrypted) {
      const code = (body.mfaCode || '').trim();
      if (!code) {
        throw new AppError('MFA verification code or recovery code is required.', 401, 'INVALID_MFA_CODE');
      }

      const plainSecret = decryptMfaSecret(user.mfaSecretEncrypted);
      const totpValid = verifyTotpCode(plainSecret, code);
      if (totpValid) {
        mfaMethod = 'totp';
      } else {
        const codeHash = hashRecoveryCode(code);
        const idx = (user.mfaRecoveryCodeHashes || []).indexOf(codeHash);
        if (idx !== -1) {
          user.mfaRecoveryCodeHashes.splice(idx, 1);
          mfaMethod = 'recovery_code';
        } else {
          await recordActivity({
            userId: user._id,
            actorEmail: user.email,
            actorRole: user.role,
            action: 'admin.mfa_failed',
            resourceType: 'User',
            resourceId: String(user._id),
            details: { stage: 'recovery' },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
          });
          throw new AppError('Invalid MFA verification or recovery code.', 401, 'INVALID_MFA_CODE');
        }
      }
    }

    user.passwordHash = await bcrypt.hash(body.newPassword, 12);
    user.refreshTokens = [];
    await user.save();

    clearAdminSessionCookies(res);

    await recordActivity({
      userId: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'admin.password_recovered',
      resourceType: 'User',
      resourceId: String(user._id),
      details: { mfaMethod },
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    res.json({
      success: true,
      message: 'Super Admin password updated. Please sign in with your new password and MFA code.',
    });
  })
);

router.post(
  '/auth/login',
  adminAuthLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        email: z.string().email().toLowerCase(),
        password: z.string().min(1),
      })
      .parse(req.body);

    const user = await User.findOne({ email: body.email });
    if (!user) {
      await recordActivity({
        actorEmail: body.email,
        action: 'admin.login_failed',
        resourceType: 'Security',
        details: { reason: 'unknown_email' },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new AppError('Invalid Super Admin credentials.', 401, 'INVALID_CREDENTIALS');
    }

    const ok = user.passwordHash ? await bcrypt.compare(body.password, user.passwordHash) : false;
    if (!ok) {
      await recordActivity({
        userId: user._id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'admin.login_failed',
        resourceType: 'User',
        resourceId: String(user._id),
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new AppError('Invalid Super Admin credentials.', 401, 'INVALID_CREDENTIALS');
    }

    if (user.role !== 'super_admin') {
      await recordActivity({
        userId: user._id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'admin.unauthorized_login_attempt',
        resourceType: 'User',
        resourceId: String(user._id),
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new AppError('Access denied: Super Admin authorization required.', 403, 'ADMIN_ROLE_REQUIRED');
    }

    if (user.isSuspended) {
      throw new AppError('This Super Admin account is suspended.', 403, 'ACCOUNT_SUSPENDED');
    }

    // Never issue an admin session before MFA is enrolled and verified
    if (!user.mfaEnabled || !user.mfaSecretEncrypted) {
      const secret = generateTotpSecret();
      const challengeToken = signAdminMfaChallengeToken({
        sub: String(user._id),
        purpose: 'admin_mfa_enroll',
        pendingSecretEnc: encryptMfaSecret(secret),
      });
      res.json({
        success: true,
        mfaEnrollmentRequired: true,
        challengeToken,
        otpauthUrl: buildOtpAuthUri(user.email, secret),
        manualSecret: secret,
      });
      return;
    }

    const challengeToken = signAdminMfaChallengeToken({
      sub: String(user._id),
      purpose: 'admin_mfa_challenge',
    });

    res.json({
      success: true,
      mfaRequired: true,
      challengeToken,
    });
  })
);

router.post(
  '/auth/mfa/enroll',
  adminAuthLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        challengeToken: z.string().min(10),
        code: z.string().min(6).max(16),
      })
      .parse(req.body);

    let decoded;
    try {
      decoded = verifyAdminMfaChallengeToken(body.challengeToken);
    } catch {
      throw new AppError('MFA enrollment challenge expired or invalid.', 401, 'MFA_CHALLENGE_INVALID');
    }
    if (decoded.purpose !== 'admin_mfa_enroll' || !decoded.pendingSecretEnc) {
      throw new AppError('Invalid MFA enrollment challenge.', 400, 'MFA_CHALLENGE_INVALID');
    }

    const user = await User.findById(decoded.sub);
    if (!user || user.role !== 'super_admin' || user.isSuspended) {
      throw new AppError('Super Admin account unavailable.', 403, 'FORBIDDEN');
    }

    const plainSecret = decryptMfaSecret(decoded.pendingSecretEnc);
    if (!verifyTotpCode(plainSecret, body.code)) {
      await recordActivity({
        userId: user._id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'admin.mfa_failed',
        resourceType: 'User',
        resourceId: String(user._id),
        details: { stage: 'enrollment' },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new AppError('Invalid 6-digit authenticator code.', 401, 'INVALID_MFA_CODE');
    }

    const { rawCodes, hashes } = generateRecoveryCodes(6);
    user.mfaEnabled = true;
    user.mfaSecretEncrypted = decoded.pendingSecretEnc;
    user.mfaRecoveryCodeHashes = hashes;

    const studio = await loadUserStudio(user);
    await issueAdminSession({ user, req, res });

    await recordActivity({
      userId: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'admin.mfa_enrolled',
      resourceType: 'User',
      resourceId: String(user._id),
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    res.json({
      success: true,
      user: serializeUserSafe(user, studio),
      recoveryCodes: rawCodes,
    });
  })
);

router.post(
  '/auth/mfa/verify',
  adminAuthLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        challengeToken: z.string().min(10),
        code: z.string().min(6).max(24),
      })
      .parse(req.body);

    let decoded;
    try {
      decoded = verifyAdminMfaChallengeToken(body.challengeToken);
    } catch {
      throw new AppError('MFA challenge expired or invalid. Sign in again.', 401, 'MFA_CHALLENGE_INVALID');
    }
    if (decoded.purpose !== 'admin_mfa_challenge') {
      throw new AppError('Invalid MFA challenge type.', 400, 'MFA_CHALLENGE_INVALID');
    }

    const user = await User.findById(decoded.sub);
    if (!user || user.role !== 'super_admin' || user.isSuspended || !user.mfaSecretEncrypted) {
      throw new AppError('Super Admin account unavailable.', 403, 'FORBIDDEN');
    }

    const plainSecret = decryptMfaSecret(user.mfaSecretEncrypted);
    const totpValid = verifyTotpCode(plainSecret, body.code);
    let usedRecovery = false;

    if (!totpValid) {
      const codeHash = hashRecoveryCode(body.code);
      const idx = (user.mfaRecoveryCodeHashes || []).indexOf(codeHash);
      if (idx !== -1) {
        usedRecovery = true;
        user.mfaRecoveryCodeHashes.splice(idx, 1);
      } else {
        await recordActivity({
          userId: user._id,
          actorEmail: user.email,
          actorRole: user.role,
          action: 'admin.mfa_failed',
          resourceType: 'User',
          resourceId: String(user._id),
          details: { stage: 'login' },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
        throw new AppError('Invalid MFA verification code.', 401, 'INVALID_MFA_CODE');
      }
    }

    const studio = await loadUserStudio(user);
    await issueAdminSession({ user, req, res });

    await recordActivity({
      userId: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'admin.login_success',
      resourceType: 'User',
      resourceId: String(user._id),
      details: { mfaMethod: usedRecovery ? 'recovery_code' : 'totp' },
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    res.json({
      success: true,
      user: serializeUserSafe(user, studio),
    });
  })
);

router.post(
  '/auth/refresh',
  adminAuthLimiter,
  asyncHandler(async (req, res) => {
    const rawRefresh = req.cookies?.[ADMIN_REFRESH_COOKIE_NAME] as string | undefined;
    if (!rawRefresh) {
      throw new AppError('Admin refresh cookie missing.', 401, 'ADMIN_REFRESH_MISSING');
    }

    let decoded;
    try {
      decoded = verifyRefreshToken(rawRefresh);
    } catch {
      clearAdminSessionCookies(res);
      throw new AppError('Admin session expired.', 401, 'ADMIN_SESSION_EXPIRED');
    }

    const user = await User.findById(decoded.sub);
    if (!user || user.role !== 'super_admin' || user.isSuspended || !user.mfaEnabled) {
      clearAdminSessionCookies(res);
      throw new AppError('Admin account unavailable.', 403, 'FORBIDDEN');
    }

    const incomingHash = hashToken(rawRefresh);
    const matchIdx = user.refreshTokens.findIndex(
      (t) => t.tokenHash === incomingHash && t.expiresAt > new Date()
    );
    if (matchIdx === -1) {
      user.refreshTokens = user.refreshTokens.filter((t) => t.familyId !== decoded.familyId);
      await user.save();
      clearAdminSessionCookies(res);
      throw new AppError('Admin refresh reuse detected.', 401, 'REFRESH_REUSED');
    }

    user.refreshTokens.splice(matchIdx, 1);
    await issueAdminSession({ user, req, res, existingFamilyId: decoded.familyId });
    const studio = await loadUserStudio(user);

    res.json({
      success: true,
      user: serializeUserSafe(user, studio),
    });
  })
);

router.post(
  '/auth/logout',
  asyncHandler(async (req, res) => {
    const rawRefresh = req.cookies?.[ADMIN_REFRESH_COOKIE_NAME] as string | undefined;
    if (rawRefresh) {
      try {
        const decoded = verifyRefreshToken(rawRefresh);
        const tokenHash = hashToken(rawRefresh);
        const user = await User.findByIdAndUpdate(
          decoded.sub,
          { $pull: { refreshTokens: { tokenHash } } },
          { new: false }
        ).select('email role');
        if (user) {
          await recordActivity({
            userId: user._id,
            actorEmail: user.email,
            actorRole: user.role,
            action: 'admin.logout',
            resourceType: 'Session',
            resourceId: decoded.familyId,
            ipAddress: req.ip,
          });
        }
      } catch {
        // Ignore invalid cookie
      }
    }
    clearAdminSessionCookies(res);
    res.json({ success: true, message: 'Admin session terminated securely.' });
  })
);

router.get(
  '/auth/me',
  requireSupabaseAdminAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const identity = req.adminIdentity!;
    res.json({
      success: true,
      user: {
        id: identity.id,
        name: identity.name,
        email: identity.email,
        role: identity.role,
        isVerified: true,
        isSuspended: false,
      },
    });
  })
);

// All remaining /api/admin/* endpoints require a verified Supabase Super Admin session.
router.use(requireSupabaseAdminAuth, requireRole('super_admin'), publicLimiter);

// ───────────────────── 2. ADMIN DASHBOARD OVERVIEW ─────────────────────
router.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    if (isSupabaseServerConfigured()) {
      const sbOverview = await getSupabaseAdminOverview();
      if (sbOverview) {
        res.json({ success: true, ...sbOverview });
        return;
      }
    }

    const now = new Date();
    const yearStart = new Date(now.getFullYear(), 0, 1);

    const [
      users,
      studios,
      subscriptions,
      storageUsages,
      totalGalleries,
      totalPhotos,
      capturedPayments,
      failedPayments,
      recentPayments,
      paidPlatformInvoices,
    ] = await Promise.all([
      User.find().select('_id isSuspended refreshTokens createdAt').lean(),
      Studio.find().lean(),
      Subscription.find().lean(),
      StorageUsage.find().lean(),
      Gallery.countDocuments(),
      Photo.countDocuments({ uploadStatus: 'completed' }),
      Payment.find({ status: 'captured' }).lean(),
      Payment.find({ status: 'failed' }).lean(),
      Payment.find()
        .populate('studioId', 'name planId')
        .populate('userId', 'name email')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      PlatformInvoice.find({ amountPaid: { $gt: 0 } }).lean(),
    ]);

    const subByStudio = new Map(subscriptions.map((sub) => [String(sub.studioId), sub]));
    const usageByStudio = new Map(storageUsages.map((u) => [String(u.studioId), u]));
    const ownerSuspendedMap = new Map(users.map((u) => [String(u._id), Boolean(u.isSuspended)]));

    const totalUsers = users.length;
    const suspendedUsers = users.filter((u) => u.isSuspended).length;
    const activeUsers = totalUsers - suspendedUsers;
    const activeSessions = users.reduce(
      (sum, u) => sum + (u.refreshTokens || []).filter((t) => new Date(t.expiresAt) > now).length,
      0
    );

    let mrrInr = 0;
    let totalStorageUsedBytes = 0;
    let totalStorageAllocatedBytes = 0;
    let activeStudios = 0;
    let freeSubscriptions = 0;
    let paidSubscriptions = 0;
    let activeStarterPlans = 0;
    let activeProfessionalPlans = 0;
    let activeBusinessPlans = 0;
    let expiredSubscriptions = 0;
    let canceledSubscriptions = 0;

    const planDistribution: Record<PlanId, number> = {
      free: 0,
      starter: 0,
      professional: 0,
      business: 0,
    };

    for (const s of studios) {
      const sub = subByStudio.get(String(s._id));
      const usage = usageByStudio.get(String(s._id));
      const planId = sub?.planId || s.planId;
      const status = sub?.status || s.subscriptionStatus;
      const billingCycle = sub?.billingCycle || s.billingCycle;
      const usedBytes = usage?.usedStorage ?? s.storageUsedBytes ?? 0;
      const quotaBytes = usage?.totalQuota ?? s.storageQuotaBytes ?? 0;
      const ownerSuspended = ownerSuspendedMap.get(String(s.ownerId)) ?? false;

      if (!ownerSuspended && status !== 'expired' && status !== 'canceled') {
        activeStudios++;
      }

      totalStorageUsedBytes += usedBytes;
      totalStorageAllocatedBytes += quotaBytes;
      planDistribution[planId] = (planDistribution[planId] || 0) + 1;

      if (status === 'expired') expiredSubscriptions++;
      if (status === 'canceled') canceledSubscriptions++;

      const isActiveLike = status === 'active' || status === 'trialing' || status === 'grace_period';
      if (isActiveLike) {
        if (planId === 'free') {
          freeSubscriptions++;
        } else {
          paidSubscriptions++;
          if (planId === 'starter') activeStarterPlans++;
          if (planId === 'professional') activeProfessionalPlans++;
          if (planId === 'business') activeBusinessPlans++;

          const plan = CANONICAL_PLANS[planId];
          mrrInr += billingCycle === 'annual' ? Math.round(plan.annualPriceInr / 12) : plan.monthlyPriceInr;
        }
      }
    }

    const failedPaymentsCount = failedPayments.length;
    const failedPaymentsAmountInr = failedPayments.reduce((sum, p) => sum + (p.amount || 0), 0);
    const usedGb = totalStorageUsedBytes / (1024 * 1024 * 1024);
    const monthlyCloudCostEstimateUsd = Number((usedGb * 0.015).toFixed(4));
    const monthlyCloudCostEstimateInr = Number((monthlyCloudCostEstimateUsd * 84).toFixed(2));
    const activeSubscriptions = paidSubscriptions + freeSubscriptions;
    const inactiveStudios = studios.length - activeStudios;
    const totalSubscriptions = Math.max(subscriptions.length, studios.length);

    const recentTransactions = recentPayments.map((p) => {
      const sObj = p.studioId && typeof p.studioId === 'object' ? (p.studioId as unknown as Record<string, unknown>) : null;
      const uObj = p.userId && typeof p.userId === 'object' ? (p.userId as unknown as Record<string, unknown>) : null;
      return {
        ...p,
        id: String(p._id),
        studioName: sObj ? String(sObj.name || '') : '—',
        userEmail: uObj ? String(uObj.email || '') : '—',
        amountInr: p.amount,
        paymentMethod: p.paymentMethod || (p.razorpayPaymentId?.startsWith('manual_') ? 'Authorized Manual' : 'Razorpay'),
      };
    });

    const totalPaymentRev = capturedPayments.reduce((sum, p) => sum + (p.amount || 0), 0);
    const yearlyPaymentRev = capturedPayments
      .filter((p) => new Date(p.verifiedAt || p.createdAt) >= yearStart)
      .reduce((sum, p) => sum + (p.amount || 0), 0);
    const yearlySaasInvoiceRev = paidPlatformInvoices
      .filter((inv) => new Date(inv.paidAt || inv.invoiceDate) >= yearStart)
      .reduce((sum, inv) => sum + (inv.amountPaid || 0), 0);

    // Avoid double-counting manual payments linked to PlatformInvoice if already logged in Payment
    const yearlyRevenueInr = Math.max(yearlyPaymentRev, yearlySaasInvoiceRev) + (yearlyPaymentRev > 0 && yearlySaasInvoiceRev > 0 ? 0 : 0);
    const combinedYearlyRevenue = capturedPayments
      .filter((p) => new Date(p.verifiedAt || p.createdAt) >= yearStart)
      .reduce((sum, p) => sum + (p.amount || 0), 0);

    // Build 6-month revenue series from real Payment records (grouped by month)
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const revenueSeries: Array<{ month: string; mrrInr: number; newSubscribers: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const nextD = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
      const monthPayments = capturedPayments.filter((p) => {
        const dt = new Date(p.verifiedAt || p.createdAt);
        return dt >= d && dt < nextD;
      });
      const newStudios = studios.filter((s) => {
        const dt = new Date(s.createdAt);
        return dt >= d && dt < nextD;
      }).length;
      const rev = monthPayments.reduce((s, p) => s + (p.amount || 0), 0);
      revenueSeries.push({
        month: monthNames[d.getMonth()],
        mrrInr: rev > 0 ? rev : i === 0 ? mrrInr : 0,
        newSubscribers: newStudios,
      });
    }

    const storageByStudio = studios.map((s) => {
      const usage = usageByStudio.get(String(s._id));
      const usedBytes = usage?.usedStorage ?? s.storageUsedBytes ?? 0;
      const reservedBytes = usage?.reservedStorage ?? 0;
      const quotaBytes = usage?.totalQuota ?? s.storageQuotaBytes ?? 0;
      const percentUsed =
        quotaBytes > 0 ? Math.min(100, Number(((usedBytes / quotaBytes) * 100).toFixed(2))) : 0;
      return {
        studioId: String(s._id),
        studioName: s.name,
        name: s.name,
        planId: s.planId,
        usedBytes,
        reservedBytes,
        quotaBytes,
        percentUsed,
      };
    });

    const storageAlerts = storageByStudio
      .filter((s) => s.percentUsed >= 75)
      .map((s) => ({
        studioId: s.studioId,
        studioName: s.studioName,
        planId: s.planId,
        usedBytes: s.usedBytes,
        quotaBytes: Math.max(1, s.quotaBytes),
        percentUsed: Number(s.percentUsed.toFixed(1)),
        severity: s.percentUsed >= 90 ? 'critical' : 'warning',
      }));

    res.json({
      success: true,
      overview: {
        totalUsers,
        activeUsers,
        suspendedUsers,
        totalStudios: studios.length,
        activeStudios,
        inactiveStudios,
        totalSubscriptions,
        activeSessions,
        activeSubscriptions,
        freeSubscriptions,
        paidSubscriptions,
        activeStarterPlans,
        activeProfessionalPlans,
        activeBusinessPlans,
        expiredSubscriptions,
        canceledSubscriptions,
        totalGalleries,
        totalPhotos,
        mrrInr,
        arrInr: mrrInr * 12,
        yearlyRevenueInr: combinedYearlyRevenue || yearlyRevenueInr,
        totalRevenueInr: totalPaymentRev,
        failedPaymentsCount,
        failedPaymentsAmountInr,
        totalStorageUsedBytes,
        totalStorageBytes: totalStorageUsedBytes,
        totalStorageAllocatedBytes,
        monthlyCloudCostEstimateUsd,
        monthlyCloudCostEstimateInr,
        planDistribution,
        revenueSeries,
        storageAlerts,
        storageByStudio,
        recentTransactions,
      },
      storageAlerts,
      storageByStudio,
      recentTransactions,
    });
  })
);

// ───────────────────── 3. USER MANAGEMENT ─────────────────────
router.get(
  '/users',
  asyncHandler(async (req, res) => {
    if (isSupabaseServerConfigured()) {
      const supabaseUsers = await listSupabaseAdminUsers({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        role: typeof req.query.role === 'string' ? req.query.role : undefined,
        planId: typeof req.query.planId === 'string' ? req.query.planId : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        subscriptionStatus:
          typeof req.query.subscriptionStatus === 'string' ? req.query.subscriptionStatus : undefined,
      });
      if (supabaseUsers) {
        res.json({ success: true, users: supabaseUsers });
        return;
      }
    }

    const filter: Record<string, unknown> = {};
    if (req.query.role) filter.role = req.query.role;
    if (req.query.status === 'suspended') filter.isSuspended = true;
    else if (req.query.status === 'active') filter.isSuspended = false;

    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const rx = new RegExp(escapeRegex(req.query.search.trim()), 'i');
      filter.$or = [{ name: rx }, { email: rx }];
    }

    const users = await User.find(filter)
      .select('-passwordHash -refreshTokens -resetPasswordTokenHash -emailVerifyTokenHash')
      .populate('studioId', 'name planId subscriptionStatus billingCycle storageUsedBytes storageQuotaBytes')
      .sort({ createdAt: -1 })
      .lean();

    const planFilter = typeof req.query.planId === 'string' && req.query.planId !== 'all' ? req.query.planId : '';
    const mapped = users
      .map((u) => {
        const studio = u.studioId && typeof u.studioId === 'object' ? (u.studioId as unknown as Record<string, unknown>) : null;
        return {
          ...u,
          id: String(u._id),
          studioName: studio ? String(studio.name || '') : null,
          planId: studio ? (studio.planId as PlanId) : null,
          subscriptionStatus: studio ? String(studio.subscriptionStatus || '') : null,
          accountStatus: u.isSuspended ? 'suspended' : 'active',
          lastActivityAt: u.lastActivityAt || u.lastLoginAt || u.updatedAt,
        };
      })
      .filter((u) => (!planFilter ? true : u.planId === planFilter));

    res.json({ success: true, users: mapped });
  })
);

router.get(
  '/users/:id',
  asyncHandler(async (req, res) => {
    if (isSupabaseServerConfigured() && !mongoose.isValidObjectId(req.params.id)) {
      const detail = await getSupabaseAdminUserDetail(req.params.id);
      if (!detail) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
      res.json({ success: true, ...detail });
      return;
    }
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
    }

    const user = await User.findById(req.params.id)
      .select('-passwordHash -refreshTokens -resetPasswordTokenHash -emailVerifyTokenHash')
      .lean();
    if (!user) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');

    const [studio, payments, logs] = await Promise.all([
      user.studioId ? Studio.findById(user.studioId).lean() : null,
      user.studioId
        ? Payment.find({ studioId: user.studioId }).sort({ createdAt: -1 }).limit(30).lean()
        : Payment.find({ userId: user._id }).sort({ createdAt: -1 }).limit(30).lean(),
      ActivityLog.find({ userId: user._id }).sort({ createdAt: -1 }).limit(30).lean(),
    ]);

    res.json({
      success: true,
      user: {
        ...user,
        id: String(user._id),
        accountStatus: user.isSuspended ? 'suspended' : 'active',
      },
      studio: studio ? { ...studio, id: String(studio._id) } : null,
      subscriptionHistory: payments.map((p) => ({ ...p, id: String(p._id) })),
      recentActivity: logs.map((l) => ({ ...l, id: String(l._id) })),
    });
  })
);

router.patch(
  '/users/:id/suspend',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = z
      .object({
        suspended: z.boolean(),
        reason: z.string().max(300).optional(),
      })
      .parse(req.body);

    if (isSupabaseServerConfigured() && !mongoose.isValidObjectId(req.params.id)) {
      const supabase = getSupabaseServerClient();
      const { data: targetProfile } = await supabase
        .from('profiles')
        .select('id,email,account_role')
        .eq('id', req.params.id)
        .maybeSingle();

      if (!targetProfile) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
      if (
        (targetProfile.email.toLowerCase() === req.adminIdentity!.email.toLowerCase() ||
          targetProfile.account_role === 'super_admin') &&
        body.suspended
      ) {
        throw new AppError('Super Admin cannot be suspended.', 400, 'CANNOT_SUSPEND_SELF');
      }

      const { data: updatedProfile, error: updateErr } = await supabase
        .from('profiles')
        .update({
          is_suspended: body.suspended,
          suspended_reason: body.suspended ? body.reason || 'Suspended by administrator' : null,
        })
        .eq('id', req.params.id)
        .select('id,email,full_name,account_role,is_suspended,suspended_reason')
        .single();

      if (updateErr || !updatedProfile) {
        throw new AppError('Failed to update user status.', 500, 'USER_UPDATE_FAILED');
      }

      await User.findOneAndUpdate(
        { $or: [{ supabaseUserId: req.params.id }, { email: targetProfile.email.toLowerCase() }] },
        {
          isSuspended: body.suspended,
          suspendedReason: body.suspended ? body.reason || 'Suspended by administrator' : undefined,
        }
      );

      await recordActivity({
        actorSupabaseId: req.adminIdentity!.id,
        actorEmail: req.adminIdentity!.email,
        actorRole: req.adminIdentity!.role,
        action: body.suspended ? 'admin.user_suspended' : 'admin.user_reactivated',
        resourceType: 'User',
        resourceId: updatedProfile.id,
        details: { targetEmail: updatedProfile.email, reason: body.reason },
        ipAddress: req.ip,
      });

      res.json({
        success: true,
        user: {
          id: updatedProfile.id,
          name: updatedProfile.full_name || updatedProfile.email,
          email: updatedProfile.email,
          role: updatedProfile.account_role,
          isSuspended: updatedProfile.is_suspended,
        },
      });
      return;
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
    }

    const target = await User.findById(req.params.id).select('email');
    if (!target) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
    if (target.email.toLowerCase() === req.adminIdentity!.email.toLowerCase() && body.suspended) {
      throw new AppError('Super Admin cannot suspend themselves.', 400, 'CANNOT_SUSPEND_SELF');
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      {
        isSuspended: body.suspended,
        suspendedReason: body.suspended ? body.reason || 'Suspended by administrator' : undefined,
        ...(body.suspended ? { refreshTokens: [] } : {}),
      },
      { new: true }
    ).select('-passwordHash -refreshTokens');

    if (!user) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');

    await recordActivity({
      actorSupabaseId: req.adminIdentity!.id,
      actorEmail: req.adminIdentity!.email,
      actorRole: req.adminIdentity!.role,
      action: body.suspended ? 'admin.user_suspended' : 'admin.user_reactivated',
      resourceType: 'User',
      resourceId: String(user._id),
      details: { targetEmail: user.email, reason: body.reason },
      ipAddress: req.ip,
    });

    res.json({ success: true, user: { ...user.toObject(), id: String(user._id) } });
  })
);

router.patch(
  '/users/:id/role',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { role } = z
      .object({
        role: z.enum(['studio_owner', 'studio_team', 'client']),
      })
      .parse(req.body);

    if (isSupabaseServerConfigured() && !mongoose.isValidObjectId(req.params.id)) {
      const supabase = getSupabaseServerClient();
      const { data: targetProfile } = await supabase
        .from('profiles')
        .select('id,email,account_role')
        .eq('id', req.params.id)
        .maybeSingle();

      if (!targetProfile) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
      if (
        targetProfile.email.toLowerCase() === req.adminIdentity!.email.toLowerCase() ||
        targetProfile.account_role === 'super_admin'
      ) {
        throw new AppError(
          'Super Admin profile roles are immutable.',
          400,
          'SUPABASE_ADMIN_PROFILE_IMMUTABLE'
        );
      }

      const { data: updatedProfile, error: updateErr } = await supabase
        .from('profiles')
        .update({ account_role: role })
        .eq('id', req.params.id)
        .select('id,email,full_name,account_role,is_suspended')
        .single();

      if (updateErr || !updatedProfile) {
        throw new AppError('Failed to update user role.', 500, 'USER_UPDATE_FAILED');
      }

      await User.findOneAndUpdate(
        { $or: [{ supabaseUserId: req.params.id }, { email: targetProfile.email.toLowerCase() }] },
        { role }
      );

      if (role === 'studio_owner') {
        const { data: existingStudio } = await supabase
          .from('studios')
          .select('id')
          .eq('owner_id', updatedProfile.id)
          .maybeSingle();

        if (!existingStudio?.id) {
          const baseName = (updatedProfile.full_name || updatedProfile.email.split('@')[0] || 'My')
            .trim()
            .split(' ')[0];
          const studioName = `${baseName}'s Studio`.slice(0, 140);
          const slugBase = studioName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '');
          const studioSlug = `${slugBase || 'studio'}-${updatedProfile.id.slice(0, 8)}`;

          const { trialStart, trialEnd, isExpired } = getStarterTrialWindow(
            (updatedProfile as { created_at?: string }).created_at
          );
          const trialStatus = isExpired ? 'expired' : 'trialing';
          const { data: createdStudio } = await supabase
            .from('studios')
            .insert({
              owner_id: updatedProfile.id,
              name: studioName,
              slug: studioSlug,
              contact_email: updatedProfile.email,
              plan_id: 'starter',
              subscription_status: trialStatus,
              billing_cycle: 'monthly',
              storage_used_bytes: 0,
              storage_quota_bytes: CANONICAL_PLANS.starter.storageQuotaBytes,
              max_galleries: CANONICAL_PLANS.starter.maxGalleries,
            })
            .select('id')
            .single();

          if (createdStudio?.id) {
            const sbUntyped = supabase as unknown as { from: (t: string) => any };
            await sbUntyped.from('studio_members').upsert(
              { studio_id: createdStudio.id, user_id: updatedProfile.id, role: 'owner' },
              { onConflict: 'studio_id,user_id' }
            );
            await sbUntyped.from('subscriptions').upsert(
              {
                studio_id: createdStudio.id,
                plan_id: 'starter',
                status: trialStatus,
                billing_cycle: 'monthly',
                current_period_start: trialStart.toISOString(),
                current_period_end: trialEnd.toISOString(),
              },
              { onConflict: 'studio_id' }
            );
            await sbUntyped.from('storage_usage').upsert(
              {
                studio_id: createdStudio.id,
                total_quota: CANONICAL_PLANS.starter.storageQuotaBytes,
                used_storage: 0,
                reserved_storage: 0,
              },
              { onConflict: 'studio_id' }
            );
          }
        }
      }

      await recordActivity({
        actorSupabaseId: req.adminIdentity!.id,
        actorEmail: req.adminIdentity!.email,
        actorRole: req.adminIdentity!.role,
        action: 'admin.user_role_updated',
        resourceType: 'User',
        resourceId: updatedProfile.id,
        details: { targetEmail: updatedProfile.email, newRole: role },
        ipAddress: req.ip,
      });

      res.json({
        success: true,
        user: {
          id: updatedProfile.id,
          name: updatedProfile.full_name || updatedProfile.email,
          email: updatedProfile.email,
          role: updatedProfile.account_role,
          isSuspended: updatedProfile.is_suspended,
        },
      });
      return;
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
    }

    const target = await User.findById(req.params.id).select('email');
    if (!target) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
    if (target.email.toLowerCase() === req.adminIdentity!.email.toLowerCase()) {
      throw new AppError(
        'Super Admin profile roles are managed by Supabase.',
        400,
        'SUPABASE_ADMIN_PROFILE_IMMUTABLE'
      );
    }

    const user = await User.findByIdAndUpdate(req.params.id, { role }, { new: true }).select(
      '-passwordHash -refreshTokens'
    );
    if (!user) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');

    await recordActivity({
      actorSupabaseId: req.adminIdentity!.id,
      actorEmail: req.adminIdentity!.email,
      actorRole: req.adminIdentity!.role,
      action: 'admin.user_role_updated',
      resourceType: 'User',
      resourceId: String(user._id),
      details: { targetEmail: user.email, newRole: role },
      ipAddress: req.ip,
    });

    res.json({ success: true, user: { ...user.toObject(), id: String(user._id) } });
  })
);

// ───────────────────── 4. STUDIO MANAGEMENT ─────────────────────
router.get(
  '/studios',
  asyncHandler(async (req, res) => {
    if (isSupabaseServerConfigured()) {
      const sbStudios = await listSupabaseAdminStudios({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        planId: typeof req.query.planId === 'string' ? req.query.planId : undefined,
      });
      if (sbStudios) {
        res.json({ success: true, studios: sbStudios });
        return;
      }
    }

    const filter: Record<string, unknown> = {};
    if (req.query.planId && req.query.planId !== 'all') filter.planId = req.query.planId;
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const rx = new RegExp(escapeRegex(req.query.search.trim()), 'i');
      filter.$or = [{ name: rx }, { contactEmail: rx }, { phone: rx }];
    }

    const [studios, galleryCounts, photoCounts] = await Promise.all([
      Studio.find(filter)
        .populate('ownerId', 'name email isSuspended lastLoginAt')
        .sort({ createdAt: -1 })
        .lean(),
      Gallery.aggregate([{ $group: { _id: '$studioId', count: { $sum: 1 } } }]),
      Photo.aggregate([
        { $match: { uploadStatus: 'completed' } },
        { $group: { _id: '$studioId', count: { $sum: 1 }, bytes: { $sum: '$sizeBytes' } } },
      ]),
    ]);

    const galMap = new Map(galleryCounts.map((g) => [String(g._id), g.count as number]));
    const photoMap = new Map(photoCounts.map((p) => [String(p._id), { count: p.count as number, bytes: p.bytes as number }]));

    res.json({
      success: true,
      studios: studios.map((s) => {
        const owner = s.ownerId && typeof s.ownerId === 'object' ? (s.ownerId as unknown as Record<string, unknown>) : null;
        const pStats = photoMap.get(String(s._id));
        return {
          ...s,
          id: String(s._id),
          ownerName: owner ? String(owner.name || '') : '—',
          ownerEmail: owner ? String(owner.email || '') : s.contactEmail || '—',
          ownerSuspended: owner ? Boolean(owner.isSuspended) : false,
          accountStatus: owner?.isSuspended ? 'suspended' : 'active',
          totalGalleries: galMap.get(String(s._id)) || 0,
          totalPhotos: pStats?.count || 0,
          storageUsedBytes: s.storageUsedBytes ?? pStats?.bytes ?? 0,
        };
      }),
    });
  })
);

router.get(
  '/studios/:id',
  asyncHandler(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');
    }

    const studio = await Studio.findById(req.params.id)
      .populate('ownerId', 'name email role isSuspended lastLoginAt createdAt')
      .lean();
    if (!studio) throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');

    const [galleriesCount, photosAgg, teamCount, payments, saasInvoices] = await Promise.all([
      Gallery.countDocuments({ studioId: studio._id }),
      Photo.aggregate([
        { $match: { studioId: studio._id, uploadStatus: 'completed' } },
        { $group: { _id: '$fileType', count: { $sum: 1 }, bytes: { $sum: '$sizeBytes' } } },
      ]),
      User.countDocuments({ studioId: studio._id }),
      Payment.find({ studioId: studio._id }).sort({ createdAt: -1 }).limit(20).lean(),
      PlatformInvoice.find({ studioId: studio._id }).sort({ invoiceDate: -1 }).limit(20).lean(),
    ]);

    res.json({
      success: true,
      studio: {
        ...studio,
        id: String(studio._id),
        galleriesCount,
        teamCount,
        photoBreakdown: photosAgg,
      },
      payments: payments.map((p) => ({ ...p, id: String(p._id) })),
      saasInvoices: saasInvoices.map((inv) => ({ ...inv, id: String(inv._id) })),
    });
  })
);

// ───────────────────── 5. ACTIVE SESSION MONITORING ─────────────────────
router.get(
  '/sessions',
  asyncHandler(async (_req, res) => {
    if (isSupabaseServerConfigured()) {
      const sbSessions = await listSupabaseAdminSessions();
      if (sbSessions) {
        res.json({ success: true, sessions: sbSessions });
        return;
      }
    }

    const now = new Date();
    const users = await User.find({
      'refreshTokens.0': { $exists: true },
      role: { $ne: 'super_admin' },
    })
      .select('name email role studioId isSuspended refreshTokens lastLoginAt lastActivityAt')
      .populate('studioId', 'name')
      .lean();

    const sessions: Array<{
      sessionId: string;
      userId: string;
      userName: string;
      userEmail: string;
      role: string;
      studioName: string;
      loginAt: Date;
      lastActivity: Date;
      expiresAt: Date;
      deviceType: string;
      browser: string;
      ipAddress?: string;
      status: 'active';
    }> = [];

    for (const u of users) {
      const studio = u.studioId && typeof u.studioId === 'object' ? (u.studioId as unknown as Record<string, unknown>) : null;
      const studioName = studio ? String(studio.name || '—') : u.role === 'super_admin' ? 'PHOENIXORA Platform' : '—';

      for (const rt of u.refreshTokens || []) {
        if (new Date(rt.expiresAt) <= now) continue;
        sessions.push({
          sessionId: rt.familyId,
          userId: String(u._id),
          userName: u.name,
          userEmail: u.email,
          role: u.role,
          studioName,
          loginAt: rt.createdAt,
          lastActivity: rt.lastActiveAt || rt.createdAt,
          expiresAt: rt.expiresAt,
          deviceType: rt.deviceType || 'Desktop',
          browser: rt.browser || 'Browser',
          ipAddress: rt.ipAddress,
          status: 'active',
        });
      }
    }

    sessions.sort((a, b) => new Date(b.lastActivity).getTime() - new Date(a.lastActivity).getTime());
    res.json({ success: true, sessions });
  })
);

router.delete(
  '/sessions/:userId/:sessionId',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!mongoose.isValidObjectId(req.params.userId)) {
      throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
    }

    const user = await User.findByIdAndUpdate(
      req.params.userId,
      { $pull: { refreshTokens: { familyId: req.params.sessionId } } },
      { new: true }
    ).select('email');

    if (!user) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');

    await recordActivity({
      actorSupabaseId: req.adminIdentity!.id,
      actorEmail: req.adminIdentity!.email,
      actorRole: req.adminIdentity!.role,
      action: 'admin.session_revoked',
      resourceType: 'Session',
      resourceId: req.params.sessionId,
      details: { targetUserId: req.params.userId, targetEmail: user.email },
      ipAddress: req.ip,
    });

    res.json({ success: true, message: 'Session revoked immediately.' });
  })
);

// ───────────────────── 6. SUBSCRIPTION MANAGEMENT ─────────────────────
router.get(
  '/subscriptions',
  asyncHandler(async (req, res) => {
    if (isSupabaseServerConfigured()) {
      const sbSubs = await listSupabaseAdminSubscriptions({
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        planId: typeof req.query.planId === 'string' ? req.query.planId : undefined,
      });
      if (sbSubs) {
        res.json({ success: true, subscriptions: sbSubs });
        return;
      }
    }

    const [studios, latestPayments] = await Promise.all([
      Studio.find().populate('ownerId', 'name email isSuspended').sort({ updatedAt: -1 }).lean(),
      Payment.find({ type: 'subscription' }).sort({ createdAt: -1 }).lean(),
    ]);

    const latestPayByStudio = new Map<string, (typeof latestPayments)[number]>();
    for (const p of latestPayments) {
      const sid = String(p.studioId);
      if (!latestPayByStudio.has(sid)) latestPayByStudio.set(sid, p);
    }

    res.json({
      success: true,
      subscriptions: studios.map((s) => {
        const owner = s.ownerId && typeof s.ownerId === 'object' ? (s.ownerId as unknown as Record<string, unknown>) : null;
        const latestPay = latestPayByStudio.get(String(s._id));
        return {
          ...s,
          id: String(s._id),
          studioName: s.name,
          userEmail: owner ? String(owner.email || '') : s.contactEmail || '',
          ownerName: owner ? String(owner.name || '') : '',
          paymentStatus: latestPay?.status || (s.planId === 'free' ? 'free' : 'unpaid'),
          renewalDate: s.cancelAtPeriodEnd ? null : s.currentPeriodEnd || null,
        };
      }),
    });
  })
);

router.get(
  '/subscriptions/:id/history',
  asyncHandler(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');
    }
    const [payments, logs] = await Promise.all([
      Payment.find({ studioId: req.params.id, type: 'subscription' }).sort({ createdAt: -1 }).lean(),
      ActivityLog.find({
        studioId: req.params.id,
        action: { $regex: /^(subscription|admin\.subscription)/ },
      })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
    ]);

    res.json({
      success: true,
      payments: payments.map((p) => ({ ...p, id: String(p._id) })),
      renewalHistory: logs.map((l) => ({ ...l, id: String(l._id) })),
    });
  })
);

router.patch(
  '/subscriptions/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');
    }

    const body = z
      .object({
        planId: z.enum(['free', 'starter', 'professional', 'business']).optional(),
        billingCycle: z.enum(['monthly', 'annual']).optional(),
        subscriptionStatus: z.enum(['active', 'trialing', 'past_due', 'grace_period', 'canceled', 'expired']).optional(),
        storageQuotaBytes: z.number().int().positive().optional(),
        maxGalleries: z.number().int().min(-1).optional(),
        authorizedOverride: z.boolean().optional(),
        reason: z.string().max(300).optional(),
      })
      .parse(req.body);

    const studio = await Studio.findById(req.params.id);
    if (!studio) throw new AppError('Studio subscription not found.', 404, 'STUDIO_NOT_FOUND');

    if (body.planId) {
      const plan = CANONICAL_PLANS[body.planId];
      studio.planId = body.planId;
      studio.storageQuotaBytes = body.storageQuotaBytes ?? plan.storageQuotaBytes;
      studio.maxGalleries = body.maxGalleries ?? plan.maxGalleries;
      studio.whiteLabelEnabled = plan.capabilities.whiteLabelGalleries;
    } else {
      if (body.storageQuotaBytes !== undefined) studio.storageQuotaBytes = body.storageQuotaBytes;
      if (body.maxGalleries !== undefined) studio.maxGalleries = body.maxGalleries;
    }
    if (body.billingCycle) studio.billingCycle = body.billingCycle;
    if (body.subscriptionStatus) studio.subscriptionStatus = body.subscriptionStatus;

    await studio.save();

    await Subscription.findOneAndUpdate(
      { studioId: studio._id },
      {
        $set: {
          planId: studio.planId,
          billingCycle: studio.billingCycle,
          status: studio.subscriptionStatus,
        },
      },
      { upsert: true }
    );
    await syncStorageUsageQuota(studio._id, studio.storageQuotaBytes);

    await recordActivity({
      studioId: studio._id,
      actorSupabaseId: req.adminIdentity!.id,
      actorEmail: req.adminIdentity!.email,
      actorRole: req.adminIdentity!.role,
      action: 'admin.subscription_updated',
      resourceType: 'Studio',
      resourceId: String(studio._id),
      details: body,
      ipAddress: req.ip,
    });

    res.json({ success: true, subscription: { ...studio.toObject(), id: String(studio._id) } });
  })
);

router.post(
  '/subscriptions/:id/extend',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');
    }
    const { days, reason } = z
      .object({
        days: z.number().int().min(1).max(730),
        reason: z.string().max(300).optional(),
      })
      .parse(req.body);

    const studio = await Studio.findById(req.params.id);
    if (!studio) throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');

    const baseDate =
      studio.currentPeriodEnd && studio.currentPeriodEnd > new Date() ? studio.currentPeriodEnd : new Date();
    const newEnd = new Date(baseDate.getTime() + days * 24 * 60 * 60 * 1000);

    studio.currentPeriodEnd = newEnd;
    studio.subscriptionStatus = 'active';
    studio.cancelAtPeriodEnd = false;
    studio.gracePeriodEnd = undefined;
    await studio.save();

    await Subscription.findOneAndUpdate(
      { studioId: studio._id },
      {
        $set: { currentPeriodEnd: newEnd, status: 'active', cancelAtPeriodEnd: false },
        $unset: { gracePeriodEnd: '' },
      },
      { upsert: true }
    );

    await Subscription.findOneAndUpdate(
      { studioId: studio._id },
      {
        $set: {
          planId: studio.planId,
          billingCycle: studio.billingCycle,
          status: studio.subscriptionStatus,
        },
      },
      { upsert: true }
    );
    await syncStorageUsageQuota(studio._id, studio.storageQuotaBytes);

    await recordActivity({
      studioId: studio._id,
      actorSupabaseId: req.adminIdentity!.id,
      actorEmail: req.adminIdentity!.email,
      actorRole: req.adminIdentity!.role,
      action: 'admin.subscription_extended',
      resourceType: 'Studio',
      resourceId: String(studio._id),
      details: { days, newPeriodEnd: newEnd.toISOString(), reason },
      ipAddress: req.ip,
    });

    res.json({ success: true, subscription: { ...studio.toObject(), id: String(studio._id) } });
  })
);

router.post(
  '/subscriptions/:id/cancel',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');
    }
    const studio = await Studio.findById(req.params.id);
    if (!studio) throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');

    studio.subscriptionStatus = 'canceled';
    studio.cancelAtPeriodEnd = true;
    studio.canceledAt = new Date();
    await studio.save();

    await Subscription.findOneAndUpdate(
      { studioId: studio._id },
      {
        $set: {
          status: 'canceled',
          cancelAtPeriodEnd: true,
          canceledAt: studio.canceledAt,
        },
      },
      { upsert: true }
    );

    await Subscription.findOneAndUpdate(
      { studioId: studio._id },
      {
        $set: {
          planId: studio.planId,
          billingCycle: studio.billingCycle,
          status: studio.subscriptionStatus,
        },
      },
      { upsert: true }
    );
    await syncStorageUsageQuota(studio._id, studio.storageQuotaBytes);

    await recordActivity({
      studioId: studio._id,
      actorSupabaseId: req.adminIdentity!.id,
      actorEmail: req.adminIdentity!.email,
      actorRole: req.adminIdentity!.role,
      action: 'admin.subscription_canceled',
      resourceType: 'Studio',
      resourceId: String(studio._id),
      details: { planId: studio.planId },
      ipAddress: req.ip,
    });

    res.json({ success: true, subscription: { ...studio.toObject(), id: String(studio._id) } });
  })
);

// ───────────────────── 7. PAYMENTS & VERIFIED REVENUE ─────────────────────
router.get(
  '/payments',
  asyncHandler(async (req, res) => {
    if (isSupabaseServerConfigured()) {
      const sbPayments = await listSupabaseAdminPayments();
      if (sbPayments) {
        const now = new Date();
        const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
        const yearStart = new Date(now.getFullYear(), 0, 1);

        let successfulCount = 0;
        let failedCount = 0;
        let pendingCount = 0;
        let refundedCount = 0;
        let dailyRevenueInr = 0;
        let monthlyRevenueInr = 0;
        let yearlyRevenueInr = 0;

        for (const p of sbPayments) {
          const isReal = isVerifiedRealPayment({
            status: p.status,
            verified_at: p.paidAt,
            amount: p.amountInr,
            provider_payment_id: p.razorpayPaymentId,
            provider_order_id: p.razorpayOrderId,
          });
          if (p.status === 'captured') {
            successfulCount++;
            if (isReal && p.paidAt) {
              const dt = new Date(String(p.paidAt));
              if (dt >= dayStart) dailyRevenueInr += p.amountInr || 0;
              if (dt >= monthStart) monthlyRevenueInr += p.amountInr || 0;
              if (dt >= yearStart) yearlyRevenueInr += p.amountInr || 0;
            }
          } else if (p.status === 'failed') {
            failedCount++;
          } else if (p.status === 'refunded') {
            refundedCount++;
          } else {
            pendingCount++;
          }
        }

        const statusFilter = typeof req.query.status === 'string' && req.query.status !== 'all' ? req.query.status : '';
        const filtered = statusFilter ? sbPayments.filter((p) => p.status === statusFilter) : sbPayments;

        res.json({
          success: true,
          summary: {
            successfulCount,
            failedCount,
            pendingCount,
            refundedCount,
            dailyRevenueInr,
            monthlyRevenueInr,
            yearlyRevenueInr,
          },
          payments: filtered.map((p) => ({
            ...p,
            gatewayReference: p.razorpayPaymentId || p.razorpayOrderId || p.razorpaySubscriptionId || '—',
            verified: Boolean(p.paidAt),
          })),
        });
        return;
      }
    }

    const filter: Record<string, unknown> = {};
    if (req.query.status && req.query.status !== 'all') filter.status = req.query.status;

    const payments = await Payment.find(filter)
      .populate('studioId', 'name planId')
      .populate('userId', 'name email')
      .sort({ createdAt: -1 })
      .limit(250)
      .lean();

    const allPayments = await Payment.find().lean();
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const yearStart = new Date(now.getFullYear(), 0, 1);

    let successfulCount = 0;
    let failedCount = 0;
    let pendingCount = 0;
    let refundedCount = 0;
    let dailyRevenueInr = 0;
    let monthlyRevenueInr = 0;
    let yearlyRevenueInr = 0;

    for (const p of allPayments) {
      if (p.status === 'captured') {
        successfulCount++;
        // Only count verified payments toward revenue
        if (p.verifiedAt) {
          const dt = new Date(p.verifiedAt);
          if (dt >= dayStart) dailyRevenueInr += p.amount || 0;
          if (dt >= monthStart) monthlyRevenueInr += p.amount || 0;
          if (dt >= yearStart) yearlyRevenueInr += p.amount || 0;
        }
      } else if (p.status === 'failed') {
        failedCount++;
      } else if (p.status === 'refunded') {
        refundedCount++;
      } else {
        pendingCount++;
      }
    }

    res.json({
      success: true,
      summary: {
        successfulCount,
        failedCount,
        pendingCount,
        refundedCount,
        dailyRevenueInr,
        monthlyRevenueInr,
        yearlyRevenueInr,
      },
      payments: payments.map((p) => {
        const sObj = p.studioId && typeof p.studioId === 'object' ? (p.studioId as unknown as Record<string, unknown>) : null;
        const uObj = p.userId && typeof p.userId === 'object' ? (p.userId as unknown as Record<string, unknown>) : null;
        return {
          ...p,
          id: String(p._id),
          studioName: sObj ? String(sObj.name || '') : '—',
          userEmail: uObj ? String(uObj.email || '') : '—',
          amountInr: p.amount,
          paymentMethod: p.razorpayPaymentId?.startsWith('manual_') ? 'Authorized Manual' : 'Razorpay',
          gatewayReference: p.razorpayPaymentId || p.razorpayOrderId || p.razorpaySubscriptionId || '—',
          verified: Boolean(p.verifiedAt),
        };
      }),
    });
  })
);

// ───────────────────── 8. SAAS BILLING & INVOICE MANAGEMENT ─────────────────────
async function getBillingSettings() {
  const doc = await SystemConfig.findOne({ key: 'saas_billing_settings' }).lean();
  const val = (doc?.value as Record<string, unknown> | undefined) || {};
  return {
    companyName: String(val.companyName || 'PHOENIXORA'),
    address: String(val.address || ''),
    gstRegistered: Boolean(val.gstRegistered ?? false),
    gstin: String(val.gstin || ''),
    defaultTaxRate: Number(val.defaultTaxRate ?? 0),
    email: String(val.email || 'billing@phoenixora.io'),
    phone: String(val.phone || ''),
    invoicePrefix: String(val.invoicePrefix || 'PHX-SAAS-'),
    nextSeq: Number(val.nextSeq || 1),
  };
}

router.get(
  '/billing/next-number',
  asyncHandler(async (_req, res) => {
    const settings = await getBillingSettings();
    const nextInvoiceNumber = `${settings.invoicePrefix}${String(settings.nextSeq).padStart(4, '0')}`;
    res.json({
      success: true,
      nextInvoiceNumber,
      settings,
    });
  })
);

router.patch(
  '/billing/settings',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = z
      .object({
        companyName: z.string().min(1).max(160).optional(),
        address: z.string().max(400).optional(),
        gstRegistered: z.boolean().optional(),
        gstin: z.string().max(25).optional(),
        defaultTaxRate: z.number().min(0).max(100).optional(),
        email: z.string().max(160).optional(),
        phone: z.string().max(60).optional(),
        invoicePrefix: z.string().min(2).max(20).optional(),
        nextSeq: z.number().int().min(1).optional(),
      })
      .parse(req.body);

    const current = await getBillingSettings();
    const updatedValue = {
      ...current,
      ...body,
      // Never assume GST registration if not registered
      gstin: body.gstRegistered === false ? '' : body.gstin !== undefined ? body.gstin : current.gstin,
      defaultTaxRate:
        body.gstRegistered === false
          ? 0
          : body.defaultTaxRate !== undefined
            ? body.defaultTaxRate
            : current.defaultTaxRate,
    };

    await SystemConfig.findOneAndUpdate(
      { key: 'saas_billing_settings' },
      { value: updatedValue, updatedBySupabaseId: req.adminIdentity!.id },
      { upsert: true, new: true }
    );

    await recordActivity({
      actorSupabaseId: req.adminIdentity!.id,
      actorEmail: req.adminIdentity!.email,
      actorRole: req.adminIdentity!.role,
      action: 'admin.billing_settings_updated',
      resourceType: 'SystemConfig',
      resourceId: 'saas_billing_settings',
      details: updatedValue,
      ipAddress: req.ip,
    });

    res.json({ success: true, settings: updatedValue });
  })
);

router.get(
  '/billing/invoices',
  asyncHandler(async (req, res) => {
    const filter: Record<string, unknown> = {};
    if (req.query.status && req.query.status !== 'all') {
      filter.paymentStatus = req.query.status;
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const rx = new RegExp(escapeRegex(req.query.search.trim()), 'i');
      filter.$or = [
        { invoiceNumber: rx },
        { 'customerDetails.studioName': rx },
        { 'customerDetails.email': rx },
      ];
    }

    const invoices = await PlatformInvoice.find(filter).sort({ invoiceDate: -1, createdAt: -1 }).lean();
    const now = new Date();
    const enriched = invoices.map((inv) => {
      const isOverdue =
        inv.paymentStatus !== 'paid' && inv.dueDate && new Date(inv.dueDate) < now ? 'overdue' : inv.paymentStatus;
      return {
        ...inv,
        id: String(inv._id),
        paymentStatus: isOverdue,
      };
    });

    res.json({
      success: true,
      invoices: enriched,
      summary: {
        totalCount: enriched.length,
        totalBilledInr: enriched.reduce((s, i) => s + (i.totalAmount || 0), 0),
        totalCollectedInr: enriched.reduce((s, i) => s + (i.amountPaid || 0), 0),
        unpaidCount: enriched.filter((i) => i.paymentStatus === 'unpaid' || i.paymentStatus === 'partially_paid').length,
        overdueCount: enriched.filter((i) => i.paymentStatus === 'overdue').length,
      },
    });
  })
);

router.post(
  '/billing/invoices',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = z
      .object({
        studioId: z.string().optional().nullable(),
        businessDetails: z.object({
          companyName: z.string().min(1).max(160),
          address: z.string().max(400).optional().default(''),
          gstin: z.string().max(25).optional().default(''),
          email: z.string().max(160).optional().default(''),
          phone: z.string().max(60).optional().default(''),
        }),
        customerDetails: z.object({
          studioName: z.string().min(1).max(160),
          ownerName: z.string().max(140).optional().default(''),
          email: z.string().email(),
          billingAddress: z.string().max(400).optional().default(''),
          gstin: z.string().max(25).optional().default(''),
        }),
        invoiceDate: z.string().optional(),
        dueDate: z.string().optional().nullable(),
        planId: z.enum(['free', 'starter', 'professional', 'business']),
        billingCycle: z.enum(['monthly', 'annual']).default('monthly'),
        subscriptionPeriod: z.string().max(120).optional().default(''),
        planAmount: z.number().min(0),
        discount: z.number().min(0).optional().default(0),
        taxRate: z.number().min(0).max(100).optional().default(0),
        amountPaid: z.number().min(0).optional().default(0),
        paymentMethod: z.string().max(80).optional(),
        paymentReference: z.string().max(120).optional(),
        notes: z.string().max(2000).optional().default(''),
      })
      .parse(req.body);

    const taxableAmount = Math.max(0, Number((body.planAmount - body.discount).toFixed(2)));
    // Only apply GST tax if business has GSTIN or explicit taxRate > 0 (never invent GSTIN)
    const effectiveTaxRate = Number(body.taxRate || 0);
    const taxAmount = Number(((taxableAmount * effectiveTaxRate) / 100).toFixed(2));
    const totalAmount = Number((taxableAmount + taxAmount).toFixed(2));

    if (body.amountPaid > totalAmount) {
      throw new AppError('Amount paid cannot exceed total amount.', 400, 'INVALID_AMOUNT_PAID');
    }

    const balanceDue = Number((totalAmount - body.amountPaid).toFixed(2));
    const paymentStatus =
      balanceDue === 0 && totalAmount > 0
        ? 'paid'
        : body.amountPaid > 0 && balanceDue > 0
          ? 'partially_paid'
          : 'unpaid';

    // Atomic sequence increment on SystemConfig
    const settingsDoc = await SystemConfig.findOneAndUpdate(
      { key: 'saas_billing_settings' },
      {
        $inc: { 'value.nextSeq': 1 },
        $setOnInsert: { description: 'PHOENIXORA SaaS billing profile & invoice numbering settings' },
      },
      { upsert: true, new: false }
    ).lean();

    const prevVal = (settingsDoc?.value as Record<string, unknown> | undefined) || {};
    const prefix = String(prevVal.invoicePrefix || 'PHX-SAAS-');
    const seqNum = Number(prevVal.nextSeq || 1);
    const invoiceNumber = `${prefix}${String(seqNum).padStart(4, '0')}`;

    const invoice = await PlatformInvoice.create({
      invoiceNumber,
      studioId: body.studioId && mongoose.isValidObjectId(body.studioId) ? body.studioId : undefined,
      businessDetails: body.businessDetails,
      customerDetails: body.customerDetails,
      invoiceDate: body.invoiceDate ? new Date(body.invoiceDate) : new Date(),
      dueDate: body.dueDate ? new Date(body.dueDate) : undefined,
      planId: body.planId,
      billingCycle: body.billingCycle,
      subscriptionPeriod: body.subscriptionPeriod,
      planAmount: body.planAmount,
      discount: body.discount,
      taxRate: effectiveTaxRate,
      taxAmount,
      totalAmount,
      amountPaid: body.amountPaid,
      balanceDue,
      currency: 'INR',
      paymentStatus,
      paymentMethod: body.paymentMethod,
      paymentReference: body.paymentReference,
      paidAt: paymentStatus === 'paid' ? new Date() : undefined,
      notes: body.notes,
      createdBySupabaseId: req.adminIdentity!.id,
    });

    await recordActivity({
      studioId: invoice.studioId,
      actorSupabaseId: req.adminIdentity!.id,
      actorEmail: req.adminIdentity!.email,
      actorRole: req.adminIdentity!.role,
      action: 'admin.saas_invoice_created',
      resourceType: 'PlatformInvoice',
      resourceId: String(invoice._id),
      details: { invoiceNumber, totalAmount, paymentStatus },
      ipAddress: req.ip,
    });

    res.status(201).json({ success: true, invoice: { ...invoice.toObject(), id: String(invoice._id) } });
  })
);

router.post(
  '/billing/invoices/:id/record-payment',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');
    }

    const body = z
      .object({
        amount: z.number().positive(),
        paymentMethod: z.string().min(1).max(80).default('Bank Transfer / Manual'),
        paymentReference: z.string().max(120).optional(),
        notes: z.string().max(500).optional(),
      })
      .parse(req.body);

    const invoice = await PlatformInvoice.findById(req.params.id);
    if (!invoice) throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');

    const newPaid = Number((invoice.amountPaid + body.amount).toFixed(2));
    if (newPaid > invoice.totalAmount) {
      throw new AppError(
        `Payment exceeds remaining balance due (${invoice.balanceDue}).`,
        400,
        'PAYMENT_EXCEEDS_BALANCE'
      );
    }

    invoice.amountPaid = newPaid;
    invoice.balanceDue = Number((invoice.totalAmount - newPaid).toFixed(2));
    invoice.paymentStatus = invoice.balanceDue === 0 ? 'paid' : 'partially_paid';
    invoice.paymentMethod = body.paymentMethod;
    if (body.paymentReference) invoice.paymentReference = body.paymentReference;
    if (invoice.balanceDue === 0) invoice.paidAt = new Date();
    if (body.notes) invoice.notes = [invoice.notes, body.notes].filter(Boolean).join('\n');
    await invoice.save();

    if (invoice.studioId) {
      await Payment.create({
        studioId: invoice.studioId,
        actorSupabaseId: req.adminIdentity!.id,
        type: 'subscription',
        planId: invoice.planId,
        billingCycle: invoice.billingCycle,
        amount: body.amount,
        currency: 'INR',
        status: 'captured',
        razorpayPaymentId: body.paymentReference || `manual_${invoice.invoiceNumber}_${Date.now()}`,
        verifiedAt: new Date(),
      });
    }

    await recordActivity({
      studioId: invoice.studioId,
      actorSupabaseId: req.adminIdentity!.id,
      actorEmail: req.adminIdentity!.email,
      actorRole: req.adminIdentity!.role,
      action: 'admin.manual_payment_recorded',
      resourceType: 'PlatformInvoice',
      resourceId: String(invoice._id),
      details: { invoiceNumber: invoice.invoiceNumber, amount: body.amount, method: body.paymentMethod },
      ipAddress: req.ip,
    });

    res.json({ success: true, invoice: { ...invoice.toObject(), id: String(invoice._id) } });
  })
);

// PDF generation NEVER marks an invoice as paid
router.get(
  '/billing/invoices/:id/pdf',
  asyncHandler(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');
    }
    const invoice = await PlatformInvoice.findById(req.params.id);
    if (!invoice) throw new AppError('Invoice not found.', 404, 'INVOICE_NOT_FOUND');

    const pdf = await generatePlatformInvoicePdfBuffer(invoice);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.pdf"`);
    res.setHeader('Content-Length', String(pdf.length));
    res.send(pdf);
  })
);

router.get(
  '/billing/export',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const invoices = await PlatformInvoice.find().sort({ invoiceDate: -1 }).lean();
    const header = [
      'Invoice Number',
      'Invoice Date',
      'Studio Name',
      'Customer Email',
      'Plan',
      'Cycle',
      'Plan Amount',
      'Discount',
      'Tax Rate %',
      'Tax Amount',
      'Total Amount',
      'Amount Paid',
      'Balance Due',
      'Payment Status',
    ];
    const rows = invoices.map((i) =>
      [
        i.invoiceNumber,
        new Date(i.invoiceDate).toISOString().slice(0, 10),
        i.customerDetails.studioName,
        i.customerDetails.email,
        i.planId,
        i.billingCycle,
        i.planAmount,
        i.discount,
        i.taxRate,
        i.taxAmount,
        i.totalAmount,
        i.amountPaid,
        i.balanceDue,
        i.paymentStatus,
      ]
        .map(csvCell)
        .join(',')
    );

    await recordActivity({
      actorSupabaseId: req.adminIdentity!.id,
      actorEmail: req.adminIdentity!.email,
      actorRole: req.adminIdentity!.role,
      action: 'admin.billing_report_exported',
      resourceType: 'PlatformInvoice',
      ipAddress: req.ip,
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="phoenixora-saas-billing.csv"');
    res.send([header.join(','), ...rows].join('\n'));
  })
);

// ───────────────────── 9. STORAGE MONITORING ─────────────────────
router.get(
  '/storage',
  asyncHandler(async (_req, res) => {
    if (isSupabaseServerConfigured()) {
      const sbStorage = await getSupabaseAdminStorageReport();
      if (sbStorage) {
        res.json({ success: true, ...sbStorage });
        return;
      }
    }

    const now = new Date();
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const [studios, storageUsages, photoCountsByStudio, monthlyPhotos] = await Promise.all([
      Studio.find().populate('ownerId', 'name email').lean(),
      StorageUsage.find().lean(),
      Photo.aggregate([
        { $match: { uploadStatus: 'completed' } },
        { $group: { _id: '$studioId', photoCount: { $sum: 1 }, bytes: { $sum: '$sizeBytes' } } },
      ]),
      Photo.aggregate([
        { $match: { uploadStatus: 'completed', createdAt: { $gte: sixMonthsAgo } } },
        {
          $group: {
            _id: { year: { $year: '$createdAt' }, month: { $month: '$createdAt' } },
            bytes: { $sum: '$sizeBytes' },
            count: { $sum: 1 },
          },
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } },
      ]),
    ]);

    const usageMap = new Map(storageUsages.map((u) => [String(u.studioId), u]));
    const photoMap = new Map(
      photoCountsByStudio.map((p) => [String(p._id), { count: p.photoCount as number, bytes: p.bytes as number }])
    );

    let totalAllocatedBytes = 0;
    let totalUsedBytes = 0;

    const byPlanMap: Record<PlanId, { planId: PlanId; studioCount: number; usedBytes: number; quotaBytes: number }> = {
      free: { planId: 'free', studioCount: 0, usedBytes: 0, quotaBytes: 0 },
      starter: { planId: 'starter', studioCount: 0, usedBytes: 0, quotaBytes: 0 },
      professional: { planId: 'professional', studioCount: 0, usedBytes: 0, quotaBytes: 0 },
      business: { planId: 'business', studioCount: 0, usedBytes: 0, quotaBytes: 0 },
    };

    const storageByStudio = studios.map((s) => {
      const pInfo = photoMap.get(String(s._id));
      const usage = usageMap.get(String(s._id));
      const used = usage?.usedStorage ?? s.storageUsedBytes ?? pInfo?.bytes ?? 0;
      const reserved = usage?.reservedStorage ?? 0;
      const quota = Math.max(1, usage?.totalQuota || s.storageQuotaBytes || CANONICAL_PLANS[s.planId].storageQuotaBytes);
      totalAllocatedBytes += quota;
      totalUsedBytes += used;

      byPlanMap[s.planId].studioCount += 1;
      byPlanMap[s.planId].usedBytes += used;
      byPlanMap[s.planId].quotaBytes += quota;

      const percentUsed = Number(((used / quota) * 100).toFixed(2));
      return {
        studioId: String(s._id),
        studioName: s.name,
        planId: s.planId,
        usedBytes: used,
        reservedBytes: reserved,
        quotaBytes: quota,
        remainingBytes: Math.max(0, quota - used - reserved),
        percentUsed,
        photoCount: pInfo?.count || 0,
      };
    });

    const largestConsumers = [...storageByStudio].sort((a, b) => b.usedBytes - a.usedBytes).slice(0, 10);
    const alerts = storageByStudio
      .filter((s) => s.percentUsed >= 75 || s.usedBytes >= 50 * 1024 * 1024 * 1024)
      .map((s) => ({
        ...s,
        severity: s.percentUsed >= 90 ? 'critical' : 'warning',
        message:
          s.percentUsed >= 90
            ? `${s.studioName} has reached ${s.percentUsed}% of its ${s.planId} quota`
            : `${s.studioName} is approaching quota (${s.percentUsed}%)`,
      }));

    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthlyUploadGrowth: Array<{ month: string; bytes: number; uploads: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const hit = monthlyPhotos.find(
        (m) => m._id.year === d.getFullYear() && m._id.month === d.getMonth() + 1
      );
      monthlyUploadGrowth.push({
        month: monthNames[d.getMonth()],
        bytes: hit?.bytes || 0,
        uploads: hit?.count || 0,
      });
    }

    const totalPhotos = photoCountsByStudio.reduce((s, p) => s + Number(p.photoCount || 0), 0);

    res.json({
      success: true,
      summary: {
        totalAllocatedBytes,
        totalUsedBytes,
        totalRemainingBytes: Math.max(0, totalAllocatedBytes - totalUsedBytes),
        totalPhotos,
      },
      storageByStudio,
      largestConsumers,
      storageByPlan: PLAN_ORDER.map((id) => byPlanMap[id]),
      monthlyUploadGrowth,
      alerts,
    });
  })
);

// ───────────────────── 10. ANALYTICS & REPORTS + CSV EXPORT ─────────────────────
async function buildAnalyticsData(range: string, fromStr?: string, toStr?: string) {
  const { start, end } = resolveDateRange(range, fromStr, toStr);

  if (isSupabaseServerConfigured()) {
    const sbAnalytics = await getSupabaseAdminAnalyticsReport(start, end);
    if (sbAnalytics) return sbAnalytics;
  }

  const [users, studios, payments, photos] = await Promise.all([
    User.find({ createdAt: { $gte: start, $lte: end } }).select('createdAt role').lean(),
    Studio.find().select('createdAt planId billingCycle subscriptionStatus').lean(),
    Payment.find({ createdAt: { $gte: start, $lte: end } }).select('createdAt status amount planId verifiedAt').lean(),
    Photo.find({ uploadStatus: 'completed', createdAt: { $gte: start, $lte: end } }).select('createdAt sizeBytes').lean(),
  ]);

  // Bucket into daily or monthly labels based on span
  const spanDays = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)));
  const useMonthly = spanDays > 65;

  const bucketKey = (d: Date) =>
    useMonthly ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : d.toISOString().slice(0, 10);

  const buckets = new Map<
    string,
    { label: string; users: number; studios: number; revenueInr: number; storageBytes: number }
  >();

  const cursor = new Date(start);
  while (cursor <= end) {
    const key = bucketKey(cursor);
    if (!buckets.has(key)) {
      buckets.set(key, { label: key, users: 0, studios: 0, revenueInr: 0, storageBytes: 0 });
    }
    if (useMonthly) cursor.setMonth(cursor.getMonth() + 1);
    else cursor.setDate(cursor.getDate() + 1);
  }

  for (const u of users) {
    const b = buckets.get(bucketKey(new Date(u.createdAt)));
    if (b) b.users += 1;
  }
  for (const s of studios) {
    const created = new Date(s.createdAt);
    if (created >= start && created <= end) {
      const b = buckets.get(bucketKey(created));
      if (b) b.studios += 1;
    }
  }
  for (const p of payments) {
    if (p.status === 'captured' && p.verifiedAt) {
      const b = buckets.get(bucketKey(new Date(p.verifiedAt)));
      if (b) b.revenueInr += p.amount || 0;
    }
  }
  for (const ph of photos) {
    const b = buckets.get(bucketKey(new Date(ph.createdAt)));
    if (b) b.storageBytes += ph.sizeBytes || 0;
  }

  const series = Array.from(buckets.values());
  const planWiseRevenue: Record<PlanId, number> = { free: 0, starter: 0, professional: 0, business: 0 };
  for (const p of payments) {
    if (p.status === 'captured' && p.verifiedAt && p.planId) {
      planWiseRevenue[p.planId] = (planWiseRevenue[p.planId] || 0) + (p.amount || 0);
    }
  }

  const subscriptionDistribution: Record<PlanId, number> = { free: 0, starter: 0, professional: 0, business: 0 };
  let activeStudiosCount = 0;
  let churnedStudiosCount = 0;
  for (const s of studios) {
    subscriptionDistribution[s.planId] = (subscriptionDistribution[s.planId] || 0) + 1;
    if (s.subscriptionStatus === 'canceled' || s.subscriptionStatus === 'expired') churnedStudiosCount++;
    else activeStudiosCount++;
  }

  const capturedCount = payments.filter((p) => p.status === 'captured').length;
  const failedCount = payments.filter((p) => p.status === 'failed').length;
  const totalAttempts = capturedCount + failedCount;
  const paymentSuccessRate = totalAttempts > 0 ? Number(((capturedCount / totalAttempts) * 100).toFixed(1)) : 100;
  const churnRate =
    studios.length > 0 ? Number(((churnedStudiosCount / studios.length) * 100).toFixed(1)) : 0;

  return {
    range: { start: start.toISOString(), end: end.toISOString() },
    series,
    planWiseRevenue: PLAN_ORDER.map((id) => ({ planId: id, revenueInr: planWiseRevenue[id] })),
    subscriptionDistribution: PLAN_ORDER.map((id) => ({ planId: id, count: subscriptionDistribution[id] })),
    paymentSuccessRate,
    capturedCount,
    failedCount,
    churnRate,
    activeStudiosCount,
    churnedStudiosCount,
  };
}

router.get(
  '/analytics',
  asyncHandler(async (req, res) => {
    const range = typeof req.query.range === 'string' ? req.query.range : '30d';
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const analytics = await buildAnalyticsData(range, from, to);
    res.json({ success: true, analytics });
  })
);

router.get(
  '/analytics/export',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const range = typeof req.query.range === 'string' ? req.query.range : '30d';
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const analytics = await buildAnalyticsData(range, from, to);

    const header = ['Period', 'New Users', 'New Studios', 'Verified Revenue (INR)', 'Uploaded Storage (Bytes)'];
    const rows = analytics.series.map((r) =>
      [r.label, r.users, r.studios, r.revenueInr, r.storageBytes].map(csvCell).join(',')
    );

    await recordActivity({
      actorSupabaseId: req.adminIdentity!.id,
      actorEmail: req.adminIdentity!.email,
      actorRole: req.adminIdentity!.role,
      action: 'admin.analytics_exported',
      resourceType: 'Analytics',
      details: { range, from, to },
      ipAddress: req.ip,
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="phoenixora-analytics-${range}.csv"`);
    res.send([header.join(','), ...rows].join('\n'));
  })
);

// ───────────────────── 11. PLANS, CONFIG, LOGS & ADMIN PROFILE ─────────────────────
router.get(
  '/plans',
  asyncHandler(async (_req, res) => {
    const overrideDoc = await SystemConfig.findOne({ key: 'plan_overrides' }).lean();
    const plansMap = (overrideDoc?.value as typeof CANONICAL_PLANS) || CANONICAL_PLANS;
    res.json({
      success: true,
      plans: PLAN_ORDER.map((id) => plansMap[id] || CANONICAL_PLANS[id]),
    });
  })
);

router.patch(
  '/plans/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const planId = req.params.id as PlanId;
    if (!PLAN_ORDER.includes(planId)) {
      throw new AppError('Invalid plan ID.', 400, 'INVALID_PLAN_ID');
    }

    const body = z
      .object({
        name: z.string().min(1).optional(),
        tagline: z.string().optional(),
        monthlyPriceInr: z.number().min(0).optional(),
        annualPriceInr: z.number().min(0).optional(),
        storageQuotaBytes: z.number().int().positive().optional(),
        maxGalleries: z.number().int().min(-1).optional(),
        features: z.array(z.string()).optional(),
      })
      .parse(req.body);

    const existingDoc = await SystemConfig.findOne({ key: 'plan_overrides' });
    const currentPlans: Record<string, unknown> = existingDoc
      ? { ...(existingDoc.value as Record<string, unknown>) }
      : { ...CANONICAL_PLANS };

    const updatedPlan = {
      ...(currentPlans[planId] as Record<string, unknown>),
      ...body,
    };
    currentPlans[planId] = updatedPlan;

    await SystemConfig.findOneAndUpdate(
      { key: 'plan_overrides' },
      { value: currentPlans, updatedBySupabaseId: req.adminIdentity!.id },
      { upsert: true, new: true }
    );

    await recordActivity({
      actorSupabaseId: req.adminIdentity!.id,
      actorEmail: req.adminIdentity!.email,
      actorRole: req.adminIdentity!.role,
      action: 'admin.plan_updated',
      resourceType: 'Plan',
      resourceId: planId,
      details: body,
      ipAddress: req.ip,
    });

    res.json({ success: true, plan: updatedPlan });
  })
);

router.get(
  '/logs',
  asyncHandler(async (req, res) => {
    const filter: Record<string, unknown> = {};
    if (req.query.action) filter.action = req.query.action;
    if (req.query.resourceType) filter.resourceType = req.query.resourceType;
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const rx = new RegExp(escapeRegex(req.query.search.trim()), 'i');
      filter.$or = [{ actorEmail: rx }, { action: rx }, { resourceType: rx }];
    }

    const logs = await ActivityLog.find(filter).sort({ createdAt: -1 }).limit(250).lean();
    res.json({
      success: true,
      logs: logs.map((l) => ({ ...l, id: String(l._id) })),
    });
  })
);

router.get(
  '/config',
  asyncHandler(async (_req, res) => {
    const configs = await SystemConfig.find().lean();
    res.json({ success: true, configs });
  })
);

router.patch(
  '/config',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = z
      .object({
        key: z.string().min(1).default('platform_settings'),
        value: z.record(z.unknown()),
        description: z.string().optional(),
      })
      .parse(req.body);

    const existing = await SystemConfig.findOne({ key: body.key }).lean();
    const mergedValue = {
      ...((existing?.value as Record<string, unknown>) || {}),
      ...body.value,
    };

    const updated = await SystemConfig.findOneAndUpdate(
      { key: body.key },
      {
        value: mergedValue,
        ...(body.description ? { description: body.description } : {}),
        updatedBySupabaseId: req.adminIdentity!.id,
      },
      { upsert: true, new: true }
    );

    await recordActivity({
      actorSupabaseId: req.adminIdentity!.id,
      actorEmail: req.adminIdentity!.email,
      actorRole: req.adminIdentity!.role,
      action: 'admin.config_updated',
      resourceType: 'SystemConfig',
      resourceId: body.key,
      details: body.value,
      ipAddress: req.ip,
    });

    res.json({ success: true, config: updated });
  })
);

router.get(
  '/profile',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const identity = req.adminIdentity!;
    const { data: profile, error } = await getSupabaseServerClient()
      .from('profiles')
      .select('id,email,full_name')
      .eq('id', identity.id)
      .single();
    if (error) {
      throw new AppError('Could not load the Super Admin profile.', 503, 'ADMIN_PROFILE_UNAVAILABLE');
    }
    res.json({
      success: true,
      user: {
        id: profile.id,
        name: profile.full_name || identity.email,
        email: profile.email,
        role: identity.role,
      },
    });
  })
);

router.patch(
  '/profile',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const body = z
      .object({
        name: z.string().min(2).max(120).optional(),
        currentPassword: z.string().optional(),
        newPassword: z.string().min(8).max(128).optional(),
      })
      .parse(req.body);

    const identity = req.adminIdentity!;
    const supabase = getSupabaseServerClient();
    if (body.newPassword) {
      if (!body.currentPassword) {
        throw new AppError('Current password is required to set a new password.', 400, 'CURRENT_PASSWORD_REQUIRED');
      }
      const { data: authData, error: authError } = await getSupabaseAuthClient().auth.signInWithPassword({
        email: identity.email,
        password: body.currentPassword,
      });
      if (authError || authData.user?.id !== identity.id) {
        throw new AppError('Current password is incorrect.', 401, 'INVALID_PASSWORD');
      }
      const { error: passwordError } = await supabase.auth.admin.updateUserById(identity.id, {
        password: body.newPassword,
      });
      if (passwordError) {
        throw new AppError(`Could not update the Supabase password: ${passwordError.message}`, 400, 'PASSWORD_UPDATE_FAILED');
      }
    }

    let name = identity.name;
    if (body.name) {
      const { data: profile, error } = await supabase
        .from('profiles')
        .update({ full_name: body.name.trim() })
        .eq('id', identity.id)
        .select('full_name')
        .single();
      if (error) {
        throw new AppError('Could not update the Super Admin profile.', 503, 'ADMIN_PROFILE_UPDATE_FAILED');
      }
      name = profile.full_name;
    }

    await recordActivity({
      actorSupabaseId: identity.id,
      actorEmail: identity.email,
      actorRole: identity.role,
      action: 'admin.profile_updated',
      resourceType: 'User',
      resourceId: identity.id,
      details: { updatedName: Boolean(body.name), updatedPassword: Boolean(body.newPassword) },
      ipAddress: req.ip,
    });

    res.json({
      success: true,
      user: {
        id: identity.id,
        name,
        email: identity.email,
        role: identity.role,
      },
    });
  })
);

export default router;
