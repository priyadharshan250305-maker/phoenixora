import assert from 'node:assert';
import http from 'node:http';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../app';
import { env } from '../config/env';
import { Photo } from '../models';

test('Flipbook creation from gallery, password protection, public viewing, and deletion', async () => {
  const mongod = await MongoMemoryServer.create({ instance: { dbName: 'phoenixora_flipbook_test' } });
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
        name: 'Flipbook Studio',
        email: 'flipbook@test.io',
        password: 'Password@1234',
      }),
    });
    assert.strictEqual(regRes.status, 201);
    const { accessToken, user } = (await regRes.json()) as {
      accessToken: string;
      user: { id: string; studioId: string };
    };
    const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };

    const galRes = await fetch(`${baseUrl}/api/galleries`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: 'Wedding Album Source' }),
    });
    assert.strictEqual(galRes.status, 201);
    const { gallery } = (await galRes.json()) as { gallery: { id: string } };

    // Add 2 completed photos to the gallery
    await Photo.create([
      {
        studioId: user.studioId,
        galleryId: gallery.id,
        uploadedBy: user.id,
        filename: 'ceremony-1.jpg',
        originalFilename: 'ceremony-1.jpg',
        extension: 'jpg',
        mimeType: 'image/jpeg',
        fileType: 'image',
        sizeBytes: 1024,
        storageProvider: 'local',
        storageKey: 'studios/test/ceremony-1.jpg',
        uploadStatus: 'completed',
      },
      {
        studioId: user.studioId,
        galleryId: gallery.id,
        uploadedBy: user.id,
        filename: 'reception-2.jpg',
        originalFilename: 'reception-2.jpg',
        extension: 'jpg',
        mimeType: 'image/jpeg',
        fileType: 'image',
        sizeBytes: 1024,
        storageProvider: 'local',
        storageKey: 'studios/test/reception-2.jpg',
        uploadStatus: 'completed',
      },
    ]);

    const fbRes = await fetch(`${baseUrl}/api/flipbooks`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Wedding 3D Flipbook',
        subtitle: 'Best Moments',
        galleryId: gallery.id,
        password: 'album2026',
      }),
    });
    assert.strictEqual(fbRes.status, 201);
    const { flipbook } = (await fbRes.json()) as {
      flipbook: { id: string; shareToken: string; pageCount: number };
    };
    assert.strictEqual(flipbook.pageCount, 2);

    // Public GET should require password and hide pages until unlocked
    const pubRes = await fetch(`${baseUrl}/api/public/flipbooks/${flipbook.shareToken}`);
    assert.strictEqual(pubRes.status, 200);
    const pubJson = (await pubRes.json()) as {
      flipbook: { requiresPassword: boolean; pages: Array<unknown> };
    };
    assert.strictEqual(pubJson.flipbook.requiresPassword, true);
    assert.strictEqual(pubJson.flipbook.pages.length, 0);

    // Wrong password rejected
    const badUnlock = await fetch(`${baseUrl}/api/public/flipbooks/${flipbook.shareToken}/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.strictEqual(badUnlock.status, 401);

    // Correct password unlocks both signed pages
    const okUnlock = await fetch(`${baseUrl}/api/public/flipbooks/${flipbook.shareToken}/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'album2026' }),
    });
    assert.strictEqual(okUnlock.status, 200);
    const okJson = (await okUnlock.json()) as { pages: Array<{ url: string }> };
    assert.strictEqual(okJson.pages.length, 2);
    assert(okJson.pages[0].url.includes('/api/photos/'));

    // Delete flipbook
    const delRes = await fetch(`${baseUrl}/api/flipbooks/${flipbook.id}`, {
      method: 'DELETE',
      headers,
    });
    assert.strictEqual(delRes.status, 200);
  } finally {
    (env as { APP_URL: string }).APP_URL = prevAppUrl;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.disconnect();
    await mongod.stop();
  }
});
