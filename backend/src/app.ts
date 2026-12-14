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
  app.set('trust proxy', 1);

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

  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const corsOptions: cors.CorsOptions = {
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      const normalized = origin.replace(/\/+$/, '');
      if (allowedOrigins.includes('*') || allowedOrigins.includes(normalized)) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin ${origin} not allowed by CORS`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  };

  app.use(helmetFn());
  app.use(cors(corsOptions));
  app.options('*', cors(corsOptions));
  app.use(express.json({ limit: '1mb' }));

  const apiLimiter = rateLimitFn({
    windowMs: 60 * 1000,
    max: 180,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api', apiLimiter);

  app.get('/api/health', async (_req, res) => {
    if (!env.DATABASE_URL) {
      res.status(503).json({
        status: 'degraded',
        database: 'not_configured',
        message: 'DATABASE_URL environment variable is not configured on backend.',
        timestamp: new Date().toISOString(),
      });
      return;
    }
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

  app.use('/api', (_req, res, next) => {
    if (!env.DATABASE_URL) {
      res.status(503).json({
        error: 'DATABASE_NOT_CONFIGURED',
        message: 'Backend DATABASE_URL is not configured in Vercel environment variables.',
      });
      return;
    }
    next();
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

export default createApp();
