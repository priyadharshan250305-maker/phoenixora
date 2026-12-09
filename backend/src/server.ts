import { env } from './config/env';
import { connectDatabase, disconnectDatabase } from './config/db';
import { createApp } from './app';

async function bootstrap(): Promise<void> {
  await connectDatabase();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(`[PHOENIXORA] Backend API listening on ${env.APP_URL} (${env.NODE_ENV})`);
  });

  const shutdown = async (signal: string) => {
    console.log(`[PHOENIXORA] Received ${signal}, shutting down...`);
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('[PHOENIXORA] Fatal startup error:', err);
  process.exit(1);
});
