import crypto from 'crypto';
import jwt, { SignOptions } from 'jsonwebtoken';
import { CookieOptions, Request, Response } from 'express';
import { env } from '../config/env';
import { IStudio, IUser, Studio, UserRole } from '../models';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  studioId?: string;
  sessionId?: string;
}

export interface AdminAccessTokenPayload {
  sub: string;
  email: string;
  role: 'super_admin';
  sessionId: string;
  mfaVerified: true;
  aud: 'phoenixora-admin';
}

export interface AdminMfaChallengePayload {
  sub: string;
  purpose: 'admin_mfa_challenge' | 'admin_mfa_enroll';
  pendingSecretEnc?: string;
}

export interface RefreshTokenPayload {
  sub: string;
  familyId: string;
  jti: string;
}

export interface GalleryAccessPayload {
  shareToken: string;
  galleryId: string;
}

export interface GalleryGuestSessionPayload {
  sessionId: string;
  shareToken: string;
  galleryId: string;
}

const GALLERY_ACCESS_AUDIENCE = 'phoenixora-gallery-access';
const GALLERY_GUEST_AUDIENCE = 'phoenixora-gallery-guest';
const GALLERY_TOKEN_ISSUER = 'phoenixora';

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
}

export function signAdminMfaChallengeToken(payload: AdminMfaChallengePayload): string {
  return jwt.sign(payload, env.JWT_ADMIN_SECRET, { expiresIn: '5m' });
}

export function verifyAdminMfaChallengeToken(token: string): AdminMfaChallengePayload {
  return jwt.verify(token, env.JWT_ADMIN_SECRET) as AdminMfaChallengePayload;
}

export function signAdminAccessToken(payload: Omit<AdminAccessTokenPayload, 'aud'>): string {
  return jwt.sign({ ...payload, aud: 'phoenixora-admin' }, env.JWT_ADMIN_SECRET, {
    expiresIn: `${env.ADMIN_SESSION_MINUTES}m` as SignOptions['expiresIn'],
  });
}

export function verifyAdminAccessToken(token: string): AdminAccessTokenPayload {
  const decoded = jwt.verify(token, env.JWT_ADMIN_SECRET, {
    audience: 'phoenixora-admin',
  }) as AdminAccessTokenPayload;
  if (!decoded.mfaVerified || decoded.role !== 'super_admin') {
    throw new Error('Invalid admin token claims');
  }
  return decoded;
}

export function signRefreshToken(payload: RefreshTokenPayload): string {
  return jwt.sign(payload, env.JWT_REFRESH_SECRET, {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN as SignOptions['expiresIn'],
  });
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  return jwt.verify(token, env.JWT_REFRESH_SECRET) as RefreshTokenPayload;
}

export function signGalleryAccessToken(payload: GalleryAccessPayload): string {
  return jwt.sign(payload, env.JWT_GALLERY_SECRET, {
    expiresIn: '24h',
    issuer: GALLERY_TOKEN_ISSUER,
    audience: GALLERY_ACCESS_AUDIENCE,
    algorithm: 'HS256',
  });
}

export function verifyGalleryAccessToken(token: string): GalleryAccessPayload {
  return jwt.verify(token, env.JWT_GALLERY_SECRET, {
    issuer: GALLERY_TOKEN_ISSUER,
    audience: GALLERY_ACCESS_AUDIENCE,
    algorithms: ['HS256'],
  }) as GalleryAccessPayload;
}

export function signGalleryGuestSessionToken(payload: GalleryGuestSessionPayload): string {
  return jwt.sign(
    { shareToken: payload.shareToken, galleryId: payload.galleryId },
    env.JWT_GALLERY_SECRET,
    {
      subject: payload.sessionId,
      expiresIn: '7d',
      issuer: GALLERY_TOKEN_ISSUER,
      audience: GALLERY_GUEST_AUDIENCE,
      algorithm: 'HS256',
    }
  );
}

