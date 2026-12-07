// Upstash Redis REST client shared by the dashboard. The primary database is
// authoritative. The optional second database receives best-effort mirrors; it
// can serve read-only degraded requests, but is never an automatic write failover.
const crypto = require('crypto');
const botControlSchema = require('../shared/botControl');
const cleanEnv = (value) => String(value || '').trim().replace(/^['"]|['"]$/g, '').trim().replace(/\/+$/, '');
function normalizeUrl(value, label) {
  let raw = cleanEnv(value);
  if (!raw) return '';
  if (/^rediss?:\/\//i.test(raw)) {
    console.error(`Invalid ${label}: use the Upstash REST URL (https://...upstash.io), not a Redis TCP URL.`);
    return '';
  }
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const parsed = new URL(raw);
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname && parsed.pathname !== '/')) {
      throw new Error('Use the base REST URL only (scheme + hostname), without credentials, path, query, or fragment.');
    }
    if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') throw new Error('HTTPS is required in production.');
    return parsed.origin.replace(/\/+$/, '');
  } catch (err) {
    console.error(`Invalid ${label}: ${err.message}`);
    return '';
  }
}
const UPSTASH_URL = normalizeUrl(process.env.UPSTASH_REDIS_REST_URL, 'UPSTASH_REDIS_REST_URL');
const UPSTASH_TOKEN = cleanEnv(process.env.UPSTASH_REDIS_REST_TOKEN);
const BACKUP_URL = normalizeUrl(process.env.UPSTASH_REDIS_REST_URL_2, 'UPSTASH_REDIS_REST_URL_2');
const BACKUP_TOKEN = cleanEnv(process.env.UPSTASH_REDIS_REST_TOKEN_2);
const backupPartiallyConfigured = Boolean(cleanEnv(process.env.UPSTASH_REDIS_REST_URL_2) || BACKUP_TOKEN) && !(BACKUP_URL && BACKUP_TOKEN);
if (backupPartiallyConfigured) console.error('Backup Redis is partially configured. Set both _2 variables or remove both to disable the backup.');
const stores = [];
if (UPSTASH_URL && UPSTASH_TOKEN) stores.push({ name: 'primary', url: UPSTASH_URL, token: UPSTASH_TOKEN });
if (BACKUP_URL && BACKUP_TOKEN) stores.push({ name: 'backup', url: BACKUP_URL, token: BACKUP_TOKEN });
const configured = stores.length > 0;
const REQUEST_TIMEOUT_MS = 10000;

