// Every call here is a plain REST request (with either the user's OAuth
// token or the bot's own token) — nothing here needs a live gateway
// connection, which is exactly why this can run as short-lived serverless
// functions on Vercel instead of a long-running process.

const API = 'https://discord.com/api/v10';
const DISCORD_REQUEST_TIMEOUT_MS = 8_000;
const { remoteGetJSON } = require('./redis');

function requestDiscord(url, options = {}) {
  return fetch(url, {
    ...options,
    signal: options.signal || AbortSignal.timeout(DISCORD_REQUEST_TIMEOUT_MS),
  });
}

const ADMINISTRATOR = 0x8n;
const MANAGE_GUILD = 0x20n;

function redirectUri() {
  return `${process.env.DASHBOARD_BASE_URL.replace(/\/+$/, '')}/api/auth/callback`;
}

function getOAuthUrl(state) {
  const params = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: 'identify guilds',
    state,
  });
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
}

async function exchangeCodeForToken(code) {
  const body = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID,
    client_secret: process.env.DISCORD_CLIENT_SECRET,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri(),
  });
  const res = await requestDiscord(`${API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) throw new Error(`Discord token exchange failed: HTTP ${res.status}`);
  return res.json(); // { access_token, refresh_token, expires_in, ... }
}

async function fetchCurrentUser(accessToken) {
  const res = await requestDiscord(`${API}/users/@me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`Discord /users/@me failed: HTTP ${res.status}`);
  return res.json();
}

/** Guilds the LOGGED-IN USER belongs to (their OAuth token). */
// Short-lived per-token cache. Page navigation can trigger several SSR
// requests in quick succession; Discord guild membership rarely changes
// second-to-second, so avoid paying the OAuth API round-trip on every page.
const userGuildsCache = new Map();
const USER_GUILDS_TTL = 30_000;
const crypto = require('crypto');

async function fetchGuildPages(pathBuilder, authorization) {
  const all = [];
  let after = '';
  for (let page = 0; page < 50; page += 1) {
    const url = pathBuilder(after);
    const res = await requestDiscord(url, { headers: { Authorization: authorization } });
    if (!res.ok) {
      const error = new Error(`Discord guild list failed: HTTP ${res.status}`);
      error.status = res.status;
      throw error;
    }
    const rows = await res.json();
    if (!Array.isArray(rows)) throw new Error('Discord returned an invalid guild list.');
    all.push(...rows);
    if (rows.length < 200) break;
    const lastId = String(rows[rows.length - 1]?.id || '');
    if (!lastId || lastId === after) break;
    after = lastId;
  }
  return all;
}

async function fetchUserGuilds(accessToken) {
  const now = Date.now();
  const cacheKey = crypto.createHash('sha256').update(String(accessToken)).digest('hex');
  const cached = userGuildsCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.value;

  const guilds = await fetchGuildPages(
    (after) => `${API}/users/@me/guilds?limit=200${after ? `&after=${encodeURIComponent(after)}` : ''}`,
    `Bearer ${accessToken}`
  );
  userGuildsCache.set(cacheKey, { value: guilds, expiresAt: now + USER_GUILDS_TTL });
  if (userGuildsCache.size > 500) {
    for (const [key, entry] of userGuildsCache) {
      if (entry.expiresAt <= now || userGuildsCache.size > 450) userGuildsCache.delete(key);
      if (userGuildsCache.size <= 450) break;
    }
  }
  return guilds;
}

/**
 * Guilds the bot itself is in, from the live Gateway heartbeat. Discord's
 * /users/@me/guilds route is an OAuth user endpoint and must never be called
 * with a Bot token. The bot publishes this small roster to shared Redis;
 * Vercel functions can then use the same authoritative list without keeping
 * process-local state or exposing the bot token to a user-facing endpoint.
 */
let botGuildsCache = { value: null, expiresAt: 0 };
const BOT_GUILD_ROSTER_MAX_AGE_MS = 90_000;

