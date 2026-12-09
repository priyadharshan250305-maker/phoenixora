import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSupabaseAdminIdentity } from './auth';
import { AppError } from './errorHandler';

const user = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@example.test',
};

const profile = {
  email: user.email,
  full_name: 'PHOENIXORA Admin',
  account_role: 'super_admin',
  is_suspended: false,
};

const claims = { sub: user.id, aal: 'aal2' };

function assertAppError(action: () => unknown, statusCode: number, code: string): void {
  assert.throws(action, (error: unknown) => {
    assert.ok(error instanceof AppError);
    assert.equal(error.statusCode, statusCode);
    assert.equal(error.code, code);
    return true;
  });
}

test('accepts a verified, unsuspended Supabase Super Admin identity', () => {
  assert.deepEqual(resolveSupabaseAdminIdentity(user, profile, claims), {
    id: user.id,
    email: user.email,
    name: profile.full_name,
    role: 'super_admin',
  });
});

test('rejects users whose profile role is not super_admin', () => {
  assertAppError(
    () => resolveSupabaseAdminIdentity(user, { ...profile, account_role: 'client' }, claims),
    403,
    'ADMIN_ROLE_REQUIRED'
  );
});

test('rejects suspended profiles and mismatched auth email', () => {
  assertAppError(
    () => resolveSupabaseAdminIdentity(user, { ...profile, is_suspended: true }, claims),
    403,
    'ACCOUNT_SUSPENDED'
  );
  assertAppError(
    () => resolveSupabaseAdminIdentity(user, { ...profile, email: 'other@example.com' }, claims),
    403,
    'ADMIN_IDENTITY_MISMATCH'
  );
});

test('requires a matching Supabase token subject and aal2', () => {
  assertAppError(
    () => resolveSupabaseAdminIdentity(user, profile, { ...claims, sub: 'other-user' }),
    401,
    'ADMIN_SESSION_INVALID'
  );
  assertAppError(
    () => resolveSupabaseAdminIdentity(user, profile, { ...claims, aal: 'aal1' }),
    403,
    'MFA_REQUIRED'
  );
});

test('rejects a missing profile', () => {
  assertAppError(() => resolveSupabaseAdminIdentity(user, null, claims), 403, 'ADMIN_ROLE_REQUIRED');
});
