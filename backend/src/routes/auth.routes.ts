import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { z } from 'zod';
import { IStudio, StorageUsage, Studio, Subscription, User } from '../models';
import { CANONICAL_PLANS, getStarterTrialWindow } from '../config/plans';
import { env } from '../config/env';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { authLimiter } from '../middleware/rateLimiter';
import {
  clearRefreshCookie,
  generateOpaqueToken,
  hashToken,
  issueUserSession,
  loadUserStudio,
  REFRESH_COOKIE_NAME,
  serializeUserSafe,
  verifyRefreshToken,
} from '../services/token';
import { recordActivity } from '../services/activity';
import { ensureStudioDefaultEvents } from '../services/events';

const router = Router();

const registerSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email().toLowerCase(),
  password: z.string().min(6).max(128),
  studioName: z.string().min(2).max(140).optional(),
  role: z.enum(['studio_owner', 'studio_team', 'client']).optional(),
});

const loginSchema = z.object({
  email: z.string().email().toLowerCase(),
  password: z.string().min(1),
});

function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return `${base || 'studio'}-${crypto.randomBytes(3).toString('hex')}`;
}

router.post(
  '/register',
  authLimiter,
  asyncHandler(async (req, res) => {
    const body = registerSchema.parse(req.body);

    const existing = await User.findOne({ email: body.email });
    if (existing) {
      throw new AppError('An account with this email already exists.', 409, 'EMAIL_EXISTS');
    }

    const role = body.role || 'studio_owner';
    const passwordHash = await bcrypt.hash(body.password, 10);
    const verifyRaw = generateOpaqueToken(24);

    const user = await User.create({
      name: body.name,
      email: body.email,
      passwordHash,
      role,
      emailVerified: false,
      emailVerifyTokenHash: hashToken(verifyRaw),
      emailVerifyExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });

    let studio: IStudio | null = null;
    if (role === 'studio_owner') {
      const starterPlan = CANONICAL_PLANS.starter;
      const { trialStart, trialEnd } = getStarterTrialWindow(user.createdAt);
      const studioName = body.studioName || `${body.name.split(' ')[0]}'s Studio`;
      studio = await Studio.create({
        name: studioName,
        slug: slugify(studioName),
        ownerId: user._id,
        planId: 'starter',
        billingCycle: 'monthly',
        subscriptionStatus: 'trialing',
        currentPeriodStart: trialStart,
        currentPeriodEnd: trialEnd,
        storageUsedBytes: 0,
        storageQuotaBytes: starterPlan.storageQuotaBytes,
        maxGalleries: starterPlan.maxGalleries,
        contactEmail: user.email,
      });
      user.studioId = studio._id;
      await user.save();
      await Promise.all([
        ensureStudioDefaultEvents(studio._id),
        Subscription.create({
          studioId: studio._id,
          planId: 'starter',
          status: 'trialing',
          billingCycle: 'monthly',
          currentPeriodStart: trialStart,
          currentPeriodEnd: trialEnd,
        }),
        StorageUsage.create({
          studioId: studio._id,
          totalQuota: starterPlan.storageQuotaBytes,
          usedStorage: 0,
          reservedStorage: 0,
          remainingStorage: starterPlan.storageQuotaBytes,
        }),
      ]);
    }

    const { accessToken } = await issueUserSession({ user, req, res });

    await recordActivity({
      studioId: studio?._id,
      userId: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'auth.register',
      resourceType: 'User',
      resourceId: String(user._id),
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    res.status(201).json({
      success: true,
      accessToken,
      user: serializeUserSafe(user, studio),
      ...(env.isProd ? {} : { devVerificationToken: verifyRaw }),
    });
  })
);

router.post(
  '/login',
  authLimiter,
  asyncHandler(async (req, res) => {
    const body = loginSchema.parse(req.body);
    const user = await User.findOne({ email: body.email });
    if (!user) {
      throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
    }
    if (user.isSuspended) {
      throw new AppError('This account has been suspended.', 403, 'ACCOUNT_SUSPENDED');
    }
    if (user.role === 'super_admin') {
      throw new AppError(
        'Platform administrators must authenticate through the private admin portal.',
        403,
        'USE_ADMIN_PORTAL'
      );
    }
    if (user.supabaseUserId) {
      throw new AppError('Sign in with Supabase Auth for this account.', 401, 'USE_SUPABASE_AUTH');
    }

    const ok = user.passwordHash ? await bcrypt.compare(body.password, user.passwordHash) : false;
    if (!ok) {
      throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
    }

    const studio = await loadUserStudio(user);
    const { accessToken } = await issueUserSession({ user, req, res });

    await recordActivity({
      studioId: studio?._id,
      userId: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'auth.login',
      resourceType: 'User',
      resourceId: String(user._id),
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });

    res.json({
      success: true,
      accessToken,
      user: serializeUserSafe(user, studio),
    });
  })
);

router.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const rawToken =
      (req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined) ||
      (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined);

    if (!rawToken) {
      throw new AppError('Refresh token missing.', 401, 'REFRESH_MISSING');
    }

    let decoded;
    try {
      decoded = verifyRefreshToken(rawToken);
    } catch {
      clearRefreshCookie(res);
      throw new AppError('Invalid or expired refresh token.', 401, 'REFRESH_INVALID');
    }

    const user = await User.findById(decoded.sub);
    if (!user || user.isSuspended) {
      clearRefreshCookie(res);
      throw new AppError('Account unavailable.', 401, 'UNAUTHORIZED');
    }

    const incomingHash = hashToken(rawToken);
    const matchIdx = user.refreshTokens.findIndex(
      (t) => t.tokenHash === incomingHash && t.expiresAt > new Date()
    );

    if (matchIdx === -1) {
      // Reuse detection: revoke all tokens in this family
      user.refreshTokens = user.refreshTokens.filter((t) => t.familyId !== decoded.familyId);
      await user.save();
      clearRefreshCookie(res);
      throw new AppError('Refresh token reuse detected. Please log in again.', 401, 'REFRESH_REUSED');
    }

    // Rotate: remove consumed token, issue new pair in the same family
    user.refreshTokens.splice(matchIdx, 1);
    const { accessToken } = await issueUserSession({ user, req, res, existingFamilyId: decoded.familyId });
    const studio = await loadUserStudio(user);

    res.json({
      success: true,
      accessToken,
      user: serializeUserSafe(user, studio),
    });
  })
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if (rawToken) {
      try {
        const decoded = verifyRefreshToken(rawToken);
        const tokenHash = hashToken(rawToken);
        await User.findByIdAndUpdate(decoded.sub, {
          $pull: { refreshTokens: { tokenHash } },
        });
      } catch {
        // Ignore invalid cookie on logout
      }
    }
    clearRefreshCookie(res);
    res.json({ success: true, message: 'Logged out successfully.' });
  })
);

