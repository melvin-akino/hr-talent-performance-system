import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { config } from '../config/config';

export interface RateLimitOptions {
  keyPrefix: string;
  windowMs: number;
  max: number;
}

export const RATE_LIMIT_KEY = 'rate_limit_options';
export const RateLimit = (opts: RateLimitOptions) => SetMetadata(RATE_LIMIT_KEY, opts);

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (config.NODE_ENV === 'test') return true;

    const opts = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(
      RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!opts) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const ip =
      (typeof req.headers['x-real-ip'] === 'string' && req.headers['x-real-ip']) ||
      req.ip ||
      'unknown';

    const body = (req.body ?? {}) as Record<string, unknown>;
    const identity =
      (typeof body.email === 'string' && body.email.trim().toLowerCase()) ||
      (typeof body.employeeNo === 'string' && body.employeeNo.trim().toUpperCase()) ||
      (typeof body.employeeNumber === 'string' && body.employeeNumber.trim().toUpperCase()) ||
      '';

    const now = Date.now();
    if (this.buckets.size > 5000) {
      for (const [k, v] of this.buckets) {
        if (v.resetAt <= now) this.buckets.delete(k);
      }
    }

    const keys = identity ? [`${opts.keyPrefix}:ip:${ip}`, `${opts.keyPrefix}:id:${ip}:${identity}`] : [`${opts.keyPrefix}:ip:${ip}`];
    for (const key of keys) {
      const existing = this.buckets.get(key);
      if (!existing || existing.resetAt <= now) {
        this.buckets.set(key, { count: 1, resetAt: now + opts.windowMs });
      } else {
        existing.count += 1;
        if (existing.count > opts.max) {
          throw new HttpException(
            'Too many requests. Please wait before trying again.',
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
      }
    }

    return true;
  }
}
