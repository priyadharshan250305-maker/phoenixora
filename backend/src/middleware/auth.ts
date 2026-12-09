import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { IUser, StorageUsage, Studio, Subscription, User, UserRole } from '../models';
import { CANONICAL_PLANS, PlanId, getStarterTrialWindow } from '../config/plans';
import {
  ADMIN_ACCESS_COOKIE_NAME,
  verifyAccessToken,
  verifyAdminAccessToken,
} from '../services/token';
import { recordActivity } from '../services/activity';
import { ensureStudioDefaultEvents } from '../services/events';
import { syncStudioSubscriptionToSupabase } from '../services/supabaseBillingSync';
import { getSupabaseAuthClient, getSupabaseServerClient } from '../services/supabaseServer';
import { AppError } from './errorHandler';

export interface SupabaseAdminIdentity {
  id: string;
  email: string;
  name: string;
  role: 'super_admin';
}

export function resolveSupabaseAdminIdentity(
  user: { id: string; email?: string; factors?: Array<{ status?: string }> },
  profile:
    | { email: string; full_name: string; account_role: string; is_suspended: boolean }
    | null,
  claims: { sub?: string; aal?: string }
): SupabaseAdminIdentity {
  if (!profile || profile.account_role !== 'super_admin') {
    throw new AppError('Super Admin authorization required.', 403, 'ADMIN_ROLE_REQUIRED');
  }
  if (profile.is_suspended) {
    throw new AppError('Super Admin account is suspended.', 403, 'ACCOUNT_SUSPENDED');
  }
  if (!user.email || user.email.toLowerCase() !== profile.email.toLowerCase()) {
    throw new AppError('Supabase Auth and profile identities do not match.', 403, 'ADMIN_IDENTITY_MISMATCH');
  }
  if (claims.sub !== user.id) {
    throw new AppError('Supabase access token subject is invalid.', 401, 'ADMIN_SESSION_INVALID');
  }
  const mfaOptional =
    Array.isArray(user.factors) && user.factors.every((factor) => factor.status !== 'verified');
  if (!mfaOptional && claims.aal !== 'aal2') {
    throw new AppError('Complete Supabase multi-factor verification to continue.', 403, 'MFA_REQUIRED');
  }

  return {
    id: user.id,
    email: user.email,
    name: profile.full_name || user.email,
    role: 'super_admin',
  };
}

export interface AuthenticatedRequest extends Request {
  user?: IUser;
  adminIdentity?: SupabaseAdminIdentity;
  authPayload?: {
    sub: string;
    email: string;
    role: UserRole;
    studioId?: string;
    sessionId?: string;
  };
}

function getSupabaseErrorStatus(error: unknown): number | undefined {
  if (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    typeof error.status === 'number'
  ) {
    return error.status;
  }
  return undefined;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

export async function requireSupabaseAdminAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new AppError('Super Admin authentication required.', 401, 'ADMIN_UNAUTHORIZED');
    }

    const authClient = getSupabaseAuthClient();
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) {
      const status = getSupabaseErrorStatus(authError);
      if (status && status >= 500) {
        throw new AppError('Supabase Auth is temporarily unavailable.', 503, 'SUPABASE_AUTH_UNAVAILABLE');
      }
      if (authError && !status) {
        throw new AppError('Supabase Auth is temporarily unavailable.', 503, 'SUPABASE_AUTH_UNAVAILABLE');
      }
      throw new AppError('Invalid or expired Supabase access token.', 401, 'ADMIN_SESSION_INVALID');
    }

    const user = authData.user;
    const { data: profile, error: profileError } = await getSupabaseServerClient()
      .from('profiles')
      .select('email,full_name,account_role,is_suspended')
      .eq('id', user.id)
      .maybeSingle();
    if (profileError) {
      throw new AppError('Could not verify Super Admin authorization.', 503, 'ADMIN_AUTHORIZATION_UNAVAILABLE');
    }
    const { data: claimsData, error: claimsError } = await authClient.auth.getClaims(token);
    if (claimsError) {
      const status = getSupabaseErrorStatus(claimsError);
      if (status && status >= 500) {
        throw new AppError('Supabase Auth is temporarily unavailable.', 503, 'SUPABASE_AUTH_UNAVAILABLE');
      }
      throw new AppError('Invalid or expired Supabase access token.', 401, 'ADMIN_SESSION_INVALID');
    }
    let factors = user.factors;
    if (!Array.isArray(factors)) {
      const { data: mfaData } = await getSupabaseServerClient().auth.admin.mfa.listFactors({
        userId: user.id,
      });
      factors = mfaData?.factors ?? [];
    }
    req.adminIdentity = resolveSupabaseAdminIdentity({ ...user, factors }, profile, claimsData?.claims || {});
    next();
  } catch (error) {
    if (error instanceof AppError) {
      next(error);
      return;
    }
    next(new AppError('Supabase admin authorization is unavailable.', 503, 'ADMIN_AUTHORIZATION_UNAVAILABLE'));
  }
}

