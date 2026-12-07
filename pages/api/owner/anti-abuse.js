import { getSession } from '../../../lib/session';
import { getOwnerPanelSession } from '../../../lib/ownerGate';
import { isOwner } from '../../../lib/owner';
import { protectMutation } from '../../../lib/security';
import {
  getAntiAbuseCases, getHeldRankedResults, getRankedRestrictions,
  setRankedRestriction, updateAntiAbuseCase, enqueueRankedReviewAction,
  appendBotControlAudit,
} from '../../../lib/redis';

const SNOWFLAKE = /^\d{17,20}$/;
const clean = (value, max = 500) => String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Not logged in.' });
  if (!isOwner(session)) return res.status(403).json({ error: 'Only the Crossover bot owner can review global Ranked risk cases.' });
  if (!(await getOwnerPanelSession(req))) return res.status(403).json({ error: 'Owner panel login required.' });

  if (req.method === 'GET') {
    try {
      const [cases, heldResults, restrictions] = await Promise.all([getAntiAbuseCases(100), getHeldRankedResults(), getRankedRestrictions()]);
      return res.status(200).json({ cases, heldResults, restrictions });
    } catch (error) {
      return res.status(502).json({ error: error.message || 'Could not load Ranked risk cases.' });
    }
  }

  if (req.method === 'POST') {
    if (!(await protectMutation(req, res, session.user.id, 'owner-anti-abuse', { limit: 25, windowSeconds: 60 }))) return;
    const body = req.body || {};
    const userId = String(body.userId || '');
    const action = String(body.action || '');
    if (['review', 'dismiss', 'restrict', 'unrestrict'].includes(action) && !SNOWFLAKE.test(userId)) return res.status(400).json({ error: 'A valid Discord player ID is required.' });
    try {
      let result;
      const now = Date.now();
      if (action === 'review' || action === 'dismiss') {
        result = await updateAntiAbuseCase(userId, {
          status: action === 'dismiss' ? 'dismissed' : 'reviewed',
          reviewerId: String(session.user.id), reviewedAt: now, notes: clean(body.notes, 1000),
        });
      } else if (action === 'restrict') {
        const hours = Math.max(1, Math.min(720, Math.floor(Number(body.durationHours) || 24)));
        const restriction = {
          userId, blockRanked: true, freezeRating: body.freezeRating === true,
          reason: clean(body.reason || 'Temporary restriction during Ranked integrity review.', 240),
          actorId: String(session.user.id), createdAt: now, expiresAt: now + hours * 60 * 60 * 1000,
        };
        await setRankedRestriction(userId, restriction);
        await updateAntiAbuseCase(userId, { status: 'under_review', reviewerId: String(session.user.id), reviewedAt: now, notes: restriction.reason });
        result = restriction;
      } else if (action === 'unrestrict') {
        await setRankedRestriction(userId, null);
        result = { userId, unrestricted: true };
      } else if (action === 'releaseHeld' || action === 'voidHeld') {
        const matchId = clean(body.matchId, 120);
        if (!matchId) return res.status(400).json({ error: 'A held match ID is required.' });
        result = await enqueueRankedReviewAction(action === 'releaseHeld' ? 'release' : 'void', { matchId, note: clean(body.notes, 500) }, session.user.id);
      } else {
        return res.status(400).json({ error: 'Unknown anti-abuse action.' });
      }
      await appendBotControlAudit({ actorId: session.user.id, scope: 'global', changes: [`antiAbuse:${action}`, userId || clean(body.matchId, 80)] }).catch((error) => console.error('Anti-abuse audit write failed:', error.message));
      return res.status(200).json({ ok: true, result, queuedForBot: ['releaseHeld', 'voidHeld'].includes(action) });
    } catch (error) {
      return res.status(502).json({ error: error.message || 'The anti-abuse action could not be saved.' });
    }
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).end();
}