async function fetchBotGuilds() {
  if (botGuildsCache.value && botGuildsCache.expiresAt > Date.now()) return botGuildsCache.value;

  const heartbeat = await remoteGetJSON('crossover:bot:heartbeat', null);
  // Measure freshness after the network read; taking the timestamp before the
  // await would classify a just-written heartbeat as a tiny future timestamp.
  const now = Date.now();
  const heartbeatAt = Number(heartbeat?.at || 0);
  const heartbeatAge = now - heartbeatAt;
  if (!heartbeat || heartbeat.online !== true || !Number.isFinite(heartbeatAt) || heartbeatAge < 0 || heartbeatAge > BOT_GUILD_ROSTER_MAX_AGE_MS) {
    throw new Error('The Crossover bot guild list is unavailable. Restart the updated bot and verify that it can write to the shared Redis database.');
  }
  if (!Array.isArray(heartbeat.guildList)) {
    throw new Error('The Crossover bot has not published its guild list yet. Update and restart the bot, then reload this page.');
  }

  const guilds = heartbeat.guildList
    .filter((guild) => /^\d{17,20}$/.test(String(guild?.id || '')) && typeof guild?.name === 'string')
    .map((guild) => ({
      id: String(guild.id),
      name: String(guild.name).slice(0, 100),
      icon: guild.icon ? String(guild.icon) : null,
    }));

  botGuildsCache = { value: guilds, expiresAt: now + 20_000 };
  return guilds;
}

function canManageGuild(permissionsString) {
  try {
    const bits = BigInt(permissionsString);
    return (bits & ADMINISTRATOR) === ADMINISTRATOR || (bits & MANAGE_GUILD) === MANAGE_GUILD;
  } catch {
    return false;
  }
}

/**
 * Guilds where the signed-in user is a member and the bot is installed.
 * The canManage flag is retained separately for moderator-only actions.
 */
async function fetchMutualGuilds(accessToken) {
  const [userGuilds, botGuilds] = await Promise.all([fetchUserGuilds(accessToken), fetchBotGuilds()]);
  const botGuildIds = new Set(botGuilds.map((guild) => String(guild.id)));
  return userGuilds
    .filter((guild) => botGuildIds.has(String(guild.id)))
    .map((guild) => ({
      ...guild,
      canManage: Boolean(guild.owner === true || canManageGuild(guild.permissions)),
    }));
}

async function fetchManageableMutualGuilds(accessToken) {
  const guilds = await fetchMutualGuilds(accessToken);
  return guilds.filter((guild) => guild.canManage);
}

/**
 * One lookup for everything the per-server pages need to know about the
 * logged-in user: can they manage this guild, and are they its actual owner
 * (Discord marks that with `owner: true` on the user's own guild list).
 */
async function getUserGuildAccess(accessToken, guildId) {
  const userGuilds = await fetchUserGuilds(accessToken);
  const guild = userGuilds.find((g) => g.id === guildId);
  return {
    canManage: Boolean(guild && canManageGuild(guild.permissions)),
    isServerOwner: Boolean(guild && guild.owner === true),
    // True when the user is still a member of this server (Discord lists every
    // guild the user is in, not only the ones they can manage).
    inGuild: Boolean(guild),
    name: guild?.name || 'This server',
  };
}

/** Confirms the user still has manage-permission on ONE specific guild (re-checked server-side before every write). */
async function userCanManageGuild(accessToken, guildId) {
  const userGuilds = await fetchUserGuilds(accessToken);
  const guild = userGuilds.find((g) => g.id === guildId);
  return Boolean(guild && canManageGuild(guild.permissions));
}