function slugifyStudio(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return `${base || 'studio'}-${crypto.randomBytes(3).toString('hex')}`;
}

async function resolveSupabaseStudioUser(token: string): Promise<IUser> {
  const authClient = getSupabaseAuthClient();
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData.user || !authData.user.email) {
    throw new AppError('Invalid or expired access token', 401, 'INVALID_TOKEN');
  }

  const sbUser = authData.user;
  const sbEmail = sbUser.email;
  if (!sbEmail) {
    throw new AppError('Invalid or expired access token', 401, 'INVALID_TOKEN');
  }
  const { data: profile, error: profileError } = await getSupabaseServerClient()
    .from('profiles')
    .select('email,full_name,account_role,is_suspended')
    .eq('id', sbUser.id)
    .maybeSingle();

  if (profileError) {
    throw new AppError('Could not verify account authorization.', 503, 'AUTH_UNAVAILABLE');
  }
  if (!profile) {
    throw new AppError('User profile not found.', 401, 'UNAUTHORIZED');
  }
  if (profile.is_suspended) {
    throw new AppError('Your account has been suspended. Contact support.', 403, 'ACCOUNT_SUSPENDED');
  }

  const email = sbEmail.toLowerCase();
  let role = profile.account_role as UserRole;
  if (role === 'client' && sbUser.user_metadata?.account_role !== 'client') {
    await (getSupabaseServerClient() as unknown as { from: (t: string) => any })
      .from('profiles')
      .update({ account_role: 'studio_owner' })
      .eq('id', sbUser.id);
    role = 'studio_owner';
  }
  const displayName =
    profile.full_name?.trim() ||
    (typeof sbUser.user_metadata?.full_name === 'string' ? sbUser.user_metadata.full_name.trim() : '') ||
    email.split('@')[0];

  let user = await User.findOne({ $or: [{ supabaseUserId: sbUser.id }, { email }] });
  if (!user) {
    user = await User.create({
      name: displayName,
      email,
      supabaseUserId: sbUser.id,
      role,
      emailVerified: Boolean(sbUser.email_confirmed_at),
      isSuspended: false,
    });
  } else {
    let dirty = false;
    if (user.supabaseUserId !== sbUser.id) {
      user.supabaseUserId = sbUser.id;
      dirty = true;
    }
    if (user.role !== role) {
      user.role = role;
      dirty = true;
    }
    if (dirty) {
      await user.save();
    }
  }

  if (role === 'studio_owner' && !user.studioId) {
    const starterPlan = CANONICAL_PLANS.starter;
    const { trialStart, trialEnd, isExpired } = getStarterTrialWindow(
      (sbUser as { created_at?: string }).created_at
    );

    const sbUntyped = getSupabaseServerClient() as unknown as { from: (t: string) => any };
    const { data: sbStudio } = (await sbUntyped
      .from('studios')
      .select('id,plan_id,billing_cycle,subscription_status,storage_quota_bytes,max_galleries')
      .eq('owner_id', sbUser.id)
      .maybeSingle()) as {
      data: {
        id: string;
        plan_id?: string | null;
        billing_cycle?: string | null;
        subscription_status?: string | null;
        storage_quota_bytes?: number | null;
        max_galleries?: number | null;
      } | null;
    };

    let resolvedPlanId: PlanId = starterPlan.id;
    let resolvedCycle: 'monthly' | 'annual' = 'monthly';
    let resolvedStatus: 'trialing' | 'active' | 'expired' | 'grace_period' | 'past_due' | 'canceled' =
      isExpired ? 'expired' : 'trialing';
    let resolvedStart = trialStart;
    let resolvedEnd = trialEnd;
    let resolvedQuota: number = starterPlan.storageQuotaBytes;
    let resolvedMaxGalleries: number | null = starterPlan.maxGalleries;

    if (sbStudio) {
      const candidatePlan = sbStudio.plan_id;
      if (candidatePlan && candidatePlan !== 'free' && candidatePlan in CANONICAL_PLANS) {
        resolvedPlanId = candidatePlan as PlanId;
      }
      resolvedCycle = sbStudio.billing_cycle === 'annual' ? 'annual' : 'monthly';
      const sbSubStatus = sbStudio.subscription_status;
      if (
        sbSubStatus === 'active' ||
        sbSubStatus === 'trialing' ||
        sbSubStatus === 'expired' ||
        sbSubStatus === 'grace_period' ||
        sbSubStatus === 'past_due' ||
        sbSubStatus === 'canceled'
      ) {
        resolvedStatus = sbSubStatus;
      }
      const planDef = CANONICAL_PLANS[resolvedPlanId] || starterPlan;
      resolvedQuota = Number(sbStudio.storage_quota_bytes) || planDef.storageQuotaBytes;
      resolvedMaxGalleries =
        sbStudio.max_galleries !== undefined && sbStudio.max_galleries !== null
          ? Number(sbStudio.max_galleries)
          : planDef.maxGalleries;

      const { data: sbSub } = (await sbUntyped
        .from('subscriptions')
        .select('current_period_start,current_period_end,status')
        .eq('studio_id', sbStudio.id)
        .maybeSingle()) as {
        data: {
          current_period_start?: string | null;
          current_period_end?: string | null;
          status?: string | null;
        } | null;
      };
      if (sbSub?.current_period_start) {
        resolvedStart = new Date(sbSub.current_period_start);
      }
      if (sbSub?.current_period_end) {
        resolvedEnd = new Date(sbSub.current_period_end);
        if (resolvedStatus === 'trialing' && resolvedEnd <= new Date()) {
          resolvedStatus = 'expired';
        }
      }
    }

    const studioName = `${displayName.split(' ')[0]}'s Studio`;
    const studio = await Studio.create({
      name: studioName,
      slug: slugifyStudio(studioName),
      ownerId: user._id,
      planId: resolvedPlanId,
      billingCycle: resolvedCycle,
      subscriptionStatus: resolvedStatus,
      currentPeriodStart: resolvedStart,
      currentPeriodEnd: resolvedEnd,
      storageUsedBytes: 0,
      storageQuotaBytes: resolvedQuota,
      maxGalleries: resolvedMaxGalleries,
      contactEmail: user.email,
    });
    user.studioId = studio._id;
    await user.save();
    const [, createdSubscription] = await Promise.all([
      ensureStudioDefaultEvents(studio._id),
      Subscription.create({
        studioId: studio._id,
        planId: resolvedPlanId,
        status: resolvedStatus,
        billingCycle: resolvedCycle,
        currentPeriodStart: resolvedStart,
        currentPeriodEnd: resolvedEnd,
      }),
      StorageUsage.create({
        studioId: studio._id,
        totalQuota: resolvedQuota,
        usedStorage: 0,
        reservedStorage: 0,
        remainingStorage: resolvedQuota,
      }),
    ]);

    if (!sbStudio) {
      await syncStudioSubscriptionToSupabase({
        studio,
        subscription: createdSubscription,
        eventType: 'subscription.trial_started',
        payload: {
          source: 'auth_middleware',
          trialStart: resolvedStart.toISOString(),
          trialEnd: resolvedEnd.toISOString(),
        },
      });
    }
  }

  return user;
}

