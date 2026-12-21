import { AppError } from '../utils/AppError.js';

export function createRateLimiter({
  windowMs = 60 * 1000,
  max = 120,
  keyPrefix = 'api',
  message = 'Too many requests. Please slow down and try again shortly.',
} = {}) {
  const buckets = new Map();

  const limiter = (req, res, next) => {
    const now = Date.now();
    // Prune stale buckets periodically when map grows
    if (buckets.size > 2000) {
      for (const [k, v] of buckets.entries()) {
        if (now >= v.resetAt) buckets.delete(k);
      }
    }

    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${clientIp}`;
    let entry = buckets.get(key);

    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
    }

    entry.count += 1;
    buckets.set(key, entry);

    const remaining = Math.max(0, max - entry.count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return next(new AppError(message, 429, 'RATE_LIMIT_EXCEEDED'));
    }

    return next();
  };

  limiter.reset = () => buckets.clear();
  return limiter;
}

export const defaultApiRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 600,
  keyPrefix: 'global',
});

export const authRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 120,
  keyPrefix: 'auth',
  message: 'Too many authentication attempts. Please wait a minute before trying again.',
});
