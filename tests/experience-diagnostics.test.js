const test = require('node:test');
const assert = require('node:assert/strict');
const { httpStatus, classifyExperienceFailure } = require('../lib/experienceDiagnostics');

test('extracts HTTP status from Discord and Upstash error messages', () => {
  assert.equal(httpStatus(new Error('Discord guild list failed: HTTP 401')), 401);
  assert.equal(httpStatus(Object.assign(new Error('forbidden'), { status: 403 })), 403);
});

test('distinguishes missing Vercel Redis configuration from an unreachable primary', () => {
  assert.equal(classifyExperienceFailure('redis-health', new Error(), { configured: false }).code, 'REDIS_NOT_CONFIGURED');
  assert.equal(classifyExperienceFailure('redis-health', new Error(), { configured: true, primary: { online: false } }).code, 'REDIS_UNAVAILABLE');
});

test('identifies expired Discord OAuth sessions and rate limits', () => {
  assert.equal(classifyExperienceFailure('discord-user', new Error('HTTP 401')).code, 'DISCORD_LOGIN_EXPIRED');
  assert.equal(classifyExperienceFailure('discord-user', new Error('HTTP 429')).code, 'DISCORD_RATE_LIMITED');
});

test('distinguishes stale bot heartbeat from a missing guild roster', () => {
  assert.equal(classifyExperienceFailure('bot-heartbeat', new Error('Bot heartbeat is stale or offline.')).code, 'BOT_HEARTBEAT_UNAVAILABLE');
  assert.equal(classifyExperienceFailure('bot-heartbeat', new Error('Bot heartbeat guild list is missing.')).code, 'BOT_GUILD_LIST_MISSING');
});

test('identifies a Redis heartbeat read failure after a successful ping', () => {
  assert.equal(classifyExperienceFailure('bot-heartbeat', new Error('Could not read Redis key crossover:bot:heartbeat.')).code, 'REDIS_HEARTBEAT_READ_FAILED');
});

test('separates data-access errors from other platform snapshot errors', () => {
  assert.equal(classifyExperienceFailure('platform-data', new Error('Upstash command not allowed')).code, 'REDIS_DATA_ACCESS_FAILED');
  assert.equal(classifyExperienceFailure('platform-data', new Error('bad dataset')).code, 'PLATFORM_DATA_UNAVAILABLE');
});