async function requestStore(store, path, options = {}) {
  const response = await fetch(`${store.url}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${store.token}`,
      ...(options.headers || {}),
    },
    signal: options.signal || AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Upstash ${store.name} request failed: HTTP ${response.status}`);
  return response;
}

async function remoteGet(key) {
  if (!configured) throw new Error('UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN are not set.');
  const errors = [];
  for (const store of stores) {
    try {
      const response = await requestStore(store, `/get/${encodeURIComponent(key)}`);
      const data = await response.json();
      return typeof data.result === 'string' ? data.result : null;
    } catch (err) {
      errors.push(`${store.name}: ${err.message}`);
    }
  }
  throw new Error(`Could not read Redis key ${key}. ${errors.join(' | ')}`);
}

async function remoteSetJSON(key, value) {
  if (!configured) throw new Error('UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN are not set.');
  const primary = stores.find((store) => store.name === 'primary');
  if (!primary) throw new Error('The primary Redis database is not configured.');
  const body = JSON.stringify(value);
  await requestStore(primary, `/set/${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
  });
  const backup = stores.find((store) => store.name === 'backup');
  if (backup) {
    try {
      await requestStore(backup, `/set/${encodeURIComponent(key)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      });
    } catch (err) {
      console.error(`Primary Redis write succeeded but backup replication failed for "${key}": ${err.message}`);
    }
  }
  return true;
}

function isReadOnlyPipeline(commands) {
  const readOnly = new Set([
    'GET', 'MGET', 'HGET', 'HMGET', 'HGETALL', 'HEXISTS', 'HLEN', 'HKEYS', 'HVALS',
    'LRANGE', 'LINDEX', 'LLEN', 'SCARD', 'SISMEMBER', 'SMEMBERS', 'SRANDMEMBER',
    'ZRANGE', 'ZREVRANGE', 'ZSCORE', 'ZCARD', 'ZCOUNT', 'EXISTS', 'TTL', 'PTTL',
    'TYPE', 'STRLEN', 'GETRANGE', 'PING', 'DBSIZE',
  ]);
  return Array.isArray(commands) && commands.length > 0 && commands.every((command) =>
    Array.isArray(command) && readOnly.has(String(command[0] || '').toUpperCase())
  );
}

async function executePipelineOnStore(store, body, expectedLength) {
  const response = await requestStore(store, '/pipeline', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
  });
  const data = await response.json();
  if (!Array.isArray(data) || data.length !== expectedLength) throw new Error('Unexpected Upstash pipeline response.');
  return data.map((entry) => {
    if (entry && entry.error) throw new Error(`Upstash: ${entry.error}`);
    return entry?.result;
  });
}

async function remotePipeline(commands) {
  if (!configured) throw new Error('UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN are not set.');
  if (!Array.isArray(commands) || commands.length === 0) return [];
  const primary = stores.find((store) => store.name === 'primary');
  const backup = stores.find((store) => store.name === 'backup');
  if (!primary) throw new Error('The primary Redis database is not configured.');
  const body = JSON.stringify(commands);
  let primaryValues;
  try {
    primaryValues = await executePipelineOnStore(primary, body, commands.length);
  } catch (err) {
    if (!isReadOnlyPipeline(commands) || !backup) {
      throw new Error(`Primary Redis is unavailable; write operations are paused to prevent split-brain data. ${err.message}`);
    }
    try {
      console.warn('Primary Redis is unavailable; serving a read-only request from the backup database.');
      return await executePipelineOnStore(backup, body, commands.length);
    } catch (backupErr) {
      throw new Error(`Redis read failed on primary and backup: ${err.message} | ${backupErr.message}`);
    }
  }
  if (backup) {
    try {
      await executePipelineOnStore(backup, body, commands.length);
    } catch (err) {
      console.error(`Primary Redis pipeline succeeded but backup replication failed: ${err.message}`);
    }
  }
  return primaryValues;
}

async function getRedisDiagnostics() {
  const output = { configured, primary: { configured: false, online: false }, backup: { configured: false, online: false } };
  for (const store of stores) {
    const startedAt = Date.now();
    const status = { configured: true, online: false, latencyMs: null, error: null };
    try {
      const values = await executePipelineOnStore(store, JSON.stringify([['PING'], ['DBSIZE']]), 2);
      const ping = String(values?.[0] || '').toUpperCase();
      if (ping !== 'PONG') throw new Error('Redis ping did not return PONG.');
      status.online = true;
      status.dbSize = Number(values?.[1] || 0);
      status.latencyMs = Date.now() - startedAt;
    } catch (error) {
      status.error = String(error.message || 'Redis diagnostic failed.').slice(0, 180);
    }
    output[store.name] = status;
  }
  return output;
}

async function remoteGetJSON(key, fallback = {}) {
  const raw = await remoteGet(key);
  if (raw == null) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

// Exact same keys the bot uses — see handlers/prefix.js, handlers/gameRoom.js,
// handlers/language.js, handlers/onlineMode.js, handlers/stats.js,
// handlers/scores.js in the bot's own repo.
const KEYS = {
  prefixes: 'crossover:prefixes', // { guildId: "!" }
  roomNames: 'crossover:roomNames', // { guildId: { channelId, name } }
  rankedRoomNames: 'crossover:rankedRoomNames', // { guildId: { channelId, name } }
  languages: 'crossover:languages', // { guildId: "en" | "ar" }
  onlineMode: 'crossover:onlineMode', // { guildId: true | false }
  stats: 'crossover:stats', // { days: { "YYYY-MM-DD": { total, games, guilds } }, guildNames }
  scores: 'crossover:scores', // { users: { userId: { name, points, w, l, d, guilds, ... } } }
  blocklist: 'crossover:blocklist', // { blockerId: { blockedId: { username, at } } }
  playersVisibility: 'crossover:playersVisibility', // { userId: bool, points: bool, ... } — see PLAYERS_VISIBILITY_DEFAULTS
  friendlist: 'crossover:friendlist', // { userId: { friendId: { username, at } } } — see handlers/friendlist.js
  transactions: 'crossover:transactions', // per-user append-only economic audit trail
  botControlGuilds: 'crossover:bot:control:guilds', // per-server website controls consumed by the bot
  botControlGlobal: 'crossover:bot:control:global', // owner-only global bot controls
  botControlAudit: 'crossover:bot:control:audit', // bounded audit history for control changes
  botControlSnapshots: 'crossover:bot:control:snapshots', // bounded encrypted-session-safe rollback snapshots
  fraudCases: 'crossover:core:fraud:cases', // owner-reviewed risk cases, not automatic punishments
  rankedFrozen: 'crossover:ranked:frozen', // temporary queue/rating restrictions
  rankedHeldResults: 'crossover:ranked:held-results', // verified results held for owner review
  rankedReviewActions: 'crossover:ranked:review-actions', // owner-approved actions consumed by bot runtime
  rankedPairHistory: 'crossover:ranked:pair-history', // bounded 24-hour repeated-opponent integrity signals
};

/** Reads every stored setting for one guild, applying the bot's own defaults. */
async function getGuildSettings(guildId) {
  const [prefixes, roomNames, rankedRoomNames, languages, onlineMode, globalControl] = await Promise.all([
    remoteGetJSON(KEYS.prefixes, {}),
    remoteGetJSON(KEYS.roomNames, {}),
    remoteGetJSON(KEYS.rankedRoomNames, {}),
    remoteGetJSON(KEYS.languages, {}),
    remoteGetJSON(KEYS.onlineMode, {}),
    remoteGetJSON(KEYS.botControlGlobal, {}),
  ]);
  const globalPrefix = botControlSchema.normalizeGlobalControl(globalControl).defaultPrefix || '!';
  const storedPrefix = typeof prefixes?.[guildId] === 'string' ? botControlSchema.sanitizePrefix(prefixes[guildId]) : '';
  const hasCustomPrefix = botControlSchema.isValidPrefix(storedPrefix);
  return {
    prefix: hasCustomPrefix ? storedPrefix : globalPrefix,
    defaultPrefix: globalPrefix,
    hasCustomPrefix,
    room: roomNames[guildId] || { channelId: null, name: 'crossgames' },
    rankedRoom: rankedRoomNames[guildId] || { channelId: null, name: 'cross-ranked' },
    language: languages[guildId] === 'ar' ? 'ar' : 'en',
    onlineEnabled: onlineMode[guildId] !== false,
  };
}

async function getBotControlGuild(guildId) {
  const map = await remoteGetJSON(KEYS.botControlGuilds, {});
  return botControlSchema.normalizeGuildControl(map?.[String(guildId)]);
}

async function getBotControlGlobal() {
  return botControlSchema.normalizeGlobalControl(await remoteGetJSON(KEYS.botControlGlobal, {}));
}

async function setBotControlGuild(guildId, value) {
  const validated = botControlSchema.validateGuildControl(value);
  if (!validated.valid) throw new Error(validated.error);
  await patchJSONMapEntry(KEYS.botControlGuilds, String(guildId), validated.value);
  return validated.value;
}

async function setBotControlGlobal(value) {
  const validated = botControlSchema.validateGlobalControl(value);
  if (!validated.valid) throw new Error(validated.error);
  const saved = await remoteSetJSON(KEYS.botControlGlobal, validated.value);
  if (!saved) throw new Error('Could not save global bot settings to the primary Redis database.');
  return validated.value;
}

async function appendBotControlAudit(entry) {
  const record = {
    id: crypto.randomUUID(),
    at: Date.now(),
    actorId: String(entry?.actorId || ''),
    scope: entry?.scope === 'global' ? 'global' : 'guild',
    guildId: entry?.guildId ? String(entry.guildId) : null,
    changes: Array.isArray(entry?.changes) ? entry.changes.map((item) => String(item).slice(0, 80)).slice(0, 20) : [],
  };
  await remotePipeline([
    ['LPUSH', KEYS.botControlAudit, JSON.stringify(record)],
    ['LTRIM', KEYS.botControlAudit, '0', '99'],
    ['EXPIRE', KEYS.botControlAudit, '2592000'],
  ]);
  return record;
}

async function getBotControlAudit(limit = 20) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
  const [rows] = await remotePipeline([['LRANGE', KEYS.botControlAudit, '0', String(safeLimit - 1)]]);
  return (Array.isArray(rows) ? rows : []).map((row) => {
    if (typeof row !== 'string') return row;
    try { return JSON.parse(row); } catch { return null; }
  }).filter(Boolean);
}

async function appendBotControlSnapshot(control, actorId, label = 'Before control update') {
  const record = { id: crypto.randomUUID(), at: Date.now(), actorId: String(actorId || ''), label: String(label).slice(0, 100), control: botControlSchema.normalizeGlobalControl(control) };
  await remotePipeline([['LPUSH', KEYS.botControlSnapshots, JSON.stringify(record)], ['LTRIM', KEYS.botControlSnapshots, '0', '19'], ['EXPIRE', KEYS.botControlSnapshots, '7776000']]);
  return record;
}

async function getBotControlSnapshots(limit = 20) {
  const safeLimit = Math.max(1, Math.min(20, Number(limit) || 20));
  const [rows] = await remotePipeline([['LRANGE', KEYS.botControlSnapshots, '0', String(safeLimit - 1)]]);
  return (Array.isArray(rows) ? rows : []).map((row) => { if (typeof row !== 'string') return row; try { return JSON.parse(row); } catch { return null; } }).filter((row) => row && row.id && row.control);
}

async function getHeldRankedResults() {
  const held = await remoteGetJSON(KEYS.rankedHeldResults, {});
  return Object.values(held || {}).filter((item) => item && item.matchId).sort((a,b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)).slice(0, 100);
}

async function getRankedRestrictions() {
  return remoteGetJSON(KEYS.rankedFrozen, {});
}

async function getAntiAbuseCases(limit = 100) {
  const [cases, restrictions, held] = await Promise.all([remoteGetJSON(KEYS.fraudCases, {}), remoteGetJSON(KEYS.rankedFrozen, {}), getHeldRankedResults()]);
  return Object.values(cases || {}).filter((row) => row && row.userId).map((row) => ({ ...row, restriction: restrictions?.[String(row.userId)] || null, heldResults: held.filter((item) => item && (String(item.playerA?.id) === String(row.userId) || String(item.playerB?.id) === String(row.userId))) })).sort((a,b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)).slice(0, Math.max(1, Math.min(200, Number(limit) || 100)));
}

async function setRankedRestriction(userId, value) {
  const id = String(userId || '');
  if (!/^\d{17,20}$/.test(id)) throw new Error('Invalid player ID.');
  if (value == null) await remoteSetJSONMapEntry(KEYS.rankedFrozen, id, null, { delete: true });
  else await remoteSetJSONMapEntry(KEYS.rankedFrozen, id, value);
  return true;
}

async function updateAntiAbuseCase(userId, patch) {
  const id = String(userId || '');
  if (!/^\d{17,20}$/.test(id)) throw new Error('Invalid player ID.');
  await patchJSONMapEntry(KEYS.fraudCases, id, patch || {});
  return true;
}

async function enqueueRankedReviewAction(action, payload, actorId) {
  if (!['release', 'void'].includes(action)) throw new Error('Unsupported review action.');
  const id = crypto.randomUUID();
  const record = { id, action, payload: payload || {}, actorId: String(actorId || ''), createdAt: Date.now(), status: 'queued' };
  await remoteSetJSONMapEntry(KEYS.rankedReviewActions, id, record);
  return record;
}

const JSON_MAP_ENTRY_SCRIPT = `
local raw = redis.call('GET', KEYS[1]) or '{}'
local ok, map = pcall(cjson.decode, raw)
if not ok or type(map) ~= 'table' then return redis.error_reply('INVALID_JSON_MAP') end
local id = ARGV[1]
if ARGV[2] == 'delete' then map[id] = nil
else
  local valueOk, value = pcall(cjson.decode, ARGV[3])
  if not valueOk then return redis.error_reply('INVALID_JSON_VALUE') end
  map[id] = value
end
redis.call('SET', KEYS[1], cjson.encode(map))
return 1
`;

/** Atomically update one server's entry without overwriting concurrent edits. */
async function setGuildValue(mapKey, guildId, value) {
  await remotePipeline([['EVAL', JSON_MAP_ENTRY_SCRIPT, '1', mapKey, String(guildId), 'set', JSON.stringify(value)]]);
}

async function resetGuildValue(mapKey, guildId) {
  await remotePipeline([['EVAL', JSON_MAP_ENTRY_SCRIPT, '1', mapKey, String(guildId), 'delete', 'null']]);
}


const PATCH_JSON_MAP_ENTRY_SCRIPT = `
local raw = redis.call('GET', KEYS[1]) or '{}'
local ok, data = pcall(cjson.decode, raw)
if not ok or type(data) ~= 'table' then return redis.error_reply('INVALID_JSON_DOCUMENT') end
local parent = ARGV[1]
local target = data
if parent ~= '' then
  if type(data[parent]) ~= 'table' then data[parent] = {} end
  target = data[parent]
end
local id = ARGV[2]
local entry = target[id]
if type(entry) ~= 'table' then entry = {} end
local patchOk, patch = pcall(cjson.decode, ARGV[3])
local removeOk, removeFields = pcall(cjson.decode, ARGV[4])
if not patchOk or type(patch) ~= 'table' or not removeOk or type(removeFields) ~= 'table' then
  return redis.error_reply('INVALID_JSON_PATCH')
end
for key, value in pairs(patch) do entry[key] = value end
for _, key in ipairs(removeFields) do entry[key] = nil end
if next(entry) == nil then target[id] = nil else target[id] = entry end
redis.call('SET', KEYS[1], cjson.encode(data))
return 1
`;

async function patchJSONMapEntry(key, id, patch, options = {}) {
  await remotePipeline([['EVAL', PATCH_JSON_MAP_ENTRY_SCRIPT, '1', key,
    options.parentField || '', String(id), JSON.stringify(patch || {}), JSON.stringify(options.removeFields || [])]]);
}

const PREMIUM_GUILD_MUTATION_SCRIPT = `
local raw = redis.call('GET', KEYS[1]) or '{}'
local ok, data = pcall(cjson.decode, raw)
if not ok or type(data) ~= 'table' then return cjson.encode({ok=false, code='INVALID_STORE'}) end
if type(data.guilds) ~= 'table' then data.guilds = {} end
local id, action = ARGV[1], ARGV[2]
local entry = data.guilds[id]
if type(entry) ~= 'table' then return cjson.encode({ok=false, code='NO_PREMIUM'}) end
local untilValue = entry['until']
if untilValue ~= nil and untilValue ~= cjson.null and tonumber(untilValue) and tonumber(untilValue) <= tonumber(ARGV[3]) then
  return cjson.encode({ok=false, code='NO_PREMIUM'})
end
if type(entry.members) ~= 'table' then entry.members = {} end
if type(entry.gameLimits) ~= 'table' then entry.gameLimits = {} end
local payloadOk, payload = pcall(cjson.decode, ARGV[4])
if not payloadOk or type(payload) ~= 'table' then return cjson.encode({ok=false, code='INVALID_PAYLOAD'}) end
local result = {ok=true, removed=false}
if action == 'add_member' then
  local userId = tostring(payload.userId or '')
  if entry.members[userId] == nil then
    local count = 0
    for _ in pairs(entry.members) do count = count + 1 end
    if count >= tonumber(ARGV[5]) then return cjson.encode({ok=false, code='MEMBER_LIMIT'}) end
  end
  local previous = entry.members[userId]
  local at = type(previous) == 'table' and previous.at or tonumber(ARGV[6])
  entry.members[userId] = {tag=payload.tag, at=at}
elseif action == 'remove_member' then
  local userId = tostring(payload.userId or '')
  result.removed = entry.members[userId] ~= nil
  entry.members[userId] = nil
elseif action == 'set_limits' then
  for game, value in pairs(payload) do
    if game == 'mafia' or game == 'chairs' then entry.gameLimits[game] = tonumber(value) end
  end
else
  return cjson.encode({ok=false, code='INVALID_ACTION'})
end
data.guilds[id] = entry
redis.call('SET', KEYS[1], cjson.encode(data))
return cjson.encode(result)
`;

async function mutatePremiumGuild(guildId, action, payload = {}, options = {}) {
  const [raw] = await remotePipeline([['EVAL', PREMIUM_GUILD_MUTATION_SCRIPT, '1', 'crossover:premium',
    String(guildId), String(action), String(Date.now()), JSON.stringify(payload),
    String(options.maxMembers || 100), String(options.now || Date.now())]]);
  try { return typeof raw === 'string' ? JSON.parse(raw) : raw; }
  catch { throw new Error('Invalid Premium mutation response from Redis.'); }
}

// ── Stats (mirrors handlers/stats.js' day-bucketed counters) ────────────────
// Same default timezone the bot uses for "today" (handlers/stats.js,
// STATS_TIMEZONE). If the bot's host overrides that env var, "today" here
// can be up to a few hours off from the bot's own — cosmetic only.
const STATS_TIMEZONE = process.env.STATS_TIMEZONE || 'Africa/Cairo';

function dayKey(date) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: STATS_TIMEZONE }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function recentDayKeys(count) {
  const keys = [];
  const now = Date.now();
  for (let i = count - 1; i >= 0; i--) {
    keys.push(dayKey(new Date(now - i * 24 * 60 * 60 * 1000)));
  }
  return keys;
}

/**
 * Per-guild slice of the bot's global usage counters: games this server took
 * part in today and over the last 7 days. Note the bot only tracks "games
 * per day per game-kind" and "games per day per guild" separately — it never
 * crosses the two — so a per-guild "most played game" breakdown isn't
 * available here, only totals.
 */
async function getGuildStats(guildId) {
  const data = await remoteGetJSON(KEYS.stats, null);
  const days = data?.days && typeof data.days === 'object' ? data.days : {};

  const [todayKey] = recentDayKeys(1);
  const weekKeys = recentDayKeys(7);

  const today = days[todayKey]?.guilds?.[guildId] ?? 0;
  const last7Days = weekKeys.reduce((sum, key) => sum + (days[key]?.guilds?.[guildId] ?? 0), 0);

  return { today, last7Days };
}

// ── Leaderboard (mirrors handlers/scores.js' leaderboard()) ────────────────
/** Top players for one guild's board, by points earned while playing there. */
async function getGuildLeaderboard(guildId, limit = 10) {
  const data = await remoteGetJSON(KEYS.scores, null);
  const users = data?.users && typeof data.users === 'object' ? data.users : {};

  const rows = Object.entries(users)
    .map(([userId, record]) => ({
      userId,
      name: record?.name || 'Unknown',
      points: record?.guilds?.[guildId] ?? 0,
      w: record?.w ?? 0,
      l: record?.l ?? 0,
    }))
    .filter((row) => row.points > 0)
    .sort((a, b) => b.points - a.points || b.w - a.w);

  return { rows: rows.slice(0, limit), total: rows.length };
}

// ── Blocklist (mirrors handlers/blocklist.js) ───────────────────────────────
// This is PERSONAL, player-to-player data — not scoped to any server (a
// block applies across every server the two players are both in). It has no
// guildId dimension at all, so unlike everything above it can't be shown on
// a per-server settings page without leaking one player's private choice
// (and the other player's username) to an admin of some unrelated server.
// Callers must gate this behind an owner-only check — see pages/owner/.
/**
 * Flattens the whole store into one read-only list, newest first:
 * [{ blockerId, blockedId, blockedUsername, at }]. The blocker's username
 * isn't stored anywhere in this data (only the blocked user's, captured at
 * block time), so only their ID is available here.
 */
async function getAllBlocks(limit = 500) {
  const data = await remoteGetJSON(KEYS.blocklist, {});
  const rows = [];
  for (const [blockerId, blocked] of Object.entries(data || {})) {
    if (!blocked || typeof blocked !== 'object') continue;
    for (const [blockedId, entry] of Object.entries(blocked)) {
      rows.push({
        blockerId,
        blockedId,
        blockedUsername: entry?.username || null,
        at: entry?.at || 0,
      });
    }
  }
  rows.sort((a, b) => b.at - a.at);
  return { rows: rows.slice(0, limit), total: rows.length };
}

// ── Player profile (mirrors handlers/scores.js + levels.js) ────────────────
const PROFILE_GAME_KEYS = ['xo', 'connect4', 'ludo', 'memory', 'rps', 'fast', 'flag', 'trivia', 'word', 'math', 'mafia', 'chairs'];
const PROFILE_GAME_LABELS = {
  xo: 'Tic Tac Toe',
  connect4: 'Connect 4',
  ludo: 'Ludo',
  memory: 'Memory Match',
  rps: 'Rock Paper Scissors',
  fast: 'Fastest Click',
  flag: 'Guess the Flag',
  trivia: 'Trivia',
  word: 'Guess the Word',
  math: 'Math Race',
  mafia: 'Mafia',
  chairs: 'Musical Chairs',
};
const PROFILE_GAME_ICONS = {
  xo: '⭕❌',
  connect4: '🔴🟡',
  ludo: '🎲',
  memory: '🃏',
  rps: '🪨📄✂️',
  fast: '⚡',
  flag: '🌍',
  trivia: '🧠',
  word: '🔤',
  math: '🧮',
  mafia: '🕵️',
  chairs: '🪑',
};
const PROFILE_MAX_LEVEL = 100;
const PROFILE_POINTS_PER_LEVEL = 100;

function profileLevel(record) {
  const lifetime = Math.max(0, Number(record?.points ?? 0) + Number(record?.spent ?? 0));
  return Math.min(PROFILE_MAX_LEVEL, Math.floor(lifetime / PROFILE_POINTS_PER_LEVEL) + 1);
}

function normalizeProfileRecord(record) {
  const games = record?.games && typeof record.games === 'object' ? record.games : {};
  const achievements = Array.isArray(record?.achievements) ? record.achievements : [];
  return {
    points: Number(record?.points ?? 0),
    spent: Number(record?.spent ?? 0),
    w: Number(record?.w ?? 0),
    l: Number(record?.l ?? 0),
    d: Number(record?.d ?? 0),
    streak: Number(record?.streak ?? 0),
    best: Number(record?.best ?? 0),
    achievements,
    games,
    name: record?.name || 'Unknown',
    level: profileLevel(record),
    engines: PROFILE_GAME_KEYS.map((key) => {
      const g = games[key] || {};
      const played = Number(g.w ?? 0) + Number(g.l ?? 0) + Number(g.d ?? 0);
      return {
        key,
        label: PROFILE_GAME_LABELS[key],
        icon: PROFILE_GAME_ICONS[key],
        played,
        wins: Number(g.w ?? 0),
        losses: Number(g.l ?? 0),
        draws: Number(g.d ?? 0),
        completed: played > 0,
      };
    }),
  };
}

async function getUserProfile(userId) {
  const data = await remoteGetJSON(KEYS.scores, null);
  const record = data?.users?.[userId];
  return record ? normalizeProfileRecord(record) : null;
}

// ── Players directory (public list of everyone who has ever played) ────────
// Unlike a single profile lookup, this touches every record in KEYS.scores,
// which can be a large blob. It's read far more often than it changes (every
// /players page load, every search keystroke, every "load more" click), so
// the parsed-and-sorted result is cached in-process for a few seconds —
// the same trade-off fetchBotGuilds() makes in lib/discord.js. Worst case a
// brand-new player is a few seconds late showing up here; the bot's own
// stores are still the source of truth.
const PLAYERS_LIST_TTL = 15_000;
let playersListCache = { value: null, expiresAt: 0 };

function buildPlayerRow(userId, record) {
  const wins = Number(record?.w ?? 0);
  const losses = Number(record?.l ?? 0);
  const draws = Number(record?.d ?? 0);
  const totalGames = wins + losses + draws;
  return {
    userId,
    name: record?.name || 'Unknown',
    level: profileLevel(record),
    points: Number(record?.points ?? 0),
    wins,
    losses,
    draws,
    totalGames,
    winRate: totalGames ? Math.round((wins / totalGames) * 100) : 0,
    streak: Number(record?.streak ?? 0),
    best: Number(record?.best ?? 0),
    achievementCount: Array.isArray(record?.achievements) ? record.achievements.length : 0,
  };
}

async function buildPlayersList() {
  const data = await remoteGetJSON(KEYS.scores, null);
  const users = data?.users && typeof data.users === 'object' ? data.users : {};
  const rows = Object.entries(users).map(([userId, record]) => buildPlayerRow(userId, record));
  // Same ranking as the leaderboard: points first, then wins, as a tiebreak.
  rows.sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name));
  return rows;
}

async function getCachedPlayersList() {
  const now = Date.now();
  if (playersListCache.value && playersListCache.expiresAt > now) return playersListCache.value;
  const rows = await buildPlayersList();
  playersListCache = { value: rows, expiresAt: now + PLAYERS_LIST_TTL };
  return rows;
}

/**
 * A paginated, optionally name-filtered slice of every player who has ever
 * recorded a score — what the /players page and its "load more"/search
 * calls read from. Pagination happens in memory (see getCachedPlayersList)
 * since Upstash returns the whole scores blob in one GET regardless of how
 * much of it the caller actually wants; the cache is what keeps repeated
 * calls (first paint, then every subsequent page/search) cheap.
 */
async function getPlayersDirectory({ limit = 30, offset = 0, q = '' } = {}) {
  const all = await getCachedPlayersList();
  const query = String(q || '').trim().toLowerCase();
  const filtered = query ? all.filter((row) => row.name.toLowerCase().includes(query)) : all;
  return {
    rows: filtered.slice(offset, offset + limit),
    total: filtered.length,
    grandTotal: all.length,
  };
}

// ── Players directory visibility (owner-configurable, applies to everyone) ─
// Level and the display name are intentionally NOT in here — the dashboard
// always shows both, on every player card, no matter what. Everything below
// is optional and defaults to shown except the raw Discord ID, which is the
// one genuinely identifying field.
const PLAYERS_VISIBILITY_DEFAULTS = {
  userId: false,
  points: true,
  record: true, // wins / losses / draws
  winRate: true,
  totalGames: true,
  streak: true,
  achievements: true,
  ranked: true,
  season: true,
  clubs: true,
  reputation: true,
};

function normalizePlayersVisibility(stored) {
  const visibility = { ...PLAYERS_VISIBILITY_DEFAULTS };
  for (const key of Object.keys(PLAYERS_VISIBILITY_DEFAULTS)) {
    if (typeof stored?.[key] === 'boolean') visibility[key] = stored[key];
  }
  return visibility;
}

async function getPlayersVisibility() {
  const stored = await remoteGetJSON(KEYS.playersVisibility, {});
  return normalizePlayersVisibility(stored);
}

const MERGE_JSON_FIELDS_SCRIPT = `
local raw = redis.call('GET', KEYS[1]) or '{}'
local ok, current = pcall(cjson.decode, raw)
if not ok or type(current) ~= 'table' then return redis.error_reply('INVALID_JSON_DOCUMENT') end
local patchOk, patch = pcall(cjson.decode, ARGV[1])
if not patchOk or type(patch) ~= 'table' then return redis.error_reply('INVALID_JSON_PATCH') end
for key, value in pairs(patch) do current[key] = value end
redis.call('SET', KEYS[1], cjson.encode(current))
return cjson.encode(current)
`;

async function setPlayersVisibility(partial) {
  const patch = {};
  for (const key of Object.keys(PLAYERS_VISIBILITY_DEFAULTS)) {
    if (partial && typeof partial[key] === 'boolean') patch[key] = partial[key];
  }
  const [raw] = await remotePipeline([['EVAL', MERGE_JSON_FIELDS_SCRIPT, '1', KEYS.playersVisibility, JSON.stringify(patch)]]);
  let stored = {};
  try { stored = typeof raw === 'string' ? JSON.parse(raw) : raw || {}; } catch {}
  return normalizePlayersVisibility(stored);
}

// Public directory rows never include hidden raw fields. A stable one-way key
// keeps React list rendering stable without exposing a Discord snowflake.
function publicPlayerId(userId) {
  const secret = process.env.PLAYER_DIRECTORY_ID_SECRET || process.env.SESSION_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'crossover-test-only-directory-secret');
  if (!secret) throw new Error('Set PLAYER_DIRECTORY_ID_SECRET or SESSION_SECRET before serving public player profiles.');
  return crypto.createHmac('sha256', secret).update(String(userId)).digest('hex').slice(0, 24);
}

function sanitizePlayersDirectoryRows(rows, visibility) {
  return (rows || []).map((row) => {
    const safe = { publicId: publicPlayerId(row.userId), name: row.name, level: row.level };
    if (visibility?.userId) safe.userId = row.userId;
    if (visibility?.points) safe.points = row.points;
    if (visibility?.record) {
      safe.wins = row.wins;
      safe.losses = row.losses;
      safe.draws = row.draws;
    }
    if (visibility?.winRate) safe.winRate = row.winRate;
    if (visibility?.totalGames) safe.totalGames = row.totalGames;
    if (visibility?.streak) safe.best = row.best;
    if (visibility?.achievements) safe.achievementCount = row.achievementCount;
    return safe;
  });
}


/** Resolve an opaque public directory ID and return only fields enabled by the
 * owner-controlled directory privacy settings. The raw Discord ID is never
 * needed by the browser unless the ID visibility switch is enabled. */
async function getPublicPlayerProfile(publicId) {
  const wanted = String(publicId || '').toLowerCase();
  if (!/^[a-f0-9]{24}$/.test(wanted)) return null;
  const [rows, visibility] = await Promise.all([getCachedPlayersList(), getPlayersVisibility()]);
  const row = rows.find((entry) => publicPlayerId(entry.userId) === wanted);
  if (!row) return null;
  const profile = await getUserProfile(row.userId);
  if (!profile) return null;

  const safe = { publicId: wanted, name: profile.name, level: profile.level };
  if (visibility.userId) safe.userId = row.userId;
  if (visibility.points) safe.points = profile.points;
  if (visibility.record) safe.record = { wins: profile.w, losses: profile.l, draws: profile.d };
  if (visibility.winRate) {
    const total = profile.w + profile.l + profile.d;
    safe.winRate = total ? Math.round(profile.w / total * 100) : 0;
  }
  if (visibility.totalGames) safe.totalGames = profile.w + profile.l + profile.d;
  if (visibility.streak) safe.bestStreak = profile.best;
  if (visibility.achievements) safe.achievementCount = profile.achievements.length;

  const [rankings, seasons, clubs, reputationData, showcases] = await Promise.all([
    visibility.ranked ? remoteGetJSON('crossover:ranked:ratings', {}) : Promise.resolve({}),
    visibility.season ? remoteGetJSON('crossover:platform:seasons', { currentId: null, items: {} }) : Promise.resolve({ currentId: null, items: {} }),
    visibility.clubs ? remoteGetJSON('crossover:platform:clubs', {}) : Promise.resolve({}),
    visibility.reputation ? remoteGetJSON('crossover:reputation', {}) : Promise.resolve({}),
    remoteGetJSON('crossover:social:showcases', {}),
  ]);
  if (visibility.ranked) {
    const userRatings = rankings[row.userId] || {};
    safe.ranked = ['xo', 'connect4'].map((game) => {
      const record = userRatings[game];
      return record && Number(record.games || 0) > 0 ? {
        game, rating: Number(record.rating || 1000), peak: Number(record.peak || record.rating || 1000),
        wins: Number(record.wins || 0), losses: Number(record.losses || 0), games: Number(record.games || 0),
      } : null;
    }).filter(Boolean);
  }
  if (visibility.season) {
    const season = seasons.currentId ? seasons.items?.[seasons.currentId] : null;
    if (season) {
      const progress = await remoteGetJSON(`crossover:platform:progress:${season.id}:${row.userId}`, { xp: 0, matches: 0, wins: 0 });
      safe.season = { name: season.name, xp: Number(progress.xp || 0), level: Math.max(1, Math.min(50, Math.floor(Number(progress.xp || 0) / 100) + 1)) };
    }
  }
  if (visibility.reputation) {
    const record = reputationData?.[row.userId] || { matches: 0, completed: 0, forfeits: 0, score: 100 };
    safe.reputation = { score: Number(record.score ?? 100), matches: Number(record.matches || 0), completed: Number(record.completed || 0), forfeits: Number(record.forfeits || 0) };
  }
  if (visibility.clubs) {
    safe.clubs = Object.values(clubs || {}).filter((club) => Array.isArray(club.members) && club.members.some((member) => String(member.id) === String(row.userId)))
      .map((club) => ({ id: String(club.id), name: String(club.name || 'Club'), tag: String(club.tag || '') })).slice(0, 10);
  }
  const showcase = showcases?.[row.userId];
  if (showcase && showcase.visibility === 'public') {
    safe.showcase = {
      headline: String(showcase.headline || '').slice(0, 80),
      bio: String(showcase.bio || '').slice(0, 220),
      favoriteGame: String(showcase.favoriteGame || 'xo'),
      featured: Array.isArray(showcase.featured) ? showcase.featured.map((item) => String(item).slice(0, 24)).slice(0, 4) : [],
    };
  }
  return safe;
}

// ── Store (mirrors handlers/scores.js's inventory helpers + handlers/shop.js's
// purchase rules exactly). Skins and titles both live as plain entries in the
// SAME user record already read above — `record.items` (array of owned item
// ids) and `record.equipped` (a small map, one entry per slot: `xo` for the
// Tic Tac Toe skin, `title` for the title) — not a separate key. See
// lib/storeCatalog.js for where SKINS/TITLES/prices come from.
//
// The Lua mutation below performs the balance check, inventory change and
// write in one atomic operation on Upstash, including concurrent purchases.
const { ITEMS, getItem, LOOT_BOX_COST, PITY_THRESHOLD, RARITIES } = require('./storeCatalog');

function inventoryFromRecord(record) {
  return {
    points: Number(record?.points ?? 0),
    items: Array.isArray(record?.items) ? record.items : [],
    equipped: record?.equipped && typeof record.equipped === 'object' ? record.equipped : {},
    freeBoxes: Number(record?.freeBoxes ?? 0), // free Loot Boxes (7-day daily streak reward)
    lootMisses: Number(record?.lootMisses ?? 0), // duplicates in a row — drives the Loot Box pity
  };
}

async function getUserInventory(userId) {
  const data = await remoteGetJSON(KEYS.scores, { users: {} });
  return inventoryFromRecord(data.users?.[userId]);
}

// All dashboard score/inventory mutations run inside one Redis Lua script.
// This keeps validation, balance checks, item ownership and the final write
// in the same atomic operation instead of a racy GET -> modify -> SET cycle.
const SCORE_MUTATION_SCRIPT = `
local payload = cjson.decode(ARGV[1])
local raw = redis.call('GET', KEYS[1]) or '{"users":{}}'
local ok, data = pcall(cjson.decode, raw)
if not ok or type(data) ~= 'table' then return cjson.encode({ok=false, code='INVALID_STORE'}) end
if type(data.users) ~= 'table' then data.users = {} end
local users = data.users
local uid = tostring(payload.userId or '')
local rec = users[uid] or {}
local pointsBefore = tonumber(rec.points or 0) or 0
local function num(value) return tonumber(value) or 0 end
local function arr(value) if type(value) == 'table' then return value end return {} end
local function has(list, id)
  for _, value in ipairs(list) do if value == id then return true end end
  return false
end
local function fail(code) return cjson.encode({ok=false, code=code}) end
local items = arr(rec.items)
local equipped = type(rec.equipped) == 'table' and rec.equipped or {}
local op = payload.action
local result = {}

if op == 'buy' then
  if has(items, payload.itemId) then return fail('ALREADY_OWNED') end
  if num(rec.points) < num(payload.price) then return fail('INSUFFICIENT_POINTS') end
  rec.points = num(rec.points) - num(payload.price)
  rec.spent = num(rec.spent) + num(payload.price)
  table.insert(items, payload.itemId)
  equipped[payload.slot] = payload.itemId
  rec.items, rec.equipped = items, equipped
elseif op == 'lootbox' then
  local catalog = payload.catalog or {}
  local owned = {}
  for _, id in ipairs(items) do owned[id] = true end
  local allOwned = true
  for _, item in ipairs(catalog) do if not owned[item.id] then allOwned = false break end end
  if allOwned then return fail('ALL_OWNED') end

  local guaranteed = num(rec.lootMisses) >= num(payload.pityThreshold)
  local pools = { common = {}, rare = {}, legendary = {} }
  for _, item in ipairs(catalog) do
    if (not guaranteed or not owned[item.id]) and pools[item.rarity] then
      table.insert(pools[item.rarity], item)
    end
  end
  local rarities, weightTotal = {}, 0
  for rarity, weight in pairs(payload.rarityWeights or {}) do
    if pools[rarity] and #pools[rarity] > 0 then
      table.insert(rarities, { name = rarity, weight = num(weight) })
      weightTotal = weightTotal + num(weight)
    end
  end
  if #rarities == 0 or weightTotal <= 0 then return fail('ALL_OWNED') end
  math.randomseed(num(payload.seed))
  local pick = math.random() * weightTotal
  local chosen = rarities[#rarities].name
  for _, rarity in ipairs(rarities) do
    pick = pick - rarity.weight
    if pick <= 0 then chosen = rarity.name break end
  end
  local bucket = pools[chosen]
  local item = bucket[math.random(1, #bucket)]
  local itemId = item.id
  local duplicate = owned[itemId] == true
  local freeBoxes = num(rec.freeBoxes)
  local free = freeBoxes > 0
  if not free and num(rec.points) < num(payload.cost) then return fail('INSUFFICIENT_POINTS') end
  if free then rec.freeBoxes = freeBoxes - 1
  else
    rec.points = num(rec.points) - num(payload.cost)
    rec.spent = num(rec.spent) + num(payload.cost)
  end
  rec.lootMisses = duplicate and (num(rec.lootMisses) + 1) or 0
  if not duplicate then
    table.insert(items, itemId)
    equipped[item.game] = itemId
  end
  rec.items, rec.equipped = items, equipped
  result.itemId, result.duplicate, result.free = itemId, duplicate, free
elseif op == 'equip' then
  if payload.itemId == cjson.null then
    equipped[payload.slot] = nil
  else
    if not has(items, payload.itemId) then return fail('NOT_OWNED') end
    equipped[payload.slot] = payload.itemId
  end
  rec.equipped = equipped
elseif op == 'gift' then
  local friendRaw = redis.call('GET', KEYS[2]) or '{}'
  local friendOk, friendData = pcall(cjson.decode, friendRaw)
  if not friendOk or type(friendData) ~= 'table' then friendData = {} end
  local mine = friendData[uid] or {}
  local theirs = friendData[tostring(payload.friendId)] or {}
  if type(mine) ~= 'table' or type(theirs) ~= 'table' or not mine[tostring(payload.friendId)] or not theirs[uid] then
    return fail('NOT_FRIENDS')
  end
  local friend = users[tostring(payload.friendId)] or {}
  local friendItems = arr(friend.items)
  if has(friendItems, payload.itemId) then return fail('ALREADY_OWNED') end
  if num(rec.points) < num(payload.price) then return fail('INSUFFICIENT_POINTS') end
  rec.points = num(rec.points) - num(payload.price)
  rec.spent = num(rec.spent) + num(payload.price)
  table.insert(friendItems, payload.itemId)
  friend.items = friendItems
  users[tostring(payload.friendId)] = friend
  result.buyerPoints = rec.points
elseif op == 'setPoints' then
  rec.points = num(payload.points)
elseif op == 'grant' then
  if has(items, payload.itemId) then return fail('ALREADY_OWNED') end
  table.insert(items, payload.itemId)
  rec.items = items
elseif op == 'revoke' then
  if not has(items, payload.itemId) then return fail('NOT_OWNED') end
  local remaining = {}
  for _, id in ipairs(items) do if id ~= payload.itemId then table.insert(remaining, id) end end
  items = remaining
  if equipped[payload.slot] == payload.itemId then equipped[payload.slot] = nil end
  rec.items, rec.equipped = items, equipped
else
  return fail('UNKNOWN_ACTION')
end

users[uid] = rec
data.users = users
redis.call('SET', KEYS[1], cjson.encode(data))

-- Append economic actions to bounded per-user ledgers in the SAME atomic
-- Redis script as the balance/inventory mutation. Equip actions are cosmetic
-- state changes and are intentionally excluded from the financial history.
local txType=nil; local txAmount=0; local txItem=payload.itemId or ''
if op=='buy' then txType='purchase'; txAmount=-num(payload.price)
elseif op=='lootbox' then txType='loot_box'; txAmount=(result.free and 0 or -num(payload.cost)); txItem=result.itemId or ''
elseif op=='gift' then txType='gift_sent'; txAmount=-num(payload.price)
elseif op=='setPoints' then txType='admin_balance_adjustment'; txAmount=num(rec.points)-pointsBefore
elseif op=='grant' then txType='admin_item_grant'
elseif op=='revoke' then txType='admin_item_revoke' end
if txType and payload.transactionId then
  local tx={id=tostring(payload.transactionId),type=txType,at=num(payload.transactionAt),amount=txAmount,itemId=tostring(txItem or '')}
  redis.call('LPUSH',KEYS[3],cjson.encode(tx)); redis.call('LTRIM',KEYS[3],0,99)
  if op=='gift' and tostring(payload.friendId or '')~='' then
    local received={id=tostring(payload.transactionId)..':received',type='gift_received',at=num(payload.transactionAt),amount=0,itemId=tostring(txItem or '')}
    redis.call('LPUSH',KEYS[4],cjson.encode(received)); redis.call('LTRIM',KEYS[4],0,99)
  end
end
result.ok = true
result.record = rec
return cjson.encode(result)
`;

function scoreMutationError(code) {
  const messages = {
    INVALID_STORE: 'The saved player database is invalid. No changes were made.',
    UNKNOWN_ACTION: 'Unknown inventory action.',
    UNKNOWN_ITEM: 'That item does not exist.',
    ALREADY_OWNED: 'Already owned.',
    NOT_OWNED: "You don't own that.",
    WRONG_SLOT: 'That item cannot go there.',
    INSUFFICIENT_POINTS: 'Not enough points.',
    ALL_OWNED: 'You already own everything.',
    NOT_FRIENDS: 'You can only gift mutual friends — add them with !friend in Discord first.',
  };
  const err = new Error(messages[code] || 'Could not update the player inventory.');
  err.code = code || 'STORE_ERROR';
  throw err;
}

async function runScoreMutation(payload) {
  const userId = String(payload.userId || 'unknown');
  const recipientId = payload.action === 'gift' && payload.friendId ? String(payload.friendId) : userId;
  const trackedPayload = {
    ...payload,
    transactionId: payload.transactionId || crypto.randomUUID(),
    transactionAt: Number(payload.transactionAt || Date.now()),
  };
  // KEYS[2] is the friend list used by the gift validation branch. Ledger
  // keys are passed explicitly (rather than hidden in ARGV) for Redis script
  // key declaration and cluster safety.
  const keys = [KEYS.scores, KEYS.friendlist, `${KEYS.transactions}:user:${userId}`, `${KEYS.transactions}:user:${recipientId}`];
  const command = ['EVAL', SCORE_MUTATION_SCRIPT, String(keys.length), ...keys, JSON.stringify(trackedPayload)];
  const [raw] = await remotePipeline([command]);
  let result;
  try { result = typeof raw === 'string' ? JSON.parse(raw) : raw; }
  catch { throw new Error('Redis returned an invalid result for the inventory update.'); }
  if (!result?.ok) scoreMutationError(result?.code);
  return result;
}

/** Buys `itemId` for `userId` and equips it immediately. */
async function purchaseItem(userId, itemId) {
  const item = getItem(itemId);
  if (!item || item.lootOnly) { const err = new Error('Unknown item.'); err.code = 'UNKNOWN_ITEM'; throw err; }
  const result = await runScoreMutation({
    userId, action: 'buy', itemId, price: item.price, slot: item.game,
  });
  return inventoryFromRecord(result.record);
}

/** Opens a Loot Box atomically, including the pity roll and balance update. */
async function openLootBox(userId) {
  const catalog = Object.entries(ITEMS).map(([id, item]) => ({ id, game: item.game, rarity: item.rarity }));
  const rarityWeights = Object.fromEntries(Object.entries(RARITIES).map(([key, value]) => [key, value.weight]));
  const result = await runScoreMutation({
    userId,
    action: 'lootbox',
    catalog,
    rarityWeights,
    pityThreshold: PITY_THRESHOLD,
    cost: LOOT_BOX_COST,
    seed: Math.floor(Math.random() * 2147483646) + 1,
  });
  return {
    inventory: inventoryFromRecord(result.record),
    itemId: result.itemId,
    duplicate: Boolean(result.duplicate),
    free: Boolean(result.free),
  };
}

/** Equips an item the user already owns (or clears a slot with null). */
async function equipItem(userId, slot, itemId) {
  if (itemId !== null) {
    const item = getItem(itemId);
    if (!item) { const err = new Error('Unknown item.'); err.code = 'UNKNOWN_ITEM'; throw err; }
    if (item.game !== slot) { const err = new Error('Wrong slot for this item.'); err.code = 'WRONG_SLOT'; throw err; }
  }
  const result = await runScoreMutation({ userId, action: 'equip', slot, itemId });
  return inventoryFromRecord(result.record);
}

/** Mutual friends only — mirrors handlers/friendlist.js's areFriends()/listFriends(). */
async function getFriendIds(userId) {
  const all = await remoteGetJSON(KEYS.friendlist, {});
  const list = all[userId];
  return list && typeof list === 'object' ? Object.keys(list) : [];
}

/** Same data as getFriendIds, but with the stored username for display — mirrors listFriends() in handlers/friendlist.js. */
async function getFriends(userId) {
  const all = await remoteGetJSON(KEYS.friendlist, {});
  const list = all[userId];
  if (!list || typeof list !== 'object') return [];
  return Object.entries(list)
    .map(([id, entry]) => ({ id, username: entry?.username ?? null, at: entry?.at ?? 0 }))
    .sort((a, b) => b.at - a.at);
}

/** Block-list check shared by addFriend — stops a friend request between two users who have blocked each other, same gate the bot's own social commands respect. */
async function areBlocked(userIdA, userIdB) {
  const data = await remoteGetJSON(KEYS.blocklist, {});
  const blockedByA = data[userIdA] && typeof data[userIdA] === 'object' ? data[userIdA] : {};
  const blockedByB = data[userIdB] && typeof data[userIdB] === 'object' ? data[userIdB] : {};
  return Boolean(blockedByA[userIdB] || blockedByB[userIdA]);
}

/**
 * Adds a mutual friendship, written to BOTH sides of KEYS.friendlist at once
 * — the exact shape !friend leaves behind in the bot's own
 * handlers/friendlist.js, so the bot (and getFriendIds/getFriends above)
 * read this exactly as if it had been added from Discord. The target must
 * already be a known player (has a score record) since that record is
 * where the display name saved next to them comes from.
 */
const FRIENDLIST_MUTATION_SCRIPT = `
local raw = redis.call('GET', KEYS[1]) or '{}'
local ok, data = pcall(cjson.decode, raw)
if not ok or type(data) ~= 'table' then return cjson.encode({ok=false, code='INVALID_STORE'}) end
local userId, friendId = ARGV[1], ARGV[2]
local mine = data[userId] or {}
local theirs = data[friendId] or {}
if type(mine) ~= 'table' then mine = {} end
if type(theirs) ~= 'table' then theirs = {} end
if ARGV[3] == 'add' then
  if mine[friendId] then return cjson.encode({ok=false, code='ALREADY_FRIENDS'}) end
  local mineEntry = cjson.decode(ARGV[4])
  local theirEntry = cjson.decode(ARGV[5])
  mine[friendId], theirs[userId] = mineEntry, theirEntry
else
  mine[friendId], theirs[userId] = nil, nil
end
if next(mine) then data[userId] = mine else data[userId] = nil end
if next(theirs) then data[friendId] = theirs else data[friendId] = nil end
redis.call('SET', KEYS[1], cjson.encode(data))
return cjson.encode({ok=true})
`;

async function addFriend(userId, friendId) {
  if (userId === friendId) { const err = new Error("You can't friend yourself."); err.code = 'SELF_FRIEND'; throw err; }
  const [scoresData, blocked] = await Promise.all([
    remoteGetJSON(KEYS.scores, { users: {} }),
    areBlocked(userId, friendId),
  ]);
  if (blocked) { const err = new Error('A block is in place between you two.'); err.code = 'BLOCKED'; throw err; }
  const users = scoresData.users && typeof scoresData.users === 'object' ? scoresData.users : {};
  const friendRecord = users[friendId];
  if (!friendRecord) { const err = new Error("That player hasn't played Crossover yet."); err.code = 'NOT_FOUND'; throw err; }
  const userRecord = users[userId] || {};
  const at = Date.now();
  const [raw] = await remotePipeline([['EVAL', FRIENDLIST_MUTATION_SCRIPT, '1', KEYS.friendlist,
    userId, friendId, 'add', JSON.stringify({ username: friendRecord.name || 'Unknown', at }),
    JSON.stringify({ username: userRecord.name || 'Unknown', at })]]);
  let result;
  try { result = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch {}
  if (!result?.ok) { const err = new Error('You are already friends.'); err.code = result?.code || 'STORE_ERROR'; throw err; }
  return getFriends(userId);
}

async function removeFriend(userId, friendId) {
  await remotePipeline([['EVAL', FRIENDLIST_MUTATION_SCRIPT, '1', KEYS.friendlist,
    userId, friendId, 'remove', '{}', '{}']]);
  return getFriends(userId);
}

/** Buys `itemId` with `giverId`'s points but grants it to `friendId` — handlers/shop.js's "🎁 Send Gift". Requires a mutual friendship, same as the bot. */
async function purchaseItemForGift(giverId, friendId, itemId) {
  const item = getItem(itemId);
  if (!item || item.lootOnly) { const err = new Error('Unknown item.'); err.code = 'UNKNOWN_ITEM'; throw err; }
  if (giverId === friendId) { const err = new Error("You can't gift yourself."); err.code = 'SELF_GIFT'; throw err; }

  const result = await runScoreMutation({
    userId: giverId,
    friendId,
    action: 'gift',
    itemId,
    price: item.price,
  });
  return { buyerPoints: result.buyerPoints };
}

// ── Owner-only inventory editing (mirrors hand-editing a player's !inv) ────
// These skip the normal price/ownership rules on purpose — they're the
// dashboard's stand-in for an owner directly patching a user's record in
// Redis, which is what "editing !inv by hand" meant before this existed.
// Gate every call site behind isOwner(), same as getAllBlocks() above.

/** Sets a player's point balance directly, no purchase involved. */
async function adminSetPoints(userId, points) {
  const n = Math.floor(Number(points));
  if (!Number.isFinite(n) || n < 0) { const err = new Error('Points must be a whole number, 0 or more.'); err.code = 'INVALID_POINTS'; throw err; }
  const result = await runScoreMutation({ userId, action: 'setPoints', points: n });
  return inventoryFromRecord(result.record);
}

async function adminGrantItem(userId, itemId) {
  if (!getItem(itemId)) { const err = new Error('Unknown item.'); err.code = 'UNKNOWN_ITEM'; throw err; }
  const result = await runScoreMutation({ userId, action: 'grant', itemId });
  return inventoryFromRecord(result.record);
}

async function adminRevokeItem(userId, itemId) {
  const item = getItem(itemId);
  if (!item) { const err = new Error('Unknown item.'); err.code = 'UNKNOWN_ITEM'; throw err; }
  const result = await runScoreMutation({ userId, action: 'revoke', itemId, slot: item.game });
  return inventoryFromRecord(result.record);
}


function buildUserTransactionRows(rawEntries, historyEntries, limit = 50) {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 50)));
  const ledger = (Array.isArray(rawEntries) ? rawEntries : []).map((entry) => {
    let tx = entry;
    if (typeof entry === 'string') { try { tx = JSON.parse(entry); } catch { return null; } }
    if (!tx || typeof tx !== 'object') return null;
    const item = tx.itemId ? getItem(String(tx.itemId)) : null;
    return {
      id: String(tx.id || ''), type: String(tx.type || 'activity'), at: Number(tx.at || 0),
      amount: Number(tx.amount || 0), itemId: tx.itemId ? String(tx.itemId) : null,
      itemName: item?.en || item?.ar || null, game: null, result: null, opponent: null,
    };
  }).filter((entry) => entry && entry.id);
  const matchEvents = (Array.isArray(historyEntries) ? historyEntries : []).map((entry, index) => ({
    id: `match:${Number(entry.t || 0)}:${String(entry.g || 'game')}:${index}`,
    type: 'match_reward', at: Number(entry.t || 0), amount: Number(entry.d || 0),
    itemId: null, itemName: null, game: String(entry.g || 'game'),
    result: String(entry.r || ''), opponent: entry.o ? String(entry.o).slice(0, 80) : null,
  }));
  return [...ledger, ...matchEvents].sort((a, b) => b.at - a.at).slice(0, safeLimit);
}

async function getUserTransactions(userId, limit = 50) {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 50)));
  const userKey = `${KEYS.transactions}:user:${String(userId)}`;
  // Match point changes are already kept in the bot's bounded score history;
  // merge those events with the explicit atomic store/season ledger so the
  // account page reflects both game earnings and web economy operations.
  const [[raw], scores] = await Promise.all([
    remotePipeline([['LRANGE', userKey, '0', String(safeLimit - 1)]]),
    remoteGetJSON(KEYS.scores, { users: {} }),
  ]);
  const history = Array.isArray(scores?.users?.[String(userId)]?.history) ? scores.users[String(userId)].history : [];
  return buildUserTransactionRows(Array.isArray(raw) ? raw : [], history, safeLimit);
}

module.exports = {
  isReadOnlyPipeline,
  configured,
  KEYS,
  getGuildSettings,
  getBotControlGuild,
  getBotControlGlobal,
  setBotControlGuild,
  setBotControlGlobal,
  appendBotControlAudit,
  getBotControlAudit,
  appendBotControlSnapshot,
  getBotControlSnapshots,
  getAntiAbuseCases,
  getHeldRankedResults,
  getRankedRestrictions,
  setRankedRestriction,
  updateAntiAbuseCase,
  enqueueRankedReviewAction,
  setGuildValue,
  resetGuildValue,
  patchJSONMapEntry,
  mutatePremiumGuild,
  getGuildStats,
  getGuildLeaderboard,
  getAllBlocks,
  getUserProfile,
  getPublicPlayerProfile,
  publicPlayerId,
  getPlayersDirectory,
  sanitizePlayersDirectoryRows,
  getPlayersVisibility,
  setPlayersVisibility,
  PLAYERS_VISIBILITY_DEFAULTS,
  getUserInventory,
  getUserTransactions,
  buildUserTransactionRows,
  purchaseItem,
  openLootBox,
  equipItem,
  purchaseItemForGift,
  getFriendIds,
  getFriends,
  addFriend,
  removeFriend,
  adminSetPoints,
  adminGrantItem,
  adminRevokeItem,
  PROFILE_GAME_KEYS,
  PROFILE_GAME_LABELS,
  PROFILE_GAME_ICONS,
  remoteGetJSON,
  remoteSetJSON,
  getRedisDiagnostics,
  remotePipeline,
  areBlocked,
};
