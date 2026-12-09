import assert from 'assert';
import crypto from 'crypto';
import http from 'http';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../app';
import { env } from '../config/env';

function totp(secret: string): string {
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = secret.replace(/=+$/g, '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const c of clean) {
    const idx = alpha.indexOf(c);
    if (idx !== -1) bits += idx.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)));
  const hmac = crypto.createHmac('sha1', Buffer.from(bytes)).update(msg).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[off] & 0x7f) << 24) |
      ((hmac[off + 1] & 0xff) << 16) |
      ((hmac[off + 2] & 0xff) << 8) |
      (hmac[off + 3] & 0xff)) %
    1000000;
  return String(code).padStart(6, '0');
}

async function run() {
  // 1. Live proxy checks on :5173 and :5174
  const s5173 = (await (await fetch('http://localhost:5173/api/admin/auth/bootstrap-status')).json()) as {
    bootstrapAvailable: boolean;
  };
  const s5174 = (await (await fetch('http://localhost:5174/api/admin/auth/bootstrap-status')).json()) as {
    bootstrapAvailable: boolean;
  };
  assert.strictEqual(s5173.bootstrapAvailable, false);
  assert.strictEqual(s5174.bootstrapAvailable, false);

  // 2. Isolated MongoMemoryServer test for zero-admin bootstrap + existing-admin recovery
  const mongod = await MongoMemoryServer.create({ instance: { dbName: 'phoenixora_recovery_test' } });
  await mongoose.connect(mongod.getUri());
  const prevBoot = env.ADMIN_BOOTSTRAP_TOKEN;
  const prevRec = env.ADMIN_RECOVERY_TOKEN;
  env.ADMIN_BOOTSTRAP_TOKEN = 'boot_token_24_chars_minimum_secret_01';
  env.ADMIN_RECOVERY_TOKEN = 'rec_token_24_chars_minimum_secret_02';

  const server = http.createServer(createApp());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;

  try {
    // Public registration cannot create super_admin
    const pubReg = await fetch(base + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Attacker',
        email: 'atk@test.io',
        password: 'Password@1234',
        role: 'super_admin',
      }),
    });
    assert.strictEqual(pubReg.status, 400);

    // Zero-admin state -> bootstrapAvailable true
    const st0 = (await (await fetch(base + '/api/admin/auth/bootstrap-status')).json()) as {
      bootstrapAvailable: boolean;
      recoveryEnabled: boolean;
    };
    assert.strictEqual(st0.bootstrapAvailable, true);
    assert.strictEqual(st0.recoveryEnabled, true);

    // Bad setup token denied (403)
    const badBoot = await fetch(base + '/api/admin/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupToken: 'wrong_token_24_chars_minimum_secret_00',
        name: 'Owner',
        email: 'owner@phx.io',
        password: 'OwnerStrong@2026!',
      }),
    });
    assert.strictEqual(badBoot.status, 403);

    // Valid one-time bootstrap -> mandatory MFA enrollment
    const goodBoot = await fetch(base + '/api/admin/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupToken: env.ADMIN_BOOTSTRAP_TOKEN,
        name: 'Platform Owner',
        email: 'owner@phx.io',
        password: 'OwnerStrong@2026!',
      }),
    });
    assert.strictEqual(goodBoot.status, 201);
    const bootJson = (await goodBoot.json()) as {
      mfaEnrollmentRequired: boolean;
      challengeToken: string;
      manualSecret: string;
    };
    assert.strictEqual(bootJson.mfaEnrollmentRequired, true);
    assert(bootJson.manualSecret);

    // Repeat bootstrap immediately disabled (409) and bootstrapAvailable false
    const st1 = (await (await fetch(base + '/api/admin/auth/bootstrap-status')).json()) as {
      bootstrapAvailable: boolean;
    };
    assert.strictEqual(st1.bootstrapAvailable, false);
    const repeatBoot = await fetch(base + '/api/admin/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupToken: env.ADMIN_BOOTSTRAP_TOKEN,
        name: 'Second',
        email: 'second@phx.io',
        password: 'OwnerStrong@2026!',
      }),
    });
    assert.strictEqual(repeatBoot.status, 409);

    // Enroll MFA -> get session cookies -> access /api/admin/overview
    const enrollRes = await fetch(base + '/api/admin/auth/mfa/enroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeToken: bootJson.challengeToken, code: totp(bootJson.manualSecret) }),
    });
    assert.strictEqual(enrollRes.status, 200);
    const enrollCookies = enrollRes.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    const ov1 = await fetch(base + '/api/admin/overview', { headers: { Cookie: enrollCookies } });
    assert.strictEqual(ov1.status, 200);

    // Existing-admin password recovery: wrong token rejected (403), wrong MFA code rejected (401)
    const badRecToken = await fetch(base + '/api/admin/auth/recover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recoveryToken: 'bad_rec_token_24_chars_minimum_secret_00',
        email: 'owner@phx.io',
        mfaCode: totp(bootJson.manualSecret),
        newPassword: 'NewOwnerStrong@2026!',
      }),
    });
    assert.strictEqual(badRecToken.status, 403);

    const badRecMfa = await fetch(base + '/api/admin/auth/recover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recoveryToken: env.ADMIN_RECOVERY_TOKEN,
        email: 'owner@phx.io',
        mfaCode: '000000',
        newPassword: 'NewOwnerStrong@2026!',
      }),
    });
    assert.strictEqual(badRecMfa.status, 401);

    // Valid recovery rotates password & revokes prior admin session
    const goodRec = await fetch(base + '/api/admin/auth/recover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recoveryToken: env.ADMIN_RECOVERY_TOKEN,
        email: 'owner@phx.io',
        mfaCode: totp(bootJson.manualSecret),
        newPassword: 'NewOwnerStrong@2026!',
      }),
    });
    assert.strictEqual(goodRec.status, 200);

    // Prior session invalidated
    const ovRevoked = await fetch(base + '/api/admin/overview', { headers: { Cookie: enrollCookies } });
    assert.strictEqual(ovRevoked.status, 401);

    // Old password rejected, new password + MFA succeeds -> dashboard accessible
    const oldLogin = await fetch(base + '/api/admin/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@phx.io', password: 'OwnerStrong@2026!' }),
    });
    assert.strictEqual(oldLogin.status, 401);

    const newLogin = await fetch(base + '/api/admin/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'owner@phx.io', password: 'NewOwnerStrong@2026!' }),
    });
    assert.strictEqual(newLogin.status, 200);
    const newLoginJson = (await newLogin.json()) as { mfaRequired: boolean; challengeToken: string };
    assert.strictEqual(newLoginJson.mfaRequired, true);

    const mfaLogin = await fetch(base + '/api/admin/auth/mfa/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeToken: newLoginJson.challengeToken, code: totp(bootJson.manualSecret) }),
    });
    assert.strictEqual(mfaLogin.status, 200);
    const newCookies = mfaLogin.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    const ov2 = await fetch(base + '/api/admin/overview', { headers: { Cookie: newCookies } });
    assert.strictEqual(ov2.status, 200);

    console.log('ALL_RECOVERY_BOOTSTRAP_MFA_TESTS_PASSED');
  } finally {
    env.ADMIN_BOOTSTRAP_TOKEN = prevBoot;
    env.ADMIN_RECOVERY_TOKEN = prevRec;
    await new Promise<void>((r) => server.close(() => r()));
    await mongoose.disconnect();
    await mongod.stop();
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
