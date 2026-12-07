'use strict';

const registry = require('./commandRegistry');

const GAME_ENTRIES = registry.list({ category: 'games', visibility: 'public' });
const GAME_IDS = Object.freeze(GAME_ENTRIES.map((entry) => entry.id));
const GAME_ID_SET = new Set(GAME_IDS);
const COMMAND_CONTROL_EXEMPT_IDS = new Set([
  'help', 'ping', 'support', 'invite', 'report', 'block', 'unblock', 'blocked',
  'settings', 'setlang', 'setprefix', 'play', 'stop', 'mention', 'add',
]);
const MANAGEABLE_COMMAND_ENTRIES = Object.freeze(registry.list({ visibility: 'public' })
  .filter((entry) => !entry.subcommand && ['player', 'premium', 'server_admin'].includes(entry.access) && entry.category !== 'games' && entry.id !== 'ranked' && !COMMAND_CONTROL_EXEMPT_IDS.has(entry.id))
  .map((entry) => Object.freeze({ id: entry.id, command: entry.command, category: entry.category, title: entry.title, description: entry.description })));
const COMMAND_CONTROL_IDS = Object.freeze(MANAGEABLE_COMMAND_ENTRIES.map((entry) => entry.id));
const COMMAND_CONTROL_SET = new Set(COMMAND_CONTROL_IDS);
const SNOWFLAKE_RE = /^\d{17,20}$/;
const ACTIVITY_TYPES = new Set(['Playing', 'Watching', 'Listening', 'Competing']);
const INVISIBLE_PREFIX_CHARS_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

const DEFAULT_GLOBAL_CONTROL = Object.freeze({
  version: 1,
  defaultPrefix: '!',
  disabledCommands: Object.freeze([]),
  maintenance: Object.freeze({
    enabled: false,
    message: Object.freeze({
      ar: 'البوت في وضع الصيانة حاليًا. جرّب مرة أخرى بعد قليل.',
      en: 'The bot is currently in maintenance mode. Please try again shortly.',
    }),
  }),
  features: Object.freeze({
    games: true,
    ranked: true,
    crossServerGames: true,
    economy: true,
  }),
  presence: Object.freeze({
    enabled: true,
    rotate: true,
    text: 'Crossover Games Bot',
    activityType: 'Playing',
  }),
  alerts: Object.freeze({
    enabled: false,
    channelId: null,
    primaryRedisOffline: true,
    backupRedisOffline: false,
    errorThreshold: 10,
  }),
});