export async function requireAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    }

    let payload: ReturnType<typeof verifyAccessToken> | null = null;
    try {
      payload = verifyAccessToken(token);
    } catch {
      payload = null;
    }

    let user: IUser | null = null;
    if (payload) {
      user = await User.findById(payload.sub);
      if (!user) {
        throw new AppError('User no longer exists', 401, 'UNAUTHORIZED');
      }
      if (user.isSuspended) {
        throw new AppError('Your account has been suspended. Contact support.', 403, 'ACCOUNT_SUSPENDED');
      }
      if (payload.sessionId) {
        const now = new Date();
        const activeEntry = user.refreshTokens.find(
          (t) => t.familyId === payload!.sessionId && t.expiresAt > now
        );
        if (!activeEntry) {
          throw new AppError('Session has been revoked or expired. Please sign in again.', 401, 'SESSION_REVOKED');
        }
        if (!activeEntry.lastActiveAt || now.getTime() - activeEntry.lastActiveAt.getTime() > 30_000) {
          await User.updateOne(
            { _id: user._id, 'refreshTokens.familyId': payload.sessionId },
            { $set: { 'refreshTokens.$.lastActiveAt': now, lastActivityAt: now } }
          );
        }
      }
    } else {
      user = await resolveSupabaseStudioUser(token);
    }

    req.user = user;
    req.authPayload = {
      sub: String(user._id),
      email: user.email,
      role: user.role,
      studioId: user.studioId ? String(user.studioId) : undefined,
      sessionId: payload?.sessionId,
    };
    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    next(new AppError('Invalid or expired access token', 401, 'INVALID_TOKEN'));
  }
}

