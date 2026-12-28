import { getEnv } from './config/env';
import { createApp } from './app';
import { prisma } from './lib/prisma';
import { deliverPendingNotifications } from './services/notification.service';
import { synchronizeTournamentStatuses } from './services/tournament-status.service';

async function startServer(): Promise<void> {
  const env = getEnv();

  await prisma.$connect();
  console.log('Connected to PostgreSQL database.');

  await synchronizeTournamentStatuses();
  await deliverPendingNotifications().catch((error) => {
    console.error('Initial notification delivery flush failed:', error);
  });
  const statusInterval = setInterval(() => {
    void synchronizeTournamentStatuses().catch((error) => {
      console.error('Tournament status synchronization failed:', error);
    });
    void deliverPendingNotifications().catch((error) => {
      console.error('Background notification delivery failed:', error);
    });
  }, 60_000);

  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`PlayArena backend server listening on http://localhost:${env.port}`);
  });

  const shutdown = async (signal: string) => {
    clearInterval(statusInterval);
    console.log(`Received ${signal}. Shutting down gracefully...`);
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

startServer().catch(async (error) => {
  console.error('Failed to start PlayArena backend server:', error);
  await prisma.$disconnect();
  process.exit(1);
});

