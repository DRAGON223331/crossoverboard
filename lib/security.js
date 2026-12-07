import { remotePipeline } from './redis';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// INCR + EXPIRE must be one Redis operation. Sending them as separate
// pipeline commands can leave a counter without a TTL if a request is
// interrupted between commands. This script is shared across Vercel
// instances because it runs in Upstash, not in a function's local memory.
const RATE_LIMIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 or redis.call('TTL', KEYS[1]) < 0 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return count
`;


function getRequestOrigin(req) {
  const origin = req.headers.origin;
  if (origin) {
    try { return new URL(origin).origin; } catch { return null; }
  }
  const referer = req.headers.referer;
  if (referer) {
    try { return new URL(referer).origin; } catch { return null; }
  }
  return null;
}

function getExpectedOrigins(req) {
  const origins = new Set();
  const configured = process.env.DASHBOARD_BASE_URL;
  if (configured) {
    try { origins.add(new URL(configured).origin); } catch { /* invalid env is not trusted */ }
  }

  // Vercel supplies the exact deployment hostname to every Preview/Production
  // function. Allow it alongside the canonical URL so Preview deployments
  // can submit same-origin forms without weakening checks to arbitrary hosts.
  if (process.env.VERCEL_URL) {
    try { origins.add(new URL(`https://${process.env.VERCEL_URL}`).origin); } catch {}
  }

  // Host-derived origins are useful only for local development. On Vercel,
  // use the configured canonical origin and VERCEL_URL; do not let incoming
  // forwarding headers define the CSRF allowlist.
  if (origins.size === 0 && process.env.NODE_ENV !== 'production') {
    const host = req.headers.host;
    if (host) {
      const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
      try { origins.add(new URL(`${proto}://${String(host).split(',')[0].trim()}`).origin); } catch {}
    }
  }
  return origins;
}

export function isSameOriginRequest(req) {
  const actual = getRequestOrigin(req);
  const expected = getExpectedOrigins(req);
  if (req.headers.origin || req.headers.referer) {
    return Boolean(actual && expected.has(actual));
  }

  // Modern browsers attach Sec-Fetch-Site to fetch/form submissions. If the
  // Origin/Referer header is absent, only explicitly same-origin requests pass.
  return String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'same-origin';
}

/**
 * Apply same-origin validation and a shared Redis rate limit to cookie-authenticated
 * mutations. Returns false after sending an HTTP response when a request is blocked.
 */
async function enforceSharedRateLimit(res, userId, scope, options = {}, kind = 'mutation') {
  const limit = Math.max(1, Number(options.limit) || 30);
  const windowSeconds = Math.max(1, Number(options.windowSeconds) || 60);
  const safeUser = String(userId || 'anonymous').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'anonymous';
  const safeScope = String(scope || kind).replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 80) || kind;
  const key = `crossover:dashboard:ratelimit:${kind}:${safeUser}:${safeScope}`;

  try {
    const results = await remotePipeline([
      ['EVAL', RATE_LIMIT_SCRIPT, '1', key, String(windowSeconds)],
    ]);
    const count = Number(results?.[0] ?? 0);
    if (!Number.isFinite(count) || count < 1) throw new Error('Invalid Redis rate-limit response.');
    if (count > limit) {
      res.setHeader('Retry-After', String(windowSeconds));
      res.status(429).json({ error: 'Too many requests. Please try again shortly.' });
      return false;
    }
    return true;
  } catch (err) {
    // A local Map is not a security boundary on Vercel: different requests can
    // execute in different function instances. Fail closed if shared limiting
    // cannot be enforced.
    console.error('Dashboard rate limit could not be enforced:', err.message);
    res.setHeader('Retry-After', '5');
    res.status(503).json({ error: 'The security service is temporarily unavailable. Please retry shortly.' });
    return false;
  }
}

/** Apply same-origin validation and a shared Redis rate limit to mutations. */
export async function protectMutation(req, res, userId, scope, options = {}) {
  if (!MUTATING_METHODS.has(String(req.method || '').toUpperCase())) return true;
  if (!isSameOriginRequest(req)) {
    res.status(403).json({ error: 'Cross-site request blocked.' });
    return false;
  }
  return enforceSharedRateLimit(res, userId, scope, options, 'mutation');
}

/** Shared Redis rate limit for authenticated GET endpoints that call external APIs or scan data. */
export async function protectRead(req, res, userId, scope, options = {}) {
  if (String(req.method || '').toUpperCase() !== 'GET') return true;
  return enforceSharedRateLimit(res, userId, scope, options, 'read');
}
