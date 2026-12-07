import { getSession } from '../../../lib/session';
import { protectMutation } from '../../../lib/security';
import {
  userCanManageGuild, fetchGuildTextChannels, fetchGuildRoles, createTextChannel,
  getBotChannelPermissions,
} from '../../../lib/discord';
import {
  getGuildSettings, getBotControlGuild, setBotControlGuild, appendBotControlAudit,
  setGuildValue, resetGuildValue, KEYS,
} from '../../../lib/redis';
import botControlSchema from '../../../shared/botControl';

const ID_RE = /^\d{17,20}$/;
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,99}$/;
function channelName(value, fallback) {
  const name = String(value || fallback).trim().toLowerCase();
  if (!NAME_RE.test(name)) throw new Error('Channel names must use lowercase letters, numbers, hyphens or underscores.');
  return name;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Not logged in.' });
  const guildId = String(req.query.guildId || '');
  if (!ID_RE.test(guildId)) return res.status(400).json({ error: 'Invalid server ID.' });
  const allowed = await userCanManageGuild(session.accessToken, guildId);
  if (!allowed) return res.status(403).json({ error: 'You do not manage this Discord server.' });

  if (req.method === 'GET') {
    try {
      const [settings, channels, roles, control] = await Promise.all([
        getGuildSettings(guildId), fetchGuildTextChannels(guildId), fetchGuildRoles(guildId), getBotControlGuild(guildId),
      ]);
      return res.status(200).json({
        settings,
        channels: channels.map((c) => ({ id: String(c.id), name: String(c.name) })),
        roles: roles.filter((role) => role.id !== guildId && !role.managed).map((role) => ({ id: String(role.id), name: String(role.name), position: Number(role.position || 0) })).sort((a,b) => b.position-a.position),
        control,
      });
    } catch (error) {
      return res.status(502).json({ error: error.message || 'Could not load server setup options.' });
    }
  }

  if (req.method === 'POST') {
    if (!(await protectMutation(req, res, session.user.id, `setup:${guildId}`, { limit: 10, windowSeconds: 60 }))) return;
    try {
      const body = req.body || {};
      if (body.language !== 'ar' && body.language !== 'en') return res.status(400).json({ error: 'Choose Arabic or English.' });
      if (!botControlSchema.isValidPrefix(String(body.prefix || ''))) return res.status(400).json({ error: 'Prefix must be 1–5 visible characters without spaces.' });
      if (typeof body.rankedEnabled !== 'boolean' || typeof body.crossServerEnabled !== 'boolean') return res.status(400).json({ error: 'Ranked and cross-server options must be true or false.' });
      const selectedGames = Array.isArray(body.enabledGames) ? body.enabledGames.map(String) : [];
      const invalidGames = selectedGames.filter((game) => !botControlSchema.GAME_IDS.includes(game));
      if (invalidGames.length || selectedGames.length > botControlSchema.GAME_IDS.length) return res.status(400).json({ error: 'One or more selected games are unsupported.' });
      const roleIds = Array.isArray(body.staffRoleIds) ? body.staffRoleIds.map(String) : [];
      if (roleIds.length > 20 || roleIds.some((id) => !ID_RE.test(id))) return res.status(400).json({ error: 'Staff role selection is invalid.' });

      const [existingChannels, roles, currentControl] = await Promise.all([fetchGuildTextChannels(guildId), fetchGuildRoles(guildId), getBotControlGuild(guildId)]);
      const validRoles = new Set(roles.filter((role) => role.id !== guildId && !role.managed).map((role) => String(role.id)));
      if (roleIds.some((id) => !validRoles.has(id))) return res.status(400).json({ error: 'One or more staff roles do not belong to this server or cannot be selected.' });
      const byId = new Map(existingChannels.map((channel) => [String(channel.id), channel]));
      const byName = new Map(existingChannels.map((channel) => [String(channel.name), channel]));

      async function resolveChannel(choice, name, fallback, allowNone = false) {
        if (allowNone && choice === 'none') return null;
        if (choice && choice !== 'create') {
          const selected = byId.get(String(choice));
          if (!selected) throw new Error('A selected channel does not belong to this server. Reload the wizard and try again.');
          return selected;
        }
        const safeName = channelName(name, fallback);
        const existing = byName.get(safeName);
        if (existing) return existing;
        return createTextChannel(guildId, safeName, 'Crossover Server Setup Wizard');
      }

      const gameRoom = await resolveChannel(body.gameRoomChoice, body.gameRoomName, 'crossgames');
      const rankedRoom = body.rankedEnabled ? await resolveChannel(body.rankedRoomChoice, body.rankedRoomName, 'cross-ranked') : null;
      const modLogRoom = await resolveChannel(body.logRoomChoice || 'none', body.logRoomName, 'cross-logs', true);

      for (const [label, channel] of [['game', gameRoom], ['ranked', rankedRoom], ['logs', modLogRoom]]) {
        if (!channel) continue;
        if (String(channel.guild_id || guildId) !== guildId || Number(channel.type) !== 0) {
          const notTextMessages = { game: 'The selected game destination is not a text channel in this server.', ranked: 'The selected ranked destination is not a text channel in this server.', logs: 'The selected logs destination is not a text channel in this server.' };
          throw new Error(notTextMessages[label]);
        }
        const permissions = await getBotChannelPermissions(guildId, channel);
        if (!permissions.viewChannel || !permissions.sendMessages) {
          const permissionMessages = { game: 'The bot cannot view and send messages in the selected game channel. Fix Discord channel permissions and retry.', ranked: 'The bot cannot view and send messages in the selected ranked channel. Fix Discord channel permissions and retry.', logs: 'The bot cannot view and send messages in the selected logs channel. Fix Discord channel permissions and retry.' };
          throw new Error(permissionMessages[label]);
        }
        if (label === 'ranked' && (!permissions.createPublicThreads || !permissions.sendMessagesInThreads)) throw new Error('The bot also needs Create Public Threads and Send Messages in Threads in the Ranked channel.');
      }

      const nextControl = botControlSchema.validateGuildControl({
        ...currentControl,
        disabledGames: botControlSchema.GAME_IDS.filter((game) => !selectedGames.includes(game)),
        rankedEnabled: body.rankedEnabled,
        modLogChannelId: modLogRoom?.id || null,
        staffRoleIds: roleIds,
      });
      if (!nextControl.valid) return res.status(400).json({ error: nextControl.error });

      await Promise.all([
        setGuildValue(KEYS.roomNames, guildId, { channelId: String(gameRoom.id), name: String(gameRoom.name) }),
        rankedRoom ? setGuildValue(KEYS.rankedRoomNames, guildId, { channelId: String(rankedRoom.id), name: String(rankedRoom.name) }) : resetGuildValue(KEYS.rankedRoomNames, guildId),
        setGuildValue(KEYS.languages, guildId, body.language),
        setGuildValue(KEYS.prefixes, guildId, body.prefix),
        setGuildValue(KEYS.onlineMode, guildId, body.crossServerEnabled),
        setBotControlGuild(guildId, nextControl.value),
      ]);
      const changes = [
        `wizard:language:${body.language}`, `wizard:prefix:${body.prefix}`,
        `wizard:gameRoom:${gameRoom.id}`, `wizard:rankedRoom:${rankedRoom?.id || 'disabled'}`,
        `wizard:logRoom:${modLogRoom?.id || 'none'}`, `wizard:enabledGames:${selectedGames.join(',')}`,
        `wizard:crossServer:${body.crossServerEnabled}`, `wizard:staffRoles:${roleIds.length}`,
      ];
      await appendBotControlAudit({ actorId: session.user.id, scope: 'guild', guildId, changes }).catch((error) => console.error('Setup wizard audit failed:', error.message));
      return res.status(200).json({ ok: true, guildId, language: body.language, prefix: body.prefix, gameRoom: { id: gameRoom.id, name: gameRoom.name }, rankedRoom: rankedRoom ? { id: rankedRoom.id, name: rankedRoom.name } : null, logRoom: modLogRoom ? { id: modLogRoom.id, name: modLogRoom.name } : null, enabledGames: selectedGames, rankedEnabled: body.rankedEnabled, crossServerEnabled: body.crossServerEnabled });
    } catch (error) {
      console.error('Server Setup Wizard failed:', error.message);
      return res.status(502).json({ error: error.message || 'Could not complete server setup.' });
    }
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).end();
}
