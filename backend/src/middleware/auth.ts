import type { NextFunction, Request, Response } from 'express';
import { verifyToken } from '../lib/auth.js';
import { AppError } from '../lib/errors.js';

export interface AuthenticatedRequest extends Request {
  user?: {
    userId: string;
    email: string;
  };
}

export function requireAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.'));
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  try {
    req.user = verifyToken(token);
    next();
  } catch {
    next(new AppError(401, 'INVALID_TOKEN', 'Authentication token is invalid or expired.'));
  }
}

export function getAuthenticatedUserId(req: AuthenticatedRequest): string {
  if (!req.user?.userId) {
    throw new AppError(401, 'UNAUTHORIZED', 'User not authenticated.');
  }
  return req.user.userId;
}