/**
 * Strict Super Admin session guard:
 * - Reads HttpOnly cookie `phx_admin_access` (or Bearer token signed with JWT_ADMIN_SECRET)
 * - Verifies audience='phoenixora-admin', mfaVerified=true, DB role='super_admin', mfaEnabled=true,
 *   and active non-expired sessionId in user.refreshTokens
 * - Rejects Studio Owner tokens (signed with JWT_ACCESS_SECRET) with 401/403 and logs unauthorized access attempts
 */
export async function requireAdminAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const cookieToken = req.cookies?.[ADMIN_ACCESS_COOKIE_NAME] as string | undefined;
    const token = cookieToken || extractBearerToken(req);
    if (!token) {
      await recordActivity({
        action: 'admin.unauthorized_access',
        resourceType: 'Security',
        details: { reason: 'missing_admin_token', path: req.originalUrl },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new AppError('Super Admin authentication required.', 401, 'ADMIN_UNAUTHORIZED');
    }

    let payload;
    try {
      payload = verifyAdminAccessToken(token);
    } catch {
      // Check if a studio user tried using a regular studio access token against /api/admin/*
      const bearer = extractBearerToken(req);
      if (bearer) {
        try {
          const studioPayload = verifyAccessToken(bearer);
          await recordActivity({
            userId: studioPayload.sub,
            actorEmail: studioPayload.email,
            actorRole: studioPayload.role,
            action: 'admin.unauthorized_access',
            resourceType: 'Security',
            details: { reason: 'studio_token_rejected', path: req.originalUrl },
            ipAddress: req.ip,
            userAgent: req.headers['user-agent'],
          });
          throw new AppError('Forbidden: Super Admin clearance required.', 403, 'FORBIDDEN');
        } catch (inner) {
          if (inner instanceof AppError) throw inner;
        }
      }
      throw new AppError('Invalid or expired Super Admin session.', 401, 'ADMIN_SESSION_INVALID');
    }

    const user = await User.findById(payload.sub);
    if (!user || user.role !== 'super_admin' || !user.mfaEnabled) {
      await recordActivity({
        userId: payload.sub,
        actorEmail: payload.email,
        action: 'admin.unauthorized_access',
        resourceType: 'Security',
        details: { reason: 'role_or_mfa_check_failed', path: req.originalUrl },
        ipAddress: req.ip,
      });
      throw new AppError('Forbidden: Super Admin MFA clearance required.', 403, 'FORBIDDEN');
    }

    if (user.isSuspended) {
      throw new AppError('Super Admin account is suspended.', 403, 'ACCOUNT_SUSPENDED');
    }

    const now = new Date();
    const activeSession = user.refreshTokens.find(
      (t) => t.familyId === payload.sessionId && t.expiresAt > now
    );
    if (!activeSession) {
      throw new AppError('Admin session expired or revoked. Please sign in again.', 401, 'SESSION_REVOKED');
    }

    if (!activeSession.lastActiveAt || now.getTime() - activeSession.lastActiveAt.getTime() > 30_000) {
      await User.updateOne(
        { _id: user._id, 'refreshTokens.familyId': payload.sessionId },
        { $set: { 'refreshTokens.$.lastActiveAt': now, lastActivityAt: now } }
      );
    }

    req.user = user;
    req.authPayload = {
      sub: String(user._id),
      email: user.email,
      role: user.role,
      studioId: user.studioId ? String(user.studioId) : undefined,
      sessionId: payload.sessionId,
    };
    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    next(new AppError('Super Admin authorization failed.', 401, 'ADMIN_UNAUTHORIZED'));
  }
}

export async function optionalAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      next();
      return;
    }
    const payload = verifyAccessToken(token);
    const user = await User.findById(payload.sub);
    if (user && !user.isSuspended) {
      req.user = user;
      req.authPayload = {
        sub: String(user._id),
        email: user.email,
        role: user.role,
        studioId: user.studioId ? String(user.studioId) : undefined,
      };
    }
    next();
  } catch {
    next();
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    const role = req.adminIdentity?.role || req.user?.role;
    if (!role) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }
    if (!roles.includes(role)) {
      next(new AppError(`Forbidden: requires role [${roles.join(', ')}]`, 403, 'FORBIDDEN'));
      return;
    }
    next();
  };
}

export function resolveStudioId(req: AuthenticatedRequest): string {
  if (!req.user) {
    throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
  }
  const override = req.query.studioId as string | undefined;
  if (req.user.role === 'super_admin' && override) {
    return override;
  }
  if (!req.user.studioId) {
    throw new AppError('No studio associated with this account', 403, 'STUDIO_REQUIRED');
  }
  return String(req.user.studioId);
}
