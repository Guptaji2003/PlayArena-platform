import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { Role } from '@prisma/client';
import { getEnv } from '../config/env';
import { prisma } from '../lib/prisma';
import { JwtPayloadData } from '../types/auth';
import { AppError } from '../utils/appError';

export function computePasswordTokenVersion(passwordHash: string): string {
  const env = getEnv();
  return crypto
    .createHmac('sha256', env.jwtSecret)
    .update(passwordHash)
    .digest('hex')
    .slice(0, 32);
}

export function createAuthRateLimiter(options: {
  windowMs: number;
  maxFailures: number;
  maxRequests?: number;
  keyPrefix: string;
}) {
  const buckets = new Map<string, { failures: number; requests: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (buckets.size > 10_000) {
      for (const [key, entry] of buckets.entries()) {
        if (entry.resetAt <= now) buckets.delete(key);
      }
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${options.keyPrefix}:${clientIp}`;
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { failures: 0, requests: 0, resetAt: now + options.windowMs };
      buckets.set(key, entry);
    }

    const maxRequests = options.maxRequests ?? Number.POSITIVE_INFINITY;
    if (entry.failures >= options.maxFailures || entry.requests >= maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      next(
        new AppError(
          429,
          'Too many authentication attempts. Please try again later.',
          'RATE_LIMIT_EXCEEDED'
        )
      );
      return;
    }

    entry.requests += 1;
    res.on('finish', () => {
      if (res.statusCode >= 400 && res.statusCode !== 429) {
        entry!.failures += 1;
      }
    });
    next();
  };
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return null;
  }
  const [scheme, token] = authHeader.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return null;
  }
  return token.trim();
}

async function resolveUserFromToken(token: string) {
  const env = getEnv();
  let decoded: JwtPayloadData;

  try {
    decoded = jwt.verify(token, env.jwtSecret) as JwtPayloadData;
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError(401, 'Authentication token has expired.', 'TOKEN_EXPIRED');
    }
    throw new AppError(401, 'Invalid authentication token.', 'INVALID_TOKEN');
  }

  if (!decoded || typeof decoded.sub !== 'string') {
    throw new AppError(401, 'Invalid authentication token payload.', 'INVALID_TOKEN');
  }

  const user = await prisma.user.findUnique({
    where: { id: decoded.sub },
    select: {
      id: true,
      name: true,
      email: true,
      password: true,
      role: true,
      createdAt: true,
      updatedAt: true,
      isSuspended: true,
    },
  });

  if (!user) {
    throw new AppError(401, 'User account associated with token no longer exists.', 'UNAUTHORIZED');
  }
  if (user.isSuspended) {
    throw new AppError(403, 'This user account is suspended.', 'USER_SUSPENDED');
  }

  const expectedTokenVersion = computePasswordTokenVersion(user.password);
  if (!decoded.tv || decoded.tv !== expectedTokenVersion) {
    throw new AppError(
      401,
      'Authentication token has been invalidated. Please log in again.',
      'TOKEN_REVOKED'
    );
  }

  const { password: _password, ...authenticatedUser } = user;
  return authenticatedUser;
}

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      throw new AppError(401, 'Authentication token is required.', 'UNAUTHORIZED');
    }

    const token = extractBearerToken(req);
    if (!token) {
      throw new AppError(
        401,
        'Authorization header must use Bearer token format.',
        'INVALID_TOKEN'
      );
    }

    req.user = await resolveUserFromToken(token);
    next();
  } catch (error) {
    next(error);
  }
}

export async function optionalAuthenticate(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      next();
      return;
    }

    const token = extractBearerToken(req);
    if (!token) {
      throw new AppError(
        401,
        'Authorization header must use Bearer token format.',
        'INVALID_TOKEN'
      );
    }

    req.user = await resolveUserFromToken(token);
    next();
  } catch (error) {
    next(error);
  }
}

export function authorizeRoles(...allowedRoles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'Authentication required.', 'UNAUTHORIZED'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError(
          403,
          'You do not have permission to perform this action.',
          'FORBIDDEN'
        )
      );
      return;
    }

    next();
  };
}