/** All text channels in a guild, via the bot's own token (needed for the "pick the game room" dropdown). */
async function fetchGuildTextChannels(guildId) {
  const res = await requestDiscord(`${API}/guilds/${guildId}/channels`, {
    headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` },
  });
  if (!res.ok) throw new Error(`Discord guild channels failed: HTTP ${res.status}`);
  const channels = await res.json();
  return channels.filter((c) => c.type === 0); // 0 = GUILD_TEXT
}

/** Renames an existing channel (bot token) — equivalent to the bot's own !chname. */
async function renameChannel(channelId, newName) {
  const res = await requestDiscord(`${API}/channels/${channelId}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name: newName }),
  });
  if (!res.ok) throw new Error(`Discord channel rename failed: HTTP ${res.status}`);
  return res.json();
}

function guildIconUrl(guild) {
  if (!guild.icon) return null;
  const ext = guild.icon.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.${ext}?size=64`;
}


const VIEW_CHANNEL = 0x400n;
const SEND_MESSAGES = 0x800n;
const CREATE_PUBLIC_THREADS = 0x800000000n; // Discord permission bit 35
const SEND_MESSAGES_IN_THREADS = 0x4000000000n; // Discord permission bit 38
const BOT_ADMINISTRATOR = 0x8n;

async function discordFetch(pathname, options = {}) {
  const res = await requestDiscord(`${API}${pathname}`, {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: options.auth || `Bot ${process.env.DISCORD_BOT_TOKEN}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.message || ''; } catch {}
    const err = new Error(`Discord API ${pathname} failed: HTTP ${res.status}${detail ? ` — ${detail}` : ''}`);
    err.status = res.status;
    throw err;
  }
  if (res.status === 204) return null;
  return res.json();
}

async function fetchGuildChannel(channelId) {
  return discordFetch(`/channels/${channelId}`);
}

let botUserIdPromise = null;

/** Get the bot account's real user id once per serverless invocation. */
async function fetchBotUser() {
  if (!botUserIdPromise) {
    botUserIdPromise = discordFetch('/users/@me');
  }
  return botUserIdPromise;
}

/**
 * Discord's guild-member endpoint expects an actual USER_ID.
 * `/members/@me` is not a valid way to address the bot here and returns
 * HTTP 400 Invalid Form Body. Resolve the bot id first, then fetch its
 * member object in the target guild.
 */
async function fetchBotMember(guildId) {
  const botUser = await fetchBotUser();
  return discordFetch(`/guilds/${guildId}/members/${botUser.id}`);
}

async function fetchGuildRoles(guildId) {
  return discordFetch(`/guilds/${guildId}/roles`);
}

/**
 * Resolve View Channel / Send Messages for the bot against one channel.
 * This follows Discord's documented guild + channel-overwrite permission
 * resolution, including Administrator bypass and member-specific overwrites.
 */
async function getBotChannelPermissions(guildId, channel) {
  const [member, roles] = await Promise.all([fetchBotMember(guildId), fetchGuildRoles(guildId)]);
  const roleMap = new Map(roles.map((r) => [r.id, r]));
  const everyone = roleMap.get(guildId);
  let permissions = BigInt(everyone?.permissions || '0');

  for (const roleId of member.roles || []) {
    const role = roleMap.get(roleId);
    if (role) permissions |= BigInt(role.permissions || '0');
  }

  if ((permissions & BOT_ADMINISTRATOR) === ADMINISTRATOR) {
    return { viewChannel: true, sendMessages: true, createPublicThreads: true, sendMessagesInThreads: true, administrator: true };
  }

  const overwrites = Array.isArray(channel.permission_overwrites) ? channel.permission_overwrites : [];
  const everyoneOverwrite = overwrites.find((o) => o.id === guildId);
  if (everyoneOverwrite) {
    permissions &= ~BigInt(everyoneOverwrite.deny || '0');
    permissions |= BigInt(everyoneOverwrite.allow || '0');
  }

  let roleAllow = 0n;
  let roleDeny = 0n;
  const memberRoleIds = new Set(member.roles || []);
  for (const overwrite of overwrites) {
    if (overwrite.type !== 0 || overwrite.id === guildId || !memberRoleIds.has(overwrite.id)) continue;
    roleAllow |= BigInt(overwrite.allow || '0');
    roleDeny |= BigInt(overwrite.deny || '0');
  }
  permissions &= ~roleDeny;
  permissions |= roleAllow;

  const memberOverwrite = overwrites.find((o) => o.type === 1 && o.id === member.user?.id);
  if (memberOverwrite) {
    permissions &= ~BigInt(memberOverwrite.deny || '0');
    permissions |= BigInt(memberOverwrite.allow || '0');
  }

  return {
    viewChannel: (permissions & VIEW_CHANNEL) === VIEW_CHANNEL,
    sendMessages: (permissions & SEND_MESSAGES) === SEND_MESSAGES,
    createPublicThreads: (permissions & CREATE_PUBLIC_THREADS) === CREATE_PUBLIC_THREADS,
    sendMessagesInThreads: (permissions & SEND_MESSAGES_IN_THREADS) === SEND_MESSAGES_IN_THREADS,
    administrator: false,
  };
}

