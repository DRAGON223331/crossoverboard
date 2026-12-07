import { clearSessionCookie } from '../../../lib/session';
import { clearOwnerPanelCookie } from '../../../lib/ownerGate';
import { isSameOriginRequest } from '../../../lib/security';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end();
  }
  if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'Cross-site request blocked.' });
  // Logout must remain available even if the session is expired or Redis is down.
  res.setHeader('Set-Cookie', [clearSessionCookie(), clearOwnerPanelCookie()]);
  res.writeHead(303, { Location: '/' });
  res.end();
}