const DEFAULT_GUILD_CONTROL = Object.freeze({
  version: 1,
  disabledCommands: Object.freeze([]),
  disabledGames: Object.freeze([]),
  rankedEnabled: true,
  modLogChannelId: null,
  staffRoleIds: Object.freeze([]),
});

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
function cleanText(value, maxLength, fallback = '') {
  return String(value ?? fallback).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maxLength);
}
function sanitizePrefix(value) {
  return String(value ?? '').replace(INVISIBLE_PREFIX_CHARS_RE, '');
}
function isValidPrefix(value) {
  return typeof value === 'string' && value.length >= 1 && value.length <= 5 &&
    value === sanitizePrefix(value) && !/\s/.test(value) && !value.startsWith('@') && !value.startsWith('#');
}
function validSnowflakeOrNull(value) {
  if (value === null || value === '' || value === undefined) return null;
  const id = String(value);
  return SNOWFLAKE_RE.test(id) ? id : null;
}
function normalizeGlobalControl(input) {
  const source = isPlainObject(input) ? input : {};
  const maintenance = isPlainObject(source.maintenance) ? source.maintenance : {};
  const features = isPlainObject(source.features) ? source.features : {};
  const presence = isPlainObject(source.presence) ? source.presence : {};
  const alerts = isPlainObject(source.alerts) ? source.alerts : {};
  const activityType = ACTIVITY_TYPES.has(presence.activityType) ? presence.activityType : DEFAULT_GLOBAL_CONTROL.presence.activityType;
  const candidatePrefix = sanitizePrefix(cleanText(source.defaultPrefix, 5, DEFAULT_GLOBAL_CONTROL.defaultPrefix));
  const defaultPrefix = isValidPrefix(candidatePrefix) ? candidatePrefix : DEFAULT_GLOBAL_CONTROL.defaultPrefix;
  const disabledCommands = [...new Set((Array.isArray(source.disabledCommands) ? source.disabledCommands : [])
    .map(String).filter((command) => COMMAND_CONTROL_SET.has(command)))];
  return {
    version: 1,
    defaultPrefix: isValidPrefix(defaultPrefix) ? defaultPrefix : DEFAULT_GLOBAL_CONTROL.defaultPrefix,
    disabledCommands,
    maintenance: {
      enabled: maintenance.enabled === true,
      message: {
        ar: cleanText(maintenance.message?.ar, 240, DEFAULT_GLOBAL_CONTROL.maintenance.message.ar),
        en: cleanText(maintenance.message?.en, 240, DEFAULT_GLOBAL_CONTROL.maintenance.message.en),
      },
    },
    features: {
      games: features.games !== false,
      ranked: features.ranked !== false,
      crossServerGames: features.crossServerGames !== false,
      economy: features.economy !== false,
    },
    presence: {
      enabled: presence.enabled !== false,
      rotate: presence.rotate !== false,
      text: cleanText(presence.text, 80, DEFAULT_GLOBAL_CONTROL.presence.text) || DEFAULT_GLOBAL_CONTROL.presence.text,
      activityType,
    },
    alerts: {
      enabled: alerts.enabled === true,
      channelId: validSnowflakeOrNull(alerts.channelId),
      primaryRedisOffline: alerts.primaryRedisOffline !== false,
      backupRedisOffline: alerts.backupRedisOffline === true,
      errorThreshold: Math.max(1, Math.min(1000, Math.floor(Number(alerts.errorThreshold) || 10))),
    },
  };
}

function validateGlobalControl(input) {
  if (!isPlainObject(input)) return { valid: false, error: 'Control settings must be an object.' };
  if (input.defaultPrefix !== undefined && !isValidPrefix(input.defaultPrefix)) return { valid: false, error: 'Default prefix must be 1–5 visible characters, cannot contain hidden characters or spaces, and cannot start with @ or #.' };
  if (input.disabledCommands !== undefined && (!Array.isArray(input.disabledCommands) || input.disabledCommands.length > COMMAND_CONTROL_IDS.length || input.disabledCommands.some((id) => !COMMAND_CONTROL_SET.has(String(id))))) return { valid: false, error: 'One or more global command selections are invalid.' };
  if (input.maintenance && typeof input.maintenance.enabled !== 'undefined' && typeof input.maintenance.enabled !== 'boolean') return { valid: false, error: 'Maintenance mode must be true or false.' };
  if (input.features && !isPlainObject(input.features)) return { valid: false, error: 'Feature settings are invalid.' };
  for (const key of ['games', 'ranked', 'crossServerGames', 'economy']) {
    if (input.features && typeof input.features[key] !== 'undefined' && typeof input.features[key] !== 'boolean') return { valid: false, error: `Feature ${key} must be true or false.` };
  }
  if (input.presence && !isPlainObject(input.presence)) return { valid: false, error: 'Presence settings are invalid.' };
  if (input.presence?.text !== undefined && (typeof input.presence.text !== 'string' || input.presence.text.trim().length > 80)) return { valid: false, error: 'Bot activity text must be 1–80 characters.' };
  if (input.presence?.activityType !== undefined && !ACTIVITY_TYPES.has(input.presence.activityType)) return { valid: false, error: 'Unsupported activity type.' };
  if (input.alerts && !isPlainObject(input.alerts)) return { valid: false, error: 'Alert settings are invalid.' };
  if (input.alerts?.enabled !== undefined && typeof input.alerts.enabled !== 'boolean') return { valid: false, error: 'Alert enabled must be true or false.' };
  if (input.alerts?.channelId !== undefined && input.alerts.channelId !== null && input.alerts.channelId !== '' && !SNOWFLAKE_RE.test(String(input.alerts.channelId))) return { valid: false, error: 'Alert channel must be a valid Discord channel ID.' };
  if (input.alerts?.enabled === true && !SNOWFLAKE_RE.test(String(input.alerts.channelId || ''))) return { valid: false, error: 'Choose a Discord text channel before enabling operations alerts.' };
  for (const key of ['primaryRedisOffline', 'backupRedisOffline']) if (input.alerts && input.alerts[key] !== undefined && typeof input.alerts[key] !== 'boolean') return { valid: false, error: `Alert ${key} must be true or false.` };
  if (input.alerts?.errorThreshold !== undefined && (!Number.isInteger(Number(input.alerts.errorThreshold)) || Number(input.alerts.errorThreshold) < 1 || Number(input.alerts.errorThreshold) > 1000)) return { valid: false, error: 'Alert error threshold must be between 1 and 1000.' };
  for (const locale of ['ar', 'en']) {
    const value = input.maintenance?.message?.[locale];
    if (value !== undefined && (typeof value !== 'string' || value.length > 240)) return { valid: false, error: `Maintenance ${locale} message must be 240 characters or fewer.` };
  }
  return { valid: true, value: normalizeGlobalControl(input) };
}