export function verifyGalleryGuestSessionToken(token: string): GalleryGuestSessionPayload {
  const decoded = jwt.verify(token, env.JWT_GALLERY_SECRET, {
    issuer: GALLERY_TOKEN_ISSUER,
    audience: GALLERY_GUEST_AUDIENCE,
    algorithms: ['HS256'],
  });
  if (
    typeof decoded === 'string' ||
    typeof decoded.sub !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(decoded.sub) ||
    typeof decoded.shareToken !== 'string' ||
    typeof decoded.galleryId !== 'string'
  ) {
    throw new Error('Invalid gallery guest session claims');
  }
  return {
    sessionId: decoded.sub,
    shareToken: decoded.shareToken,
    galleryId: decoded.galleryId,
  };
}

export function getGalleryAccessCookieName(shareToken: string): string {
  return `phx_gallery_access_${hashToken(shareToken).slice(0, 16)}`;
}

export function getGalleryGuestCookieName(shareToken: string): string {
  return `phx_gallery_guest_${hashToken(shareToken).slice(0, 16)}`;
}

export function getGalleryCookieOptions(shareToken: string, maxAge: number): CookieOptions {
  return {
    httpOnly: true,
    secure: env.isProd,
    sameSite: env.isProd ? 'none' : 'lax',
    maxAge,
    path: `/api/public/galleries/${shareToken}`,
  };
}

export const REFRESH_COOKIE_NAME = 'refreshToken';
export const ADMIN_ACCESS_COOKIE_NAME = 'phx_admin_access';
export const ADMIN_REFRESH_COOKIE_NAME = 'phx_admin_refresh';

export function getRefreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.isProd,
    sameSite: env.isProd ? 'none' : 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  };
}

export function getAdminCookieOptions(maxAgeMs: number): CookieOptions {
  return {
    httpOnly: true,
    secure: env.isProd,
    sameSite: env.isProd ? 'strict' : 'lax',
    maxAge: maxAgeMs,
    path: '/api/admin',
  };
}

export function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE_NAME, token, getRefreshCookieOptions());
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.isProd,
    sameSite: env.isProd ? 'none' : 'lax',
    path: '/',
  });
}

export function setAdminSessionCookies(res: Response, accessToken: string, refreshToken: string): void {
  res.cookie(
    ADMIN_ACCESS_COOKIE_NAME,
    accessToken,
    getAdminCookieOptions(env.ADMIN_SESSION_MINUTES * 60 * 1000)
  );
  res.cookie(
    ADMIN_REFRESH_COOKIE_NAME,
    refreshToken,
    getAdminCookieOptions(env.ADMIN_REFRESH_HOURS * 60 * 60 * 1000)
  );
}

export function clearAdminSessionCookies(res: Response): void {
  const opts: CookieOptions = {
    httpOnly: true,
    secure: env.isProd,
    sameSite: env.isProd ? 'strict' : 'lax',
    path: '/api/admin',
  };
  res.clearCookie(ADMIN_ACCESS_COOKIE_NAME, opts);
  res.clearCookie(ADMIN_REFRESH_COOKIE_NAME, opts);
}

export function parseUserAgent(ua?: string): { deviceType: string; browser: string } {
  const s = (ua || '').toLowerCase();
  let deviceType = 'Desktop';
  if (/ipad|tablet/.test(s)) deviceType = 'Tablet';
  else if (/mobile|iphone|android/.test(s)) deviceType = 'Mobile';
  else if (/node|curl|postman|undici|axios/.test(s)) deviceType = 'API Client';

  let browser = 'Unknown';
  if (s.includes('edg/')) browser = 'Microsoft Edge';
  else if (s.includes('chrome/') && !s.includes('edg/')) browser = 'Google Chrome';
  else if (s.includes('firefox/')) browser = 'Mozilla Firefox';
  else if (s.includes('safari/') && !s.includes('chrome/')) browser = 'Apple Safari';
  else if (s.includes('node') || s.includes('undici')) browser = 'Node Fetch';
  else if (ua) browser = ua.slice(0, 32);

  return { deviceType, browser };
}

