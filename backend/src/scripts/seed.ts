import { connectDatabase, disconnectDatabase } from '../config/db';
import { seedDemoDataIfEmpty } from '../services/seed';

async function main() {
  await connectDatabase();
  await seedDemoDataIfEmpty();
  await disconnectDatabase();
}

main().catch((err) => {
  console.error('[Seed Script] Error:', err);
  process.exit(1);
});
