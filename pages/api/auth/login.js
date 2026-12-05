import crypto from 'crypto';
import { getOAuthUrl } from '../../../lib/discord';
import { secureCookieAttribute } from '../../../lib/session';

// Checked up front so a missing env var shows up as a clear message on the
// page instead of Vercel's generic, unhelpful "500 Internal Server Error".
const REQUIRED_ENV_VARS = [
  'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DASHBOARD_BASE_URL',
  'SESSION_SECRET', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN',
];

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).end();
  }

  const missing = REQUIRED_ENV_VARS.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    return res
      .status(500)
      .send(`Missing environment variable(s) on this Vercel project: ${missing.join(', ')}. Add them under Project -> Settings -> Environment Variables, then redeploy.`);
  }

  if (process.env.SESSION_SECRET.length < 32) {
    return res.status(500).send('SESSION_SECRET must contain at least 32 characters.');
  }
  if (process.env.VERCEL === '1' && !process.env.DASHBOARD_BASE_URL.startsWith('https://')) {
    return res.status(500).send('DASHBOARD_BASE_URL must use HTTPS on Vercel.');
  }

  try {
    // A random, short-lived CSRF-style state value, stored in its own cookie
    // and checked again in the callback below.
    const state = crypto.randomBytes(16).toString('hex');
    const secure = secureCookieAttribute();
    res.setHeader('Set-Cookie', `oauth_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
    res.writeHead(302, { Location: getOAuthUrl(state) });
    res.end();
  } catch (err) {
    console.error('Login redirect failed:', err);
    res.status(500).send('Login could not be started. Check the Vercel Function logs and environment variables.');
  }
};