export function serializeUserSafe(user: IUser, studio?: IStudio | null) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    studioId: user.studioId ? String(user.studioId) : null,
    studioName: studio?.name || null,
    planId: studio?.planId || null,
    emailVerified: user.emailVerified,
    mfaEnabled: Boolean(user.mfaEnabled),
    isSuspended: user.isSuspended,
    avatarUrl: user.avatarUrl || null,
    lastLoginAt: user.lastLoginAt || null,
    lastActivityAt: user.lastActivityAt || user.lastLoginAt || null,
    createdAt: user.createdAt,
    studio: studio
      ? {
          id: String(studio._id),
          name: studio.name,
          slug: studio.slug,
          planId: studio.planId,
          billingCycle: studio.billingCycle,
          subscriptionStatus: studio.subscriptionStatus,
          storageUsedBytes: studio.storageUsedBytes,
          storageQuotaBytes: studio.storageQuotaBytes,
          maxGalleries: studio.maxGalleries,
          whiteLabelEnabled: studio.whiteLabelEnabled,
        }
      : null,
  };
}

export async function issueUserSession(params: {
  user: IUser;
  req: Request;
  res: Response;
  existingFamilyId?: string;
}): Promise<{ accessToken: string; refreshToken: string; sessionId: string }> {
  const { user, req, res, existingFamilyId } = params;
  const familyId = existingFamilyId || crypto.randomUUID();
  const jti = crypto.randomUUID();
  const userAgent = req.headers['user-agent'];
  const { deviceType, browser } = parseUserAgent(userAgent);

  const accessToken = signAccessToken({
    sub: String(user._id),
    email: user.email,
    role: user.role,
    studioId: user.studioId ? String(user.studioId) : undefined,
    sessionId: familyId,
  });

  const refreshToken = signRefreshToken({
    sub: String(user._id),
    familyId,
    jti,
  });

  const tokenHash = hashToken(refreshToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  user.refreshTokens = [
    ...user.refreshTokens.filter((t) => t.expiresAt > now).slice(-9),
    {
      tokenHash,
      familyId,
      expiresAt,
      createdAt: now,
      lastActiveAt: now,
      userAgent,
      deviceType,
      browser,
      ipAddress: req.ip,
    },
  ];
  user.lastLoginAt = now;
  user.lastActivityAt = now;
  await user.save();

  setRefreshCookie(res, refreshToken);
  return { accessToken, refreshToken, sessionId: familyId };
}

export async function issueAdminSession(params: {
  user: IUser;
  req: Request;
  res: Response;
  existingFamilyId?: string;
}): Promise<{ accessToken: string; refreshToken: string; sessionId: string }> {
  const { user, req, res, existingFamilyId } = params;
  const familyId = existingFamilyId || crypto.randomUUID();
  const jti = crypto.randomUUID();
  const userAgent = req.headers['user-agent'];
  const { deviceType, browser } = parseUserAgent(userAgent);

  const accessToken = signAdminAccessToken({
    sub: String(user._id),
    email: user.email,
    role: 'super_admin',
    sessionId: familyId,
    mfaVerified: true,
  });

  const refreshToken = signRefreshToken({
    sub: String(user._id),
    familyId,
    jti,
  });

  const tokenHash = hashToken(refreshToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + env.ADMIN_REFRESH_HOURS * 60 * 60 * 1000);

  user.refreshTokens = [
    ...user.refreshTokens.filter((t) => t.expiresAt > now).slice(-5),
    {
      tokenHash,
      familyId,
      expiresAt,
      createdAt: now,
      lastActiveAt: now,
      userAgent,
      deviceType,
      browser,
      ipAddress: req.ip,
    },
  ];
  user.lastLoginAt = now;
  user.lastActivityAt = now;
  user.mfaVerifiedAt = now;
  await user.save();

  setAdminSessionCookies(res, accessToken, refreshToken);
  return { accessToken, refreshToken, sessionId: familyId };
}

export async function loadUserStudio(user: IUser): Promise<IStudio | null> {
  return user.studioId ? Studio.findById(user.studioId) : null;
}
