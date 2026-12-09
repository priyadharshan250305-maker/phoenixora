import assert from 'assert';
import crypto from 'crypto';
import http from 'http';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import { createApp } from '../app';
import { env } from '../config/env';
import { CANONICAL_PLANS } from '../config/plans';
import {
  FileModel,
  Payment,
  Photo,
  PlatformInvoice,
  StorageUsage,
  Studio,
  Subscription,
  WebhookEvent,
} from '../models';
import {
  computeRazorpaySubscriptionSignature,
  getActiveWebhookSecret,
} from '../services/razorpay';
import { seedDemoDataIfEmpty } from '../services/seed';

// Valid 1x1 JPEG bytes
const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64'
);

function generateTotp(secretBase32: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = secretBase32.replace(/=+$/g, '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx !== -1) bits += idx.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  const key = Buffer.from(bytes);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1000000;
  return String(code).padStart(6, '0');
}

function signWebhookBody(rawBody: Buffer): string {
  return crypto.createHmac('sha256', getActiveWebhookSecret()).update(rawBody).digest('hex');
}

async function run() {
  const mongod = await MongoMemoryServer.create({ instance: { dbName: 'phoenixora_test_suite' } });
  await mongoose.connect(mongod.getUri());
  await seedDemoDataIfEmpty();

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  // Override APP_URL for local-signed URLs in this ephemeral port
  const prevAppUrl = env.APP_URL;
  (env as { APP_URL: string }).APP_URL = baseUrl;

  try {
    console.log('1. Testing Studio registration & Subscription/StorageUsage initialization...');
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Studio Owner A',
        email: 'owner-a@test.io',
        password: 'Password@1234',
        studioName: 'Alpha Lens Studio',
      }),
    });
    assert.strictEqual(regA.status, 201, 'Studio A register must succeed');
    const dataA = (await regA.json()) as { accessToken: string; user: { studioId: string } };
    const tokenA = dataA.accessToken;
    const studioAId = dataA.user.studioId;

    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Studio Owner B',
        email: 'owner-b@test.io',
        password: 'Password@1234',
        studioName: 'Beta Frame Studio',
      }),
    });
    assert.strictEqual(regB.status, 201, 'Studio B register must succeed');
    const dataB = (await regB.json()) as { accessToken: string };
    const tokenB = dataB.accessToken;

    const authHeadersA = { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' };
    const authHeadersB = { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'application/json' };

    const curInitRes = await fetch(`${baseUrl}/api/subscriptions/current`, { headers: authHeadersA });
    assert.strictEqual(curInitRes.status, 200);
    const curInit = (await curInitRes.json()) as {
      subscription: { planId: string; status: string };
      storageUsage: { totalQuota: number; usedStorage: number; reservedStorage: number };
    };
    assert.strictEqual(curInit.subscription.planId, 'free');
    assert.strictEqual(curInit.storageUsage.totalQuota, CANONICAL_PLANS.free.storageQuotaBytes);

    console.log('2. Testing Razorpay Subscription create + bad signature rejection + valid verify...');
    const createSubRes = await fetch(`${baseUrl}/api/subscriptions/create`, {
      method: 'POST',
      headers: authHeadersA,
      body: JSON.stringify({ planId: 'starter', billingCycle: 'monthly' }),
    });
    assert.strictEqual(createSubRes.status, 201);
    const createSubData = (await createSubRes.json()) as {
      subscriptionId: string;
      amountInr: number;
      mode: string;
    };
    assert.strictEqual(createSubData.amountInr, 149);
    assert(createSubData.subscriptionId, 'subscriptionId must be returned');

    // Reject spoofed signature (never activate on invalid signature)
    const badVerifyRes = await fetch(`${baseUrl}/api/subscriptions/verify`, {
      method: 'POST',
      headers: authHeadersA,
      body: JSON.stringify({
        razorpay_payment_id: 'pay_spoof_123',
        razorpay_subscription_id: createSubData.subscriptionId,
        razorpay_signature: 'invalid_hex_signature',
        planId: 'starter',
        billingCycle: 'monthly',
      }),
    });
    assert.strictEqual(badVerifyRes.status, 400, 'Spoofed signature must be rejected');

    // Valid HMAC-SHA256 verification
    const payId1 = `pay_test_${crypto.randomBytes(6).toString('hex')}`;
    const validSig = computeRazorpaySubscriptionSignature(createSubData.subscriptionId, payId1);
    const verifyRes = await fetch(`${baseUrl}/api/subscriptions/verify`, {
      method: 'POST',
      headers: authHeadersA,
      body: JSON.stringify({
        razorpay_payment_id: payId1,
        razorpay_subscription_id: createSubData.subscriptionId,
        razorpay_signature: validSig,
        planId: 'starter',
        billingCycle: 'monthly',
      }),
    });
    assert.strictEqual(verifyRes.status, 200);
    const verifyData = (await verifyRes.json()) as {
      verified: boolean;
      subscription: { planId: string; status: string };
      invoiceNumber: string;
    };
    assert.strictEqual(verifyData.verified, true);
    assert.strictEqual(verifyData.subscription.planId, 'starter');
    assert(verifyData.invoiceNumber.startsWith('PHX-SAAS-'), 'Receipt invoice must be generated');

    const usageAfterUpgrade = await StorageUsage.findOne({ studioId: studioAId }).lean();
    assert.strictEqual(usageAfterUpgrade?.totalQuota, CANONICAL_PLANS.starter.storageQuotaBytes);

    console.log('3. Testing Failed Payment webhook + Grace Period + Duplicate Webhook idempotency...');
    // Reject invalid webhook signature
    const badWhRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'tampered' },
      body: JSON.stringify({ event: 'payment.failed' }),
    });
    assert.strictEqual(badWhRes.status, 400);

    const failedPayload = Buffer.from(
      JSON.stringify({
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: 'pay_failed_001',
              subscription_id: createSubData.subscriptionId,
              amount: 14900,
              method: 'card',
              error_description: 'Insufficient funds',
              notes: { studioId: studioAId },
            },
          },
        },
      })
    );
    const whHeadersFailed = {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signWebhookBody(failedPayload),
      'x-razorpay-event-id': 'evt_failed_001',
    };

    const failWh1 = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: whHeadersFailed,
      body: failedPayload,
    });
    assert.strictEqual(failWh1.status, 200);
    const failWh1Json = (await failWh1.json()) as { duplicate: boolean };
    assert.strictEqual(failWh1Json.duplicate, false);

    // Duplicate delivery of exact same webhook
    const failWh2 = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: whHeadersFailed,
      body: failedPayload,
    });
    assert.strictEqual(failWh2.status, 200);
    const failWh2Json = (await failWh2.json()) as { duplicate: boolean };
    assert.strictEqual(failWh2Json.duplicate, true, 'Duplicate webhook must be deduplicated');

    const subAfterFail = await Subscription.findOne({ studioId: studioAId }).lean();
    assert.strictEqual(subAfterFail?.status, 'grace_period');
    assert(subAfterFail?.gracePeriodEnd, 'gracePeriodEnd must be set');
    assert.strictEqual(await WebhookEvent.countDocuments({ eventId: 'evt_failed_001' }), 1);

    console.log('4. Testing Subscription Renewal webhook...');
    const nowSec = Math.floor(Date.now() / 1000);
    const renewEndSec = nowSec + 35 * 24 * 60 * 60;
    const renewPayload = Buffer.from(
      JSON.stringify({
        event: 'subscription.charged',
        payload: {
          payment: {
            entity: {
              id: 'pay_renew_002',
              subscription_id: createSubData.subscriptionId,
              amount: 14900,
              method: 'upi',
              notes: { studioId: studioAId, planId: 'starter', billingCycle: 'monthly' },
            },
          },
          subscription: {
            entity: {
              id: createSubData.subscriptionId,
              current_start: nowSec,
              current_end: renewEndSec,
              notes: { studioId: studioAId, planId: 'starter', billingCycle: 'monthly' },
            },
          },
        },
      })
    );
    const renewWh = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': signWebhookBody(renewPayload),
        'x-razorpay-event-id': 'evt_renew_002',
      },
      body: renewPayload,
    });
    assert.strictEqual(renewWh.status, 200);
    const subAfterRenew = await Subscription.findOne({ studioId: studioAId }).lean();
    assert.strictEqual(subAfterRenew?.status, 'active');
    assert(!subAfterRenew?.gracePeriodEnd, 'gracePeriodEnd must clear on renewal');

    const histRes = await fetch(`${baseUrl}/api/subscriptions/history`, { headers: authHeadersA });
    const histJson = (await histRes.json()) as { payments: Array<{ status: string }>; invoices: Array<unknown> };
    assert(histJson.payments.some((p) => p.status === 'captured'));
    assert(histJson.payments.some((p) => p.status === 'failed'));
    assert(histJson.invoices.length >= 2, 'Receipts should be created for initial + renewal');

    console.log('5. Testing Subscription Cancellation...');
    const cancelRes = await fetch(`${baseUrl}/api/subscriptions/cancel`, {
      method: 'POST',
      headers: authHeadersA,
    });
    assert.strictEqual(cancelRes.status, 200);
    const cancelJson = (await cancelRes.json()) as { cancelAtPeriodEnd: boolean; subscriptionStatus: string };
    assert.strictEqual(cancelJson.cancelAtPeriodEnd, true);
    assert.strictEqual(cancelJson.subscriptionStatus, 'canceled');

    // Reactivate Studio A to starter active for storage tests
    await Studio.findByIdAndUpdate(studioAId, { subscriptionStatus: 'active', cancelAtPeriodEnd: false });
    await Subscription.findOneAndUpdate({ studioId: studioAId }, { status: 'active', cancelAtPeriodEnd: false });

    console.log('6 & 7. Testing Storage Quota Enforcement, Simultaneous Upload Concurrency & Expired Plan...');
    // Set Studio B (Free 2 GB) usedStorage so only 10,000 bytes remain
    const freeQuota = CANONICAL_PLANS.free.storageQuotaBytes;
    const studioBUser = (await fetch(`${baseUrl}/api/subscriptions/current`, { headers: authHeadersB }).then((r) =>
      r.json()
    )) as { storageUsage: { studioId: string } };
    const studioBId = studioBUser.storageUsage.studioId;

    await StorageUsage.findOneAndUpdate(
      { studioId: studioBId },
      { usedStorage: freeQuota - 10000, reservedStorage: 0, remainingStorage: 10000 }
    );

    // Fire 3 concurrent upload-url requests of 6,000 bytes each (18,000 total > 10,000 remaining!)
    const concurrentUploads = await Promise.all(
      [1, 2, 3].map((idx) =>
        fetch(`${baseUrl}/api/storage/upload-url`, {
          method: 'POST',
          headers: authHeadersB,
          body: JSON.stringify({
            filename: `concurrent-${idx}.jpg`,
            mimeType: 'image/jpeg',
            sizeBytes: 6000,
          }),
        })
      )
    );
    const statuses = concurrentUploads.map((r) => r.status).sort();
    assert.deepStrictEqual(
      statuses,
      [201, 413, 413],
      `Concurrent uploads must allow strictly 1 (201) and block 2 (413), got ${statuses.join(',')}`
    );

    const usageBPostRace = await StorageUsage.findOne({ studioId: studioBId }).lean();
    assert.strictEqual(usageBPostRace?.reservedStorage, 6000, 'Reserved storage must equal exactly 6000');
    assert.strictEqual(usageBPostRace?.remainingStorage, 4000, 'Remaining storage must equal 4000');

    // Single upload beyond remaining limit (5000 > 4000)
    const overLimitRes = await fetch(`${baseUrl}/api/storage/upload-url`, {
      method: 'POST',
      headers: authHeadersB,
      body: JSON.stringify({ filename: 'too-big.jpg', mimeType: 'image/jpeg', sizeBytes: 5000 }),
    });
    assert.strictEqual(overLimitRes.status, 413);

    // Disallowed file extension
    const badExtRes = await fetch(`${baseUrl}/api/storage/upload-url`, {
      method: 'POST',
      headers: authHeadersA,
      body: JSON.stringify({ filename: 'malware.exe', mimeType: 'application/octet-stream', sizeBytes: 500 }),
    });
    assert.strictEqual(badExtRes.status, 400);

    // Expired subscription rejection (402)
    await Subscription.findOneAndUpdate({ studioId: studioBId }, { planId: 'starter', status: 'expired' });
    await Studio.findByIdAndUpdate(studioBId, { planId: 'starter', subscriptionStatus: 'expired' });
    const expiredUploadRes = await fetch(`${baseUrl}/api/storage/upload-url`, {
      method: 'POST',
      headers: authHeadersB,
      body: JSON.stringify({ filename: 'blocked.jpg', mimeType: 'image/jpeg', sizeBytes: 500 }),
    });
    assert.strictEqual(expiredUploadRes.status, 402);

    console.log('8 & 9. Testing Upload, Completion, Thumbnail, Secure Download, Cross-Studio Isolation & Delete...');
    const upInitRes = await fetch(`${baseUrl}/api/storage/upload-url`, {
      method: 'POST',
      headers: authHeadersA,
      body: JSON.stringify({
        filename: 'wedding-hero.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: TINY_JPEG.length,
      }),
    });
    assert.strictEqual(upInitRes.status, 201);
    const upInit = (await upInitRes.json()) as {
      fileId: string;
      photoId: string;
      uploadUrl: string;
    };

    const putRes = await fetch(upInit.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg' },
      body: TINY_JPEG,
    });
    assert.strictEqual(putRes.status, 200);

    const compRes = await fetch(`${baseUrl}/api/storage/complete-upload`, {
      method: 'POST',
      headers: authHeadersA,
      body: JSON.stringify({ fileId: upInit.fileId }),
    });
    assert.strictEqual(compRes.status, 200);
    const compData = (await compRes.json()) as {
      file: { uploadStatus: string; fileSize: number };
      storageUsage: { usedStorage: number; reservedStorage: number };
    };
    assert.strictEqual(compData.file.uploadStatus, 'completed');
    assert.strictEqual(compData.storageUsage.usedStorage, TINY_JPEG.length);
    assert.strictEqual(compData.storageUsage.reservedStorage, 0);

    // Secure download URL
    const dlUrlRes = await fetch(`${baseUrl}/api/storage/download-url?fileId=${upInit.fileId}&download=1`, {
      headers: authHeadersA,
    });
    assert.strictEqual(dlUrlRes.status, 200);
    const dlUrlJson = (await dlUrlRes.json()) as { url: string; expiresInSeconds: number };
    assert.strictEqual(dlUrlJson.expiresInSeconds, 300);

    const dlFileRes = await fetch(dlUrlJson.url);
    assert.strictEqual(dlFileRes.status, 200);
    const downloadedBuf = Buffer.from(await dlFileRes.arrayBuffer());
    assert(downloadedBuf.equals(TINY_JPEG), 'Downloaded bytes must match uploaded JPEG exactly');

    // Tampered token rejected
    const tamperedUrl = new URL(dlUrlJson.url);
    tamperedUrl.searchParams.set('token', `${tamperedUrl.searchParams.get('token') || ''}tampered`);
    const badTokenDl = await fetch(tamperedUrl.toString());
    assert.strictEqual(badTokenDl.status, 403, 'Tampered signed token must return 403');

    // Cross-studio access prevention (Studio B tries Studio A file)
    const crossDl = await fetch(`${baseUrl}/api/storage/download-url?fileId=${upInit.fileId}`, {
      headers: authHeadersB,
    });
    assert.strictEqual(crossDl.status, 404, 'Cross-studio download-url must return 404');

    const crossDel = await fetch(`${baseUrl}/api/storage/files/${upInit.fileId}`, {
      method: 'DELETE',
      headers: authHeadersB,
    });
    assert.strictEqual(crossDel.status, 404, 'Cross-studio delete must return 404');

    // Studio A deletes its own file -> storage usage decrements cleanly
    const delRes = await fetch(`${baseUrl}/api/storage/files/${upInit.fileId}`, {
      method: 'DELETE',
      headers: authHeadersA,
    });
    assert.strictEqual(delRes.status, 200);
    const delJson = (await delRes.json()) as { storageUsage: { usedStorage: number } };
    assert.strictEqual(delJson.storageUsage.usedStorage, 0);
    assert.strictEqual(await FileModel.countDocuments({ _id: upInit.fileId }), 0);
    assert.strictEqual(await Photo.countDocuments({ _id: upInit.photoId }), 0);

    console.log('10. Testing Cloudflare R2 S3Client Presigned & HeadObject/Thumbnail/Delete Pipeline...');
    const sentCommands: string[] = [];
    const origSend = S3Client.prototype.send;
    const origAcc = env.R2_ACCOUNT_ID;
    const origKey = env.R2_ACCESS_KEY_ID;
    const origSec = env.R2_SECRET_ACCESS_KEY;

    (env as { R2_ACCOUNT_ID: string; R2_ACCESS_KEY_ID: string; R2_SECRET_ACCESS_KEY: string }).R2_ACCOUNT_ID =
      'test_r2_account';
    (env as { R2_ACCESS_KEY_ID: string }).R2_ACCESS_KEY_ID = 'test_r2_key';
    (env as { R2_SECRET_ACCESS_KEY: string }).R2_SECRET_ACCESS_KEY = 'test_r2_secret';

    S3Client.prototype.send = (async function (command: unknown) {
      const name = (command as { constructor: { name: string } }).constructor.name;
      sentCommands.push(name);
      if (command instanceof HeadObjectCommand) {
        return { ContentLength: TINY_JPEG.length };
      }
      if (command instanceof GetObjectCommand) {
        return { Body: Readable.from([TINY_JPEG]) };
      }
      if (command instanceof PutObjectCommand || command instanceof DeleteObjectCommand) {
        return {};
      }
      return {};
    }) as typeof S3Client.prototype.send;

    try {
      const storageSvc = await import('../services/storage');
      const r2Upload = await storageSvc.createSingleUploadTarget({
        photoId: 'r2photo1',
        storageKey: 'studios/test/photos/r2-sample.jpg',
        mimeType: 'image/jpeg',
      });
      assert.strictEqual(r2Upload.provider, 'r2');
      assert(r2Upload.uploadUrl.includes('r2.cloudflarestorage.com'), 'Must generate R2 presigned URL');

      const r2Comp = await storageSvc.completeStorageUpload({
        provider: 'r2',
        storageKey: 'studios/test/photos/r2-sample.jpg',
        thumbnailKey: 'studios/test/thumbs/r2-sample.jpg',
        isStandardImage: true,
      });
      assert.strictEqual(r2Comp.actualSizeBytes, TINY_JPEG.length);
      assert.strictEqual(r2Comp.thumbnailGenerated, true);

      const r2Read = await storageSvc.getPresignedReadUrl({
        photoId: 'r2photo1',
        provider: 'r2',
        storageKey: 'studios/test/photos/r2-sample.jpg',
        expiresInSeconds: 300,
      });
      assert(r2Read.includes('r2.cloudflarestorage.com') && r2Read.includes('X-Amz-Signature'));

      await storageSvc.deleteStorageObject('r2', 'studios/test/photos/r2-sample.jpg');
      assert(sentCommands.includes('HeadObjectCommand'), 'HeadObjectCommand must run');
      assert(sentCommands.includes('GetObjectCommand'), 'GetObjectCommand must run');
      assert(sentCommands.includes('PutObjectCommand'), 'PutObjectCommand (thumbnail) must run');
      assert(sentCommands.includes('DeleteObjectCommand'), 'DeleteObjectCommand must run');
    } finally {
      S3Client.prototype.send = origSend;
      env.R2_ACCOUNT_ID = origAcc;
      env.R2_ACCESS_KEY_ID = origKey;
      env.R2_SECRET_ACCESS_KEY = origSec;
    }

    console.log('11. Testing Admin Dashboard DB Telemetry & Super Admin MFA RBAC...');
    // Studio token must be rejected by /api/admin/overview
    const studioToAdminRes = await fetch(`${baseUrl}/api/admin/overview`, { headers: authHeadersA });
    assert.strictEqual(studioToAdminRes.status, 403, 'Studio token must not access /api/admin/*');

    // Super Admin 2-step MFA login
    const adminLoginRes = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@phoenixora.io', password: 'Admin@123456' }),
    });
    assert.strictEqual(adminLoginRes.status, 200);
    const adminLoginJson = (await adminLoginRes.json()) as { mfaRequired: boolean; challengeToken: string };
    assert.strictEqual(adminLoginJson.mfaRequired, true);

    const mfaRes = await fetch(`${baseUrl}/api/admin/auth/mfa/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeToken: adminLoginJson.challengeToken,
        code: generateTotp(env.ADMIN_SEED_TOTP_SECRET),
      }),
    });
    assert.strictEqual(mfaRes.status, 200);
    const setCookies = mfaRes.headers.getSetCookie ? mfaRes.headers.getSetCookie() : [];
    const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
    assert(cookieHeader.includes('phx_admin_access='), 'HttpOnly admin cookie must be issued');

    const overviewRes = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Cookie: cookieHeader },
    });
    assert.strictEqual(overviewRes.status, 200);
    const overviewJson = (await overviewRes.json()) as {
      overview: {
        totalRevenueInr: number;
        activeSubscriptions: number;
        failedPaymentsCount: number;
        monthlyCloudCostEstimateUsd: number;
        monthlyCloudCostEstimateInr: number;
        recentTransactions: Array<unknown>;
      };
      storageByStudio: Array<unknown>;
    };

    assert(overviewJson.overview.totalRevenueInr >= 298, 'Total revenue must include verified payments');
    assert(overviewJson.overview.activeSubscriptions >= 1);
    assert(overviewJson.overview.failedPaymentsCount >= 1, 'Failed payments count must reflect DB');
    assert(typeof overviewJson.overview.monthlyCloudCostEstimateUsd === 'number');
    assert(typeof overviewJson.overview.monthlyCloudCostEstimateInr === 'number');
    assert(overviewJson.overview.recentTransactions.length >= 1, 'Recent transactions must be populated');
    assert(overviewJson.storageByStudio.length >= 3, 'Storage by studio must reflect DB studios');

    const totalCapturedDb = await Payment.countDocuments({ status: 'captured' });
    const totalInvoicesDb = await PlatformInvoice.countDocuments();
    assert(totalCapturedDb >= 2);
    assert(totalInvoicesDb >= 2);

    console.log('\nALL_11_INTEGRATION_SECURITY_TESTS_PASSED');
  } finally {
    (env as { APP_URL: string }).APP_URL = prevAppUrl;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.disconnect();
    await mongod.stop();
  }
}

run().catch((err) => {
  console.error('INTEGRATION TEST FAILED:', err);
  process.exit(1);
});
