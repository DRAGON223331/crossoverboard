import { getSession } from '../../../lib/session';
import { isOwner } from '../../../lib/owner';
import { protectMutation } from '../../../lib/security';
import { getBotControlGlobal, setBotControlGlobal, appendBotControlAudit, getBotControlAudit, remoteGetJSON } from '../../../lib/redis';
import botControlSchema from '../../../../../shared/botControl';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Not logged in.' });
  if (!isOwner(session)) return res.status(403).json({ error: 'Only the Crossover bot owner can manage global bot settings.' });

  if (req.method === 'GET') {
    try {
      const [control, audit, heartbeat] = await Promise.all([
        getBotControlGlobal(),
        getBotControlAudit(15),
        remoteGetJSON('crossover:bot:heartbeat', null),
      ]);
      const redisHealth = heartbeat?.redis ? {
        checkedAt: Number(heartbeat.redis.checkedAt || 0),
        primary: { configured: Boolean(heartbeat.redis.primary?.configured), online: Boolean(heartbeat.redis.primary?.online), latencyMs: Number(heartbeat.redis.primary?.latencyMs || 0), error: String(heartbeat.redis.primary?.error || '').slice(0, 120) },
        backup: { configured: Boolean(heartbeat.redis.backup?.configured), online: Boolean(heartbeat.redis.backup?.online), latencyMs: Number(heartbeat.redis.backup?.latencyMs || 0), error: String(heartbeat.redis.backup?.error || '').slice(0, 120) },
      } : null;
      return res.status(200).json({ control, audit, bot: heartbeat ? {
        online: Boolean(heartbeat.online && Date.now() - Number(heartbeat.at || 0) <= 60_000),
        at: Number(heartbeat.at || 0), version: String(heartbeat.version || 'unknown'),
        guilds: Number(heartbeat.guilds || 0), activeMatches: Number(heartbeat.activeMatches || 0),
        activeThreads: Number(heartbeat.activeThreads || 0), ping: Number.isFinite(Number(heartbeat.ping)) ? Number(heartbeat.ping) : null,
        startedAt: Number(heartbeat.startedAt || 0), operations: heartbeat.operations || {},
      } : null, redis: redisHealth });
    } catch (err) {
      return res.status(502).json({ error: err.message || 'Could not load global bot settings.' });
    }
  }

  if (req.method === 'POST') {
    if (!(await protectMutation(req, res, session.user.id, 'owner-bot-control', { limit: 20, windowSeconds: 60 }))) return;
    const validation = botControlSchema.validateGlobalControl(req.body?.control);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    try {
      const control = await setBotControlGlobal(validation.value);
      const changes = [
        `defaultPrefix:${control.defaultPrefix}`,
        `disabledCommands:${control.disabledCommands.length}`,
        `maintenance:${control.maintenance.enabled}`,
        ...Object.entries(control.features).map(([key, enabled]) => `feature:${key}:${enabled}`),
        `presence:${control.presence.enabled}:${control.presence.rotate}:${control.presence.activityType}`,
      ];
      let auditSaved = true;
      try { await appendBotControlAudit({ actorId: session.user.id, scope: 'global', changes }); }
      catch (auditError) { auditSaved = false; console.error('Bot control audit write failed after settings save:', auditError.message); }
      return res.status(200).json({ ok: true, control, auditSaved, appliesWithinSeconds: 15 });
    } catch (err) {
      return res.status(502).json({ error: err.message || 'Could not save global bot settings.' });
    }
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).end();
}