function normalizeGuildControl(input) {
  const source = isPlainObject(input) ? input : {};
  const disabledCommands = [...new Set((Array.isArray(source.disabledCommands) ? source.disabledCommands : [])
    .map(String).filter((command) => COMMAND_CONTROL_SET.has(command)))];
  const disabledGames = [...new Set((Array.isArray(source.disabledGames) ? source.disabledGames : [])
    .map(String).filter((game) => GAME_ID_SET.has(game)))];
  const staffRoleIds = [...new Set((Array.isArray(source.staffRoleIds) ? source.staffRoleIds : [])
    .map(String).filter((id) => SNOWFLAKE_RE.test(id)))].slice(0, 20);
  return {
    version: 1,
    disabledCommands,
    disabledGames,
    rankedEnabled: source.rankedEnabled !== false,
    modLogChannelId: validSnowflakeOrNull(source.modLogChannelId),
    staffRoleIds,
  };
}

function validateGuildControl(input) {
  if (!isPlainObject(input)) return { valid: false, error: 'Server control settings must be an object.' };
  if (input.disabledCommands !== undefined && (!Array.isArray(input.disabledCommands) || input.disabledCommands.length > COMMAND_CONTROL_IDS.length || input.disabledCommands.some((id) => !COMMAND_CONTROL_SET.has(String(id))))) return { valid: false, error: 'One or more server command selections are invalid.' };
  if (input.disabledGames !== undefined) {
    if (!Array.isArray(input.disabledGames) || input.disabledGames.length > GAME_IDS.length || input.disabledGames.some((id) => !GAME_ID_SET.has(String(id)))) {
      return { valid: false, error: 'One or more selected games are invalid.' };
    }
  }
  if (input.rankedEnabled !== undefined && typeof input.rankedEnabled !== 'boolean') return { valid: false, error: 'Ranked must be true or false.' };
  if (input.modLogChannelId !== undefined && input.modLogChannelId !== null && input.modLogChannelId !== '' && !SNOWFLAKE_RE.test(String(input.modLogChannelId))) return { valid: false, error: 'The moderation log channel is invalid.' };
  if (input.staffRoleIds !== undefined) {
    if (!Array.isArray(input.staffRoleIds) || input.staffRoleIds.length > 20 || input.staffRoleIds.some((id) => !SNOWFLAKE_RE.test(String(id)))) return { valid: false, error: 'Staff role selection is invalid.' };
  }
  return { valid: true, value: normalizeGuildControl(input) };
}

module.exports = {
  GAME_ENTRIES,
  GAME_IDS,
  MANAGEABLE_COMMAND_ENTRIES,
  COMMAND_CONTROL_IDS,
  COMMAND_CONTROL_EXEMPT_IDS,
  sanitizePrefix,
  isValidPrefix,
  DEFAULT_GLOBAL_CONTROL,
  DEFAULT_GUILD_CONTROL,
  normalizeGlobalControl,
  validateGlobalControl,
  normalizeGuildControl,
  validateGuildControl,
  isPlainObject,
};
