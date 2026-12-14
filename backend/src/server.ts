import { env } from './config/env.js';
import { createApp } from './app.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { syncService } from './services/sync.service.js';

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info(`Backend server listening on http://localhost:${env.PORT}`);
  syncService.startBackgroundJobs();
});

const gracefulShutdown = async () => {
  logger.info('Shutting down backend server...');
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
};

process.on('SIGINT', () => void gracefulShutdown());
process.on('SIGTERM', () => void gracefulShutdown());
