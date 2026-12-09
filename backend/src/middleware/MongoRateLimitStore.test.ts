import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoRateLimitStore } from './MongoRateLimitStore';

test('rate-limit counters are shared and atomically incremented across store instances', async () => {
  const mongo = await MongoMemoryServer.create();
  try {
    await mongoose.connect(mongo.getUri());
    const firstInstance = new MongoRateLimitStore('test-auth', 60_000);
    const secondInstance = new MongoRateLimitStore('test-auth', 60_000);
    const isolatedLimiter = new MongoRateLimitStore('test-public', 60_000);
    const expiringLimiter = new MongoRateLimitStore('test-expiring', 20);

    await Promise.all(Array.from({ length: 32 }, () => firstInstance.increment('127.0.0.1')));
    const sharedCount = await secondInstance.increment('127.0.0.1');
    const isolatedCount = await isolatedLimiter.increment('127.0.0.1');

    assert.equal(sharedCount.totalHits, 33);
    assert.equal(isolatedCount.totalHits, 1);
    assert.equal((await expiringLimiter.increment('127.0.0.1')).totalHits, 1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal((await expiringLimiter.increment('127.0.0.1')).totalHits, 1);
    await secondInstance.resetKey('127.0.0.1');
    assert.equal((await firstInstance.increment('127.0.0.1')).totalHits, 1);
  } finally {
    await mongoose.disconnect();
    await mongo.stop();
  }
});