async function getGameRoomHealth(guildId, settings) {
  const configuredId = settings?.room?.channelId || null;
  const roomName = settings?.room?.name || 'crossgames';
  let channel = null;
  let source = 'missing';

  if (configuredId) {
    try {
      channel = await fetchGuildChannel(configuredId);
      if (channel?.guild_id !== guildId || channel.type !== 0) channel = null;
      else source = 'configured';
    } catch (err) {
      if (err.status !== 404) throw err;
    }
  }

  // The bot itself can recover by name, exactly like ensureRoom() does.
  if (!channel) {
    const channels = await fetchGuildChannels(guildId);
    channel = channels.find((c) => c.type === 0 && c.name === roomName) || null;
    if (channel) source = 'name';
  }

  if (!channel) {
    return {
      status: 'missing',
      channelId: configuredId,
      channelName: roomName,
      viewChannel: false,
      sendMessages: false,
      source,
      message: 'The configured game room does not exist.',
    };
  }

  const perms = await getBotChannelPermissions(guildId, channel);
  const healthy = perms.viewChannel && perms.sendMessages;
  return {
    status: healthy ? 'healthy' : 'permissions',
    channelId: channel.id,
    channelName: channel.name,
    viewChannel: perms.viewChannel,
    sendMessages: perms.sendMessages,
    administrator: perms.administrator,
    source,
    message: healthy
      ? 'The game room exists and the bot can view and send messages.'
      : 'The game room exists, but the bot is missing View Channel and/or Send Messages.',
  };
}

async function fetchGuildAutoModStatus(guildId) {
  // IMPORTANT: AutoMod rules are read through the bot/app authorization here.
  // A normal Discord OAuth2 user access token is not a replacement for the
  // bot token on this endpoint and can return HTTP 401 Unauthorized.
  // The bot must have Manage Server (or Administrator) in the guild.
  const rules = await discordFetch(`/guilds/${guildId}/auto-moderation/rules`);
  const customWords = rules.some(
    (rule) =>
      rule.enabled === true &&
      rule.trigger_type === 1 &&
      Array.isArray(rule.actions) &&
      rule.actions.some((action) => action.type === 1)
  );
  return {
    enabled: customWords,
    ruleCount: rules.filter((rule) => rule.enabled === true && rule.trigger_type === 1).length,
  };
}

async function createGameRoom(guildId, name = 'crossgames') {
  const channel = await discordFetch(`/guilds/${guildId}/channels`, {
    method: 'POST',
    body: JSON.stringify({
      name: name || 'crossgames',
      type: 0,
      reason: 'Crossover dashboard — recreate game room',
    }),
  });
  return channel;
}

async function createTextChannel(guildId, name, reason = 'Crossover Server Setup Wizard') {
  const safeName = String(name || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,99}$/.test(safeName)) throw new Error('Channel names must use lowercase letters, numbers, hyphens or underscores.');
  return discordFetch(`/guilds/${guildId}/channels`, { method: 'POST', body: JSON.stringify({ name: safeName, type: 0, reason: String(reason).slice(0, 480) }) });
}

