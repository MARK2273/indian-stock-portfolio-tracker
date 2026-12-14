import express, { type RequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { env } from './config/env.js';
import { authRouter } from './routes/auth.routes.js';
import { stockRouter } from './routes/stock.routes.js';
import { portfolioRouter } from './routes/portfolio.routes.js';
import { transactionRouter } from './routes/transaction.routes.js';
import { marketDataRouter } from './routes/marketData.routes.js';
import { simulatorRouter } from './routes/simulator.routes.js';
import { performanceRouter } from './routes/performance.routes.js';
import { errorHandler } from './middleware/errorHandler.js';
import { prisma } from './lib/prisma.js';

export function createApp() {
  const app = express();

  const helmetFn = (
    (helmet as unknown as { default?: () => RequestHandler }).default ?? helmet
  ) as () => RequestHandler;
  type RateLimitFactory = (options: {
    windowMs: number;
    max: number;
    standardHeaders: boolean;
    legacyHeaders: boolean;
  }) => RequestHandler;
  const rateLimitMod = rateLimit as unknown as {
    default?: RateLimitFactory;
    rateLimit?: RateLimitFactory;
  };
  const rateLimitFn: RateLimitFactory =
    rateLimitMod.default ??
    rateLimitMod.rateLimit ??
    (rateLimit as unknown as RateLimitFactory);

  app.use(helmetFn());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  const apiLimiter = rateLimitFn({
    windowMs: 60 * 1000,
    max: 180,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api', apiLimiter);

  app.get('/api/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({
        status: 'ok',
        database: 'connected',
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        status: 'degraded',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/stocks', stockRouter);
  app.use('/api/portfolios', portfolioRouter);
  app.use('/api/transactions', transactionRouter);
  app.use('/api/market-data', marketDataRouter);
  app.use('/api/simulator', simulatorRouter);
  app.use('/api/performance', performanceRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: 'API route not found.' });
  });

  app.use(errorHandler);

  return app;
}
