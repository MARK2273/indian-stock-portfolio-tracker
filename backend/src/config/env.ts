import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().optional().default(''),
  JWT_SECRET: z.string().min(16).optional().default('fallback-dev-jwt-secret-change-in-prod'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  TEJHQ_API_KEY: z.string().optional().default(''),
  TEJHQ_BASE_URL: z.string().url().default('https://api.tejhq.dev'),
  ENABLE_BACKGROUND_SYNC: z
    .string()
    .optional()
    .default('true')
    .transform((v) => v === 'true'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
}

export const env = parsed.success
  ? parsed.data
  : {
      PORT: 4000,
      NODE_ENV: 'production' as const,
      DATABASE_URL: process.env.DATABASE_URL ?? '',
      JWT_SECRET: process.env.JWT_SECRET ?? 'fallback-dev-jwt-secret-change-in-prod',
      CORS_ORIGIN: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
      TEJHQ_API_KEY: process.env.TEJHQ_API_KEY ?? '',
      TEJHQ_BASE_URL: process.env.TEJHQ_BASE_URL ?? 'https://api.tejhq.dev',
      ENABLE_BACKGROUND_SYNC: false,
    };
