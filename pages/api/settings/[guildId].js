import { getSession } from '../../../lib/session';
import { protectMutation } from '../../../lib/security';
import {
  userCanManageGuild,
  fetchGuildTextChannels,
  renameChannel,
  getGameRoomHealth,
  fetchGuildAutoModStatus,
  createGameRoom,
} from '../../../lib/discord';
import { getGuildSettings, setGuildValue, resetGuildValue, KEYS } from '../../../lib/redis';

// Mirrors the bot's own handlers/prefix.js validatePrefix() rules, so a
// prefix saved here is guaranteed to also be accepted there.
const MAX_PREFIX_LENGTH = 5;
function validatePrefix(candidate) {
  if (typeof candidate !== 'string') return 'The prefix must be text.';
  if (!candidate) return 'The prefix can\u2019t be empty.';
  if (/\s/.test(candidate)) return 'The prefix can\u2019t contain spaces.';
  if (candidate.length > MAX_PREFIX_LENGTH) return `The prefix can be at most ${MAX_PREFIX_LENGTH} characters long.`;
  if (candidate.startsWith('@') || candidate.startsWith('#')) return 'The prefix can\u2019t start with @ or #.';
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Not logged in.' });

  const { guildId } = req.query;
  if (typeof guildId !== 'string' || !/^\d{17,20}$/.test(guildId)) return res.status(400).json({ error: 'Bad server id.' });
  if (!(await protectMutation(req, res, session.user.id, `settings:${guildId}`, { limit: 30, windowSeconds: 60 }))) return;

  // Re-checked on every request (not trusted from the client) — this is the
  // one thing standing between "any logged-in user" and "only an admin of
  // this specific server".
  const allowed = await userCanManageGuild(session.accessToken, guildId);
  if (!allowed) return res.status(403).json({ error: 'You do not manage this server.' });

  if (req.method === 'GET') {
    try {
      const [settings, channels] = await Promise.all([getGuildSettings(guildId), fetchGuildTextChannels(guildId)]);
      const [roomResult, automodResult] = await Promise.allSettled([
        getGameRoomHealth(guildId, settings),
        fetchGuildAutoModStatus(guildId),
      ]);
      return res.status(200).json({
        settings,
        channels,
        roomHealth:
          roomResult.status === 'fulfilled'
            ? roomResult.value
            : { status: 'unknown', message: roomResult.reason?.message || 'Could not inspect the game room.' },
        automod:
          automodResult.status === 'fulfilled'
            ? automodResult.value
            : { enabled: null, error: automodResult.reason?.message || 'Could not read AutoMod rules.' },
      });
    } catch (err) {
      return res.status(502).json({ error: err.message });
    }
  }

  if (req.method === 'POST') {
    const { action, prefix, language, onlineEnabled, channelId, renameTo } = req.body || {};
    try {
      // Danger-zone resets intentionally remove only this guild's override.
      // The bot then falls back to the exact defaults used by its handlers.
      if (action === 'resetPrefix') {
        await resetGuildValue(KEYS.prefixes, guildId);
      } else if (action === 'resetLanguage') {
        await resetGuildValue(KEYS.languages, guildId);
      } else if (action === 'resetRoom') {
        await resetGuildValue(KEYS.roomNames, guildId);
      } else if (action === 'resetOnline') {
        await resetGuildValue(KEYS.onlineMode, guildId);
      } else if (action === 'recreateRoom') {
        const current = await getGuildSettings(guildId);
        const health = await getGameRoomHealth(guildId, current);
        if (health.status !== 'missing') {
          return res.status(409).json({
            error:
              health.status === 'healthy'
                ? 'The game room already exists and is healthy.'
                : 'The game room already exists, but its permissions need fixing.',
            roomHealth: health,
          });
        }
        const channel = await createGameRoom(guildId, current.room.name || 'crossgames');
        await setGuildValue(KEYS.roomNames, guildId, { channelId: channel.id, name: channel.name });
      } else if (action) {
        return res.status(400).json({ error: 'Unknown dashboard action.' });
      }
      if (prefix !== undefined) {
        const error = validatePrefix(prefix);
        if (error) return res.status(400).json({ error });
        await setGuildValue(KEYS.prefixes, guildId, prefix);
      }

      if (language !== undefined) {
        if (language !== 'en' && language !== 'ar') return res.status(400).json({ error: 'Unsupported language.' });
        await setGuildValue(KEYS.languages, guildId, language);
      }

      if (onlineEnabled !== undefined) {
        if (typeof onlineEnabled !== 'boolean') return res.status(400).json({ error: 'onlineEnabled must be true or false.' });
        await setGuildValue(KEYS.onlineMode, guildId, onlineEnabled);
      }

      // Point the game room at a different existing channel (equivalent to
      // the bot's own !chset), optionally renaming it too (!chname).
      if (channelId) {
        if (typeof channelId !== 'string' || !/^\d{17,20}$/.test(channelId)) return res.status(400).json({ error: 'Invalid channel id.' });
        if (renameTo !== undefined && (typeof renameTo !== 'string' || renameTo.length < 1 || renameTo.length > 100)) return res.status(400).json({ error: 'Channel name must contain 1–100 characters.' });
        const channels = await fetchGuildTextChannels(guildId);
        const channel = channels.find((c) => c.id === channelId);
        if (!channel) return res.status(400).json({ error: 'That channel was not found in this server.' });

        let finalName = channel.name;
        if (renameTo && renameTo !== channel.name) {
          const renamed = await renameChannel(channelId, renameTo);
          finalName = renamed.name;
        }
        await setGuildValue(KEYS.roomNames, guildId, { channelId, name: finalName });
      }

      const settings = await getGuildSettings(guildId);
      const [roomResult, automodResult] = await Promise.allSettled([
        getGameRoomHealth(guildId, settings),
        fetchGuildAutoModStatus(guildId),
      ]);
      return res.status(200).json({
        settings,
        roomHealth: roomResult.status === 'fulfilled' ? roomResult.value : null,
        automod: automodResult.status === 'fulfilled' ? automodResult.value : null,
      });
    } catch (err) {
      console.error('Settings update failed:', err.message);
      return res.status(502).json({ error: err.message });
    }
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).end();
};