router.post(
  '/forgot-password',
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email } = z.object({ email: z.string().email().toLowerCase() }).parse(req.body);
    const user = await User.findOne({ email });
    let devResetToken: string | undefined;

    if (user) {
      if (!user.supabaseUserId) {
        const raw = generateOpaqueToken(24);
        user.resetPasswordTokenHash = hashToken(raw);
        user.resetPasswordExpiresAt = new Date(Date.now() + 60 * 60 * 1000);
        await user.save();
        if (!env.isProd) {
          devResetToken = raw;
          console.log(`[Auth] Password reset token for ${email}: ${raw}`);
        }
      }
    }

    res.json({
      success: true,
      message: 'If an account exists for that email, password reset instructions have been sent.',
      ...(devResetToken ? { devResetToken } : {}),
    });
  })
);

router.post(
  '/reset-password',
  authLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        token: z.string().min(8),
        password: z.string().min(6).max(128),
      })
      .parse(req.body);

    const tokenHash = hashToken(body.token);
    const user = await User.findOne({
      resetPasswordTokenHash: tokenHash,
      resetPasswordExpiresAt: { $gt: new Date() },
    });

    if (!user) {
      throw new AppError('Invalid or expired password reset token.', 400, 'INVALID_RESET_TOKEN');
    }
    if (user.supabaseUserId) {
      throw new AppError('Reset this password through Supabase Auth.', 400, 'SUPABASE_PASSWORD_RESET_REQUIRED');
    }

    user.passwordHash = await bcrypt.hash(body.password, 10);
    user.resetPasswordTokenHash = undefined;
    user.resetPasswordExpiresAt = undefined;
    user.refreshTokens = [];
    await user.save();

    res.json({ success: true, message: 'Password updated successfully. Please log in.' });
  })
);

router.post(
  '/verify-email',
  asyncHandler(async (req, res) => {
    const { token } = z.object({ token: z.string().min(8) }).parse(req.body);
    const tokenHash = hashToken(token);
    const user = await User.findOne({
      emailVerifyTokenHash: tokenHash,
      emailVerifyExpiresAt: { $gt: new Date() },
    });

    if (!user) {
      throw new AppError('Invalid or expired email verification token.', 400, 'INVALID_VERIFY_TOKEN');
    }

    user.emailVerified = true;
    user.emailVerifyTokenHash = undefined;
    user.emailVerifyExpiresAt = undefined;
    await user.save();

    res.json({ success: true, message: 'Email verified successfully.' });
  })
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const studio = await loadUserStudio(user);
    res.json({
      success: true,
      user: serializeUserSafe(user, studio),
    });
  })
);

export default router;
