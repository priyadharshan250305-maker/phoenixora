import assert from 'node:assert';
import http from 'node:http';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../app';
import { env } from '../config/env';
import { StorageUsage } from '../models';

test('10 GB File Transfer init, upload, complete, password-protected public download, and delete', async () => {
  const mongod = await MongoMemoryServer.create({ instance: { dbName: 'phoenixora_transfer_test' } });
  await mongoose.connect(mongod.getUri());

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const prevAppUrl = env.APP_URL;
  (env as { APP_URL: string }).APP_URL = baseUrl;

  try {
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Transfer Studio',
        email: 'transfer-studio@test.io',
        password: 'Password@1234',
      }),
    });
    assert.strictEqual(regRes.status, 201);
    const { accessToken, user } = (await regRes.json()) as {
      accessToken: string;
      user: { studioId: string };
    };
    const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };

    // 1. Reject files > 10 GB
    const overRes = await fetch(`${baseUrl}/api/transfers/init`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        filename: 'too-big.zip',
        mimeType: 'application/zip',
        fileSizeBytes: 10 * 1024 * 1024 * 1024 + 1,
      }),
    });
    assert.strictEqual(overRes.status, 413);

    // 2. Verify multipart plan generation for a 10 GB file (if quota >= 10 GB; Starter has 25 GB)
    const tenGbInitRes = await fetch(`${baseUrl}/api/transfers/init`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: '10 GB Master Archive',
        filename: 'master-10gb.zip',
        mimeType: 'application/zip',
        fileSizeBytes: 10 * 1024 * 1024 * 1024,
      }),
    });
    assert.strictEqual(tenGbInitRes.status, 201);
    const tenGbJson = (await tenGbInitRes.json()) as {
      transfer: { id: string };
      multipart: boolean;
      parts: Array<{ partNumber: number }>;
    };
    assert.strictEqual(tenGbJson.multipart, true);
    assert.strictEqual(tenGbJson.parts.length, 640);

    // Clean up 10 GB reservation
    const delTenGb = await fetch(`${baseUrl}/api/transfers/${tenGbJson.transfer.id}`, {
      method: 'DELETE',
      headers,
    });
    assert.strictEqual(delTenGb.status, 200);

    // 3. Full upload + complete + password-protected download
    const payload = Buffer.from('PHOENIXORA_10GB_TRANSFER_TEST_PAYLOAD');
    const initRes = await fetch(`${baseUrl}/api/transfers/init`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Client Wedding Archive',
        message: 'Enjoy your photos!',
        filename: 'wedding.zip',
        mimeType: 'application/zip',
        fileSizeBytes: payload.length,
        password: 'secret123',
        expiresInDays: 7,
      }),
    });
    assert.strictEqual(initRes.status, 201);
    const initJson = (await initRes.json()) as {
      transfer: { id: string; shareToken: string };
      uploadUrl: string;
    };

    const putRes = await fetch(initJson.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/zip' },
      body: payload,
    });
    assert.strictEqual(putRes.status, 200);

    const completeRes = await fetch(`${baseUrl}/api/transfers/${initJson.transfer.id}/complete`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    assert.strictEqual(completeRes.status, 200);

    // Public metadata check
    const metaRes = await fetch(`${baseUrl}/api/public/transfers/${initJson.transfer.shareToken}`);
    assert.strictEqual(metaRes.status, 200);
    const metaJson = (await metaRes.json()) as {
      transfer: { requiresPassword: boolean; originalFilename: string };
    };
    assert.strictEqual(metaJson.transfer.requiresPassword, true);
    assert.strictEqual(metaJson.transfer.originalFilename, 'wedding.zip');

    // Wrong password rejected
    const badDl = await fetch(`${baseUrl}/api/public/transfers/${initJson.transfer.shareToken}/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.strictEqual(badDl.status, 401);

    // Correct password succeeds and serves file
    const okDl = await fetch(`${baseUrl}/api/public/transfers/${initJson.transfer.shareToken}/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'secret123' }),
    });
    assert.strictEqual(okDl.status, 200);
    const okDlJson = (await okDl.json()) as { downloadUrl: string };
    const fileResp = await fetch(okDlJson.downloadUrl);
    assert.strictEqual(fileResp.status, 200);
    const downloadedBuf = Buffer.from(await fileResp.arrayBuffer());
    assert.deepStrictEqual(downloadedBuf, payload);

    // Delete transfer and verify storage reclaimed
    const delRes = await fetch(`${baseUrl}/api/transfers/${initJson.transfer.id}`, {
      method: 'DELETE',
      headers,
    });
    assert.strictEqual(delRes.status, 200);
    const usage = await StorageUsage.findOne({ studioId: user.studioId }).lean();
    assert.strictEqual(usage?.usedStorage, 0);
  } finally {
    (env as { APP_URL: string }).APP_URL = prevAppUrl;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.disconnect();
    await mongod.stop();
  }
});