/**
 * DMs a user from the bot (bot token). Discord needs two calls: open (or reuse)
 * the DM channel, then post in it. Fails with 403 / code 50007 when the user
 * has DMs closed or shares no server with the bot — callers treat that as "skip".
 * `payload` is a normal create-message body: { content, allowed_mentions, ... }.
 */
async function sendDirectMessage(userId, payload) {
  const channel = await discordFetch('/users/@me/channels', {
    method: 'POST',
    body: JSON.stringify({ recipient_id: userId }),
    signal: AbortSignal.timeout(3000),
  });
  return discordFetch(`/channels/${channel.id}/messages`, {
    method: 'POST',
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(3000),
  });
}

async function fetchGuildChannels(guildId) {
  const channels = await discordFetch(`/guilds/${guildId}/channels`);
  return channels.filter((c) => c.type === 0);
}

async function deleteGuildSetting(mapKey, guildId, fallback) {
  // Kept here as a semantic helper for API callers; actual persistence lives
  // in lib/redis.js so all settings use the same remote store.
  return { mapKey, guildId, fallback };
}

async function fetchGuild(guildId) {
  return discordFetch(`/guilds/${guildId}`);
}

/** One guild member (bot token), or null when that user isn't in the server. */
async function fetchGuildMember(guildId, userId) {
  try {
    return await discordFetch(`/guilds/${guildId}/members/${userId}`);
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

/** Members whose username/nickname starts with `query` (bot token). */
async function searchGuildMembers(guildId, query, limit = 8) {
  return discordFetch(`/guilds/${guildId}/members/search?query=${encodeURIComponent(query)}&limit=${limit}`);
}

module.exports = {
  getUserGuildAccess,
  fetchGuild,
  fetchGuildMember,
  searchGuildMembers,
  getOAuthUrl,
  exchangeCodeForToken,
  fetchCurrentUser,
  fetchUserGuilds,
  fetchBotGuilds,
  fetchManageableMutualGuilds,
  fetchMutualGuilds,
  userCanManageGuild,
  fetchGuildTextChannels,
  renameChannel,
  fetchGuildChannel,
  fetchBotMember,
  fetchGuildRoles,
  getBotChannelPermissions,
  getGameRoomHealth,
  fetchGuildAutoModStatus,
  createGameRoom,
  createTextChannel,
  fetchGuildChannels,
  guildIconUrl,
  fetchBotStatus,
  sendDirectMessage,
};

/**
 * Reads the bot process heartbeat written by the live Discord gateway process.
 * A valid REST bot token alone is not enough to call a disconnected process online.
 */
async function fetchBotStatus() {
  try {
    const heartbeat = await remoteGetJSON('crossover:bot:heartbeat', null);
    const age = heartbeat?.at ? Date.now() - Number(heartbeat.at) : Infinity;
    const fresh = Number.isFinite(age) && age >= 0 && age <= 60_000;
    const online = Boolean(fresh && heartbeat?.online);
    return {
      online,
      ping: fresh && Number.isFinite(Number(heartbeat?.ping)) ? Math.max(0, Math.round(Number(heartbeat.ping))) : null,
      uptime: fresh && heartbeat?.startedAt ? formatUptime(Date.now() - Number(heartbeat.startedAt)) : null,
      version: heartbeat?.version || process.env.CROSSOVER_VERSION || 'unknown',
      username: fresh ? heartbeat?.username || null : null,
      guilds: fresh && Number.isFinite(Number(heartbeat?.guilds)) ? Number(heartbeat.guilds) : null,
      lastSeenAt: heartbeat?.at || null,
    };
  } catch (err) {
    return { online: false, ping: null, uptime: null, version: process.env.CROSSOVER_VERSION || 'unknown', error: err.message };
  }
}

function formatUptime(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}
