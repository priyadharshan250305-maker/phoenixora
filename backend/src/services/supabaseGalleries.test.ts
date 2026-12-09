import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Studio } from '../models/Studio';
import { getMappedSupabaseStudioId } from './supabaseGalleries';

test('Supabase studio IDs are resolved only through the authenticated Mongo studio record', async () => {
  const mongo = await MongoMemoryServer.create();
  try {
    await mongoose.connect(mongo.getUri());
    await Studio.init();
    const mappedSupabaseId = 'c0d0e6f4-65e6-4a2d-b826-589ef8b7b512';
    const studio = await Studio.create({
      name: 'Mapping Test Studio',
      slug: 'mapping-test-studio',
      ownerId: new mongoose.Types.ObjectId(),
      supabaseStudioId: mappedSupabaseId,
    });

    assert.equal(await getMappedSupabaseStudioId(String(studio._id)), mappedSupabaseId);
    assert.equal(await getMappedSupabaseStudioId(String(new mongoose.Types.ObjectId())), null);
    const indexes = await Studio.collection.indexes();
    const mappingIndex = indexes.find((index) => index.key.supabaseStudioId === 1);
    assert.equal(mappingIndex?.unique, true);
    assert.equal(mappingIndex?.sparse, true);
  } finally {
    await mongoose.disconnect();
    await mongo.stop();
  }
});
