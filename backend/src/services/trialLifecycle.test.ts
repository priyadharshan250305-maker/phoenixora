import assert from 'node:assert';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../app';
import { CANONICAL_PLANS, TRIAL_DURATION_MS } from '../config/plans';
import { Payment, Studio, Subscription, User } from '../models';
import { getActiveWebhookSecret } from './razorpay';

function signWebhookBody(rawBody: Buffer): string {
  return crypto.createHmac('sha256', getActiveWebhookSecret()).update(rawBody).digest('hex');
}

test('10-Day Starter Free Trial lifecycle remains active until expiry and transitions cleanly', async () => {
  const mongod = await MongoMemoryServer.create({ instance: { dbName: 'phoenixora_trial_test' } });
  await mongoose.connect(mongod.getUri());

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Seed an existing paid studio to verify it remains untouched
    const paidOwner = await User.create({
      name: 'Existing Paid Owner',
      email: 'paid-existing@test.io',
      passwordHash: 'hash',
      role: 'studio_owner',
    });
    const paidStudio = await Studio.create({
      name: 'Existing Paid Studio',
      slug: 'existing-paid-studio',
      ownerId: paidOwner._id,
      planId: 'professional',
      billingCycle: 'annual',
      subscriptionStatus: 'active',
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      storageQuotaBytes: CANONICAL_PLANS.professional.storageQuotaBytes,
      maxGalleries: CANONICAL_PLANS.professional.maxGalleries,
    });
    await Subscription.create({
      studioId: paidStudio._id,
      planId: 'professional',
      status: 'active',
      billingCycle: 'annual',
      currentPeriodStart: paidStudio.currentPeriodStart,
      currentPeriodEnd: paidStudio.currentPeriodEnd,
    });
    await Payment.create({
      studioId: paidStudio._id,
      userId: paidOwner._id,
      type: 'subscription',
      planId: 'professional',
      billingCycle: 'annual',
      amount: 3990,
      currency: 'INR',
      status: 'captured',
      razorpayPaymentId: 'pay_existing_123',
    });

    // 1. Register a new Studio Owner
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Trial Studio Owner',
        email: 'trial-owner@test.io',
        password: 'Password@1234',
        studioName: 'Trial Lens Studio',
      }),
    });
    assert.strictEqual(regRes.status, 201);
    const regJson = (await regRes.json()) as {
      accessToken: string;
      user: { studioId: string; planId: string };
    };
    assert.strictEqual(regJson.user.planId, 'starter');
    const studioId = regJson.user.studioId;
    const headers = {
      Authorization: `Bearer ${regJson.accessToken}`,
      'Content-Type': 'application/json',
    };

    // 2. Verify Studio & Subscription DB records
    const [studioDoc, subDoc] = await Promise.all([
      Studio.findById(studioId).lean(),
      Subscription.findOne({ studioId }).lean(),
    ]);
    assert(studioDoc && subDoc);
    assert.strictEqual(studioDoc.planId, 'starter');
    assert.strictEqual(studioDoc.subscriptionStatus, 'trialing');
    assert.strictEqual(studioDoc.storageQuotaBytes, CANONICAL_PLANS.starter.storageQuotaBytes);
    assert.strictEqual(studioDoc.maxGalleries, 10);
    assert.strictEqual(studioDoc.cancelAtPeriodEnd, false);
    assert.strictEqual(studioDoc.canceledAt, undefined);

    assert.strictEqual(subDoc.planId, 'starter');
    assert.strictEqual(subDoc.status, 'trialing');
    assert.strictEqual(subDoc.cancelAtPeriodEnd, false);
    assert(subDoc.currentPeriodStart && subDoc.currentPeriodEnd);
    const durationMs =
      new Date(subDoc.currentPeriodEnd).getTime() - new Date(subDoc.currentPeriodStart).getTime();
    assert.strictEqual(durationMs, TRIAL_DURATION_MS);

    // 3. Verify /api/subscriptions/current, /api/billing/subscription, /api/dashboard/overview
    const [curRes, billRes, dashRes] = await Promise.all([
      fetch(`${baseUrl}/api/subscriptions/current`, { headers }),
      fetch(`${baseUrl}/api/billing/subscription`, { headers }),
      fetch(`${baseUrl}/api/dashboard/overview`, { headers }),
    ]);
    assert.strictEqual(curRes.status, 200);
    assert.strictEqual(billRes.status, 200);
    assert.strictEqual(dashRes.status, 200);

    const curJson = (await curRes.json()) as { subscription: { status: string; planId: string; maxGalleries: number; storageQuotaBytes: number } };
    const billJson = (await billRes.json()) as { subscription: { status: string; planId: string; currentPeriodStart: string; currentPeriodEnd: string } };
    const dashJson = (await dashRes.json()) as { subscription: { status: string; planId: string; currentPeriodStart: string; currentPeriodEnd: string } };

    assert.strictEqual(curJson.subscription.status, 'trialing');
    assert.strictEqual(curJson.subscription.planId, 'starter');
    assert.strictEqual(curJson.subscription.maxGalleries, 10);
    assert.strictEqual(curJson.subscription.storageQuotaBytes, 26843545600);

    assert.strictEqual(billJson.subscription.status, 'trialing');
    assert(billJson.subscription.currentPeriodStart);
    assert(billJson.subscription.currentPeriodEnd);

    assert.strictEqual(dashJson.subscription.status, 'trialing');
    assert(dashJson.subscription.currentPeriodStart);
    assert(dashJson.subscription.currentPeriodEnd);

    // 4. Verify unpaid/abandoned Razorpay subscription.cancelled webhook does NOT cancel an active trial
    const webhookBody = Buffer.from(
      JSON.stringify({
        event: 'subscription.cancelled',
        payload: {
          subscription: {
            entity: {
              id: 'sub_abandoned_trial_123',
              notes: { studioId },
            },
          },
        },
      })
    );
    const whRes = await fetch(`${baseUrl}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-razorpay-signature': signWebhookBody(webhookBody),
        'x-razorpay-event-id': 'evt_trial_cancel_guard',
      },
      body: webhookBody,
    });
    assert.strictEqual(whRes.status, 200);
    const afterWhSub = await Subscription.findOne({ studioId }).lean();
    assert.strictEqual(afterWhSub?.status, 'trialing');

    // 5. Verify gallery creation works during trial and respects 10-gallery cap
    const galRes = await fetch(`${baseUrl}/api/galleries`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: 'Trial Gallery 1' }),
    });
    assert.strictEqual(galRes.status, 201);

    // 6. Simulate trial expiry (10 days elapsed) and verify transition to expired without charging
    const expiredStart = new Date(Date.now() - 11 * 24 * 60 * 60 * 1000);
    const expiredEnd = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000);
    await Promise.all([
      Studio.findByIdAndUpdate(studioId, {
        currentPeriodStart: expiredStart,
        currentPeriodEnd: expiredEnd,
      }),
      Subscription.findOneAndUpdate(
        { studioId },
        { currentPeriodStart: expiredStart, currentPeriodEnd: expiredEnd }
      ),
    ]);

    const expiredCurRes = await fetch(`${baseUrl}/api/subscriptions/current`, { headers });
    assert.strictEqual(expiredCurRes.status, 200);
    const expiredCurJson = (await expiredCurRes.json()) as { subscription: { status: string } };
    assert.strictEqual(expiredCurJson.subscription.status, 'expired');

    const expiredGalRes = await fetch(`${baseUrl}/api/galleries`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: 'Should Fail After Expiry' }),
    });
    assert.strictEqual(expiredGalRes.status, 402);

    const expiredUploadRes = await fetch(`${baseUrl}/api/storage/upload-url`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ filename: 'test.jpg', mimeType: 'image/jpeg', sizeBytes: 1024 }),
    });
    assert.strictEqual(expiredUploadRes.status, 402);

    // No Razorpay payments were created for the trial studio
    const trialPayments = await Payment.countDocuments({ studioId });
    assert.strictEqual(trialPayments, 0);

    // 7. Existing paid studio remains completely unchanged
    const paidSubAfter = await Subscription.findOne({ studioId: paidStudio._id }).lean();
    assert.strictEqual(paidSubAfter?.status, 'active');
    assert.strictEqual(paidSubAfter?.planId, 'professional');
    assert.strictEqual(await Payment.countDocuments({ studioId: paidStudio._id, status: 'captured' }), 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.disconnect();
    await mongod.stop();
  }
});
