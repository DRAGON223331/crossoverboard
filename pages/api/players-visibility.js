import { getSession } from '../../lib/session';
import { getOwnerPanelSession } from '../../lib/ownerGate';
import { protectMutation } from '../../lib/security';
import { isOwner } from '../../lib/owner';
import { getPlayersVisibility, setPlayersVisibility } from '../../lib/redis';

// Level and Display Name are never part of this — they always show on the
// /players page and aren't accepted here. Everything else is a toggle the
// bot owner controls for every visitor of that page at once.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Not logged in.' });
  if (!isOwner(session)) return res.status(403).json({ error: 'Owner only.' });
  if (!(await getOwnerPanelSession(req))) return res.status(403).json({ error: 'Owner panel login required.' });
  if (!(await protectMutation(req, res, session.user.id, 'players-visibility', { limit: 20, windowSeconds: 60 }))) return;

  if (req.method === 'GET') {
    try {
      const visibility = await getPlayersVisibility();
      return res.status(200).json({ visibility });
    } catch (err) {
      return res.status(502).json({ error: err.message });
    }
  }

  if (req.method === 'POST') {
    const body = req.body || {};
    const allowed = ['userId', 'points', 'record', 'winRate', 'totalGames', 'streak', 'achievements'];
    for (const key of allowed) {
      if (body[key] !== undefined && typeof body[key] !== 'boolean') {
        return res.status(400).json({ error: `Visibility option '${key}' must be true or false.` });
      }
    }
    try {
      const visibility = await setPlayersVisibility(body);
      return res.status(200).json({ visibility });
    } catch (err) {
      return res.status(502).json({ error: err.message });
    }
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).end();
}
