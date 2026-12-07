import { getSession } from '../../../lib/session';
import { getOwnerPanelSession } from '../../../lib/ownerGate';
import { isOwner } from '../../../lib/owner';
import { protectMutation } from '../../../lib/security';
import { getBotControlGlobal, setBotControlGlobal, appendBotControlAudit, getBotControlAudit, appendBotControlSnapshot, getBotControlSnapshots, remoteGetJSON } from '../../../lib/redis';
import { fetchGuildChannel, getBotChannelPermissions } from '../../../lib/discord';
import botControlSchema from '../../../shared/botControl';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Not logged in.' });
  if (!isOwner(session)) return res.status(403).json({ error: 'Only the Crossover bot owner can manage global bot settings.' });
  if (!(await getOwnerPanelSession(req))) return res.status(403).json({ error: 'Owner panel login required.' });

  if (req.method === 'GET') {
    try {
      const [control, audit, snapshots, heartbeat] = await Promise.all([
        getBotControlGlobal(),
        getBotControlAudit(15),
        getBotControlSnapshots(12),
        remoteGetJSON('crossover:bot:heartbeat', null),
      ]);
      const redisHealth = heartbeat?.redis ? {
        checkedAt: Number(heartbeat.redis.checkedAt || 0),
        primary: { configured: Boolean(heartbeat.redis.primary?.configured), online: Boolean(heartbeat.redis.primary?.online), latencyMs: Number(heartbeat.redis.primary?.latencyMs || 0), error: String(heartbeat.redis.primary?.error || '').slice(0, 120) },
        backup: { configured: Boolean(heartbeat.redis.backup?.configured), online: Boolean(heartbeat.redis.backup?.online), latencyMs: Number(heartbeat.redis.backup?.latencyMs || 0), error: String(heartbeat.redis.backup?.error || '').slice(0, 120) },
      } : null;
      return res.status(200).json({ control, audit, snapshots, preflight: { sessionSecret: Boolean(process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32), discordOAuth: Boolean(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET), botToken: Boolean(process.env.DISCORD_BOT_TOKEN), redisConfigured: Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN), heartbeatFresh: Boolean(heartbeat?.online && Date.now() - Number(heartbeat.at || 0) <= 60_000) }, bot: heartbeat ? {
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
    if (!(await protectMutation(req, res, session.user.id, 'owner-bot-control', { limit: 30, windowSeconds: 60 }))) return;
    try {
      if (req.body?.action === 'rollback') {
        const snapshotId = String(req.body?.snapshotId || '');
        const snapshots = await getBotControlSnapshots(20);
        const snapshot = snapshots.find((item) => item.id === snapshotId);
        if (!snapshot) return res.status(404).json({ error: 'The selected configuration snapshot was not found.' });
        const validation = botControlSchema.validateGlobalControl(snapshot.control);
        if (!validation.valid) return res.status(409).json({ error: `The saved snapshot is no longer valid: ${validation.error}` });
        const current = await getBotControlGlobal();
        await appendBotControlSnapshot(current, session.user.id, 'Before rollback');
        const control = await setBotControlGlobal(validation.value);
        await appendBotControlAudit({ actorId: session.user.id, scope: 'global', changes: [`rollback:${snapshot.id}`, `restoredAt:${snapshot.at}`] });
        return res.status(200).json({ ok: true, control, rolledBackTo: snapshot.id, appliesWithinSeconds: 15 });
      }

      const validation = botControlSchema.validateGlobalControl(req.body?.control);
      if (!validation.valid) return res.status(400).json({ error: validation.error });
      if (validation.value.alerts.enabled) {
        const channel = await fetchGuildChannel(validation.value.alerts.channelId);
        if (!channel || channel.type !== 0 || !channel.guild_id) return res.status(400).json({ error: 'The operations alert destination must be an accessible Discord text channel.' });
        const permissions = await getBotChannelPermissions(String(channel.guild_id), channel);
        if (!permissions.viewChannel || !permissions.sendMessages) return res.status(400).json({ error: 'The bot cannot view or send messages in the operations alert channel.' });
      }
      const current = await getBotControlGlobal();
      await appendBotControlSnapshot(current, session.user.id, 'Before global settings update');
      const control = await setBotControlGlobal(validation.value);
      const changes = [
        `defaultPrefix:${control.defaultPrefix}`,
        `disabledCommands:${control.disabledCommands.length}`,
        `maintenance:${control.maintenance.enabled}`,
        ...Object.entries(control.features).map(([key, enabled]) => `feature:${key}:${enabled}`),
        `presence:${control.presence.enabled}:${control.presence.rotate}:${control.presence.activityType}`,
        `alerts:${control.alerts.enabled}:${control.alerts.channelId || 'none'}`,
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
