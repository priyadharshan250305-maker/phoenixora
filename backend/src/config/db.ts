import mongoose from 'mongoose';
import { env } from './env';
import { seedDemoDataIfEmpty } from '../services/seed';

let memoryServer: { stop: () => Promise<boolean> } | null = null;
let usingMemoryServer = false;

export function isUsingMemoryDb(): boolean {
  return usingMemoryServer;
}

export async function connectDatabase(): Promise<void> {
  mongoose.set('strictQuery', true);

  let uri = env.MONGODB_URI;

  if (!uri) {
    if (env.isProd) {
      throw new Error('MONGODB_URI must be set in production.');
    }
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const mongod = await MongoMemoryServer.create({
      instance: { dbName: 'phoenixora' },
    });
    memoryServer = mongod;
    usingMemoryServer = true;
    uri = mongod.getUri();
    console.log('[DB] Started mongodb-memory-server fallback');
  }

  await mongoose.connect(uri);
  console.log(`[DB] Connected to MongoDB (${usingMemoryServer ? 'in-memory' : 'external'})`);

  if (!env.isProd && env.SEED_DEMO_DATA) {
    await seedDemoDataIfEmpty();
  }
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}
