import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { AppError } from './errorHandler';
import { recordActivity } from '../services/activity';

interface JwkEntry {
  kid?: string;
  kty: string;
  n?: string;
  e?: string;
  alg?: string;
}

let cachedCerts: { keys: JwkEntry[]; fetchedAt: number } | null = null;

async function fetchCloudflareAccessJwks(teamDomain: string): Promise<JwkEntry[]> {
  const now = Date.now();
  if (cachedCerts && now - cachedCerts.fetchedAt < 10 * 60 * 1000) {
    return cachedCerts.keys;
  }
  const normalizedDomain = teamDomain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const res = await fetch(`https://${normalizedDomain}/cdn-cgi/access/certs`);
  if (!res.ok) {
    throw new Error(`Failed to fetch Cloudflare Access JWKS (${res.status})`);
  }
  const json = (await res.json()) as { keys?: JwkEntry[] };
  const keys = json.keys || [];
  cachedCerts = { keys, fetchedAt: now };
  return keys;
}

function decodeBase64Url(str: string): Buffer {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

async function verifyCloudflareAccessJwt(token: string): Promise<{ email?: string; aud?: string | string[]; exp?: number }> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed CF Access JWT');

  const header = JSON.parse(decodeBase64Url(parts[0]).toString('utf8')) as { kid?: string; alg?: string };
  const payload = JSON.parse(decodeBase64Url(parts[1]).toString('utf8')) as {
    email?: string;
    aud?: string | string[];
    exp?: number;
    iss?: string;
  };

  if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
    throw new Error('CF Access JWT expired');
  }

  const audList = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
  if (env.CF_ACCESS_AUD && !audList.includes(env.CF_ACCESS_AUD)) {
    throw new Error('CF Access AUD mismatch');
  }

  const keys = await fetchCloudflareAccessJwks(env.CF_ACCESS_TEAM_DOMAIN);
  const matchingKey = keys.find((k) => !header.kid || k.kid === header.kid);
  if (!matchingKey) {
    throw new Error('No matching CF Access public JWK');
  }

  const pubKey = crypto.createPublicKey({ key: matchingKey as crypto.JsonWebKey, format: 'jwk' });
  const sigOk = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${parts[0]}.${parts[1]}`),
    pubKey,
    decodeBase64Url(parts[2])
  );
  if (!sigOk) {
    throw new Error('Invalid CF Access JWT signature');
  }

  return payload;
}

/**
 * Defense-in-depth gate mounted on /api/admin/*.
 * 1. In production, enforces origin separation (ADMIN_ALLOWED_ORIGINS, e.g. https://admin.phoenixora.com).
 * 2. When CF_ACCESS_ENABLED=true, cryptographically verifies Cloudflare Zero Trust Cf-Access-Jwt-Assertion
 *    and optional CF_ACCESS_ALLOWED_EMAILS allowlist before any admin auth/handler runs.
 */
export async function zeroTrustAdminGate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const origin = req.headers.origin;
    if (env.isProd && origin && !env.ADMIN_ALLOWED_ORIGINS.includes(origin)) {
      await recordActivity({
        action: 'admin.blocked_origin',
        resourceType: 'Security',
        details: { origin, path: req.originalUrl },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      });
      throw new AppError('Admin portal access denied from this origin.', 403, 'ADMIN_ORIGIN_DENIED');
    }

    if (env.CF_ACCESS_ENABLED) {
      const cfAssertion = req.headers['cf-access-jwt-assertion'] as string | undefined;
      if (!cfAssertion) {
        await recordActivity({
          action: 'admin.zero_trust_missing_assertion',
          resourceType: 'Security',
          details: { path: req.originalUrl },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        });
        throw new AppError('Zero Trust identity assertion required.', 403, 'ZERO_TRUST_REQUIRED');
      }

      const claims = await verifyCloudflareAccessJwt(cfAssertion);
      const cfEmail = (claims.email || '').toLowerCase();
      if (env.CF_ACCESS_ALLOWED_EMAILS.length > 0 && !env.CF_ACCESS_ALLOWED_EMAILS.includes(cfEmail)) {
        await recordActivity({
          actorEmail: cfEmail,
          action: 'admin.zero_trust_identity_denied',
          resourceType: 'Security',
          details: { path: req.originalUrl },
          ipAddress: req.ip,
        });
        throw new AppError('Identity not authorized for PHOENIXORA Admin.', 403, 'ZERO_TRUST_IDENTITY_DENIED');
      }
    }

    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    next(new AppError('Zero Trust verification failed.', 403, 'ZERO_TRUST_DENIED'));
  }
}
