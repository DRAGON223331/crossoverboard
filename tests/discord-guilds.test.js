const test = require('node:test');
const assert = require('node:assert/strict');

// Configure Redis before loading the dashboard modules because the Redis
// client snapshots environment configuration at module initialization.
process.env.UPSTASH_REDIS_REST_URL = 'https://unit-test.upstash.io';
process.env.UPSTASH_REDIS_REST_TOKEN = 'unit-test-token';
const botGuilds = [
  { id: '11111111111111111', name: 'Bot + User Server', icon: 'icon-one' },
  { id: '22222222222222222', name: 'Bot Only Server', icon: null },
];
const userGuilds = [
  { id: '11111111111111111', name: 'Bot + User Server', icon: 'icon-one', permissions: '0', owner: false },
  { id: '33333333333333333', name: 'User Only Server', permissions: '32', owner: false },
  { id: '22222222222222222', name: 'Shared Owner Server', permissions: '0', owner: true },
];
let botUserGuildListRequests = 0;

global.fetch = async (url, options = {}) => {
  const target = String(url);
  if (target.includes('unit-test.upstash.io/get/')) {
    return new Response(JSON.stringify({ result: JSON.stringify({
      at: Date.now(), online: true, guilds: botGuilds.length, guildList: botGuilds,
    }) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (target.includes('/users/@me/guilds')) {
    const authorization = String(options.headers?.Authorization || '');
    if (authorization.startsWith('Bot ')) botUserGuildListRequests += 1;
    return new Response(JSON.stringify(userGuilds), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  throw new Error(`Unexpected test fetch: ${target}`);
};

const { fetchMutualGuilds } = require('../lib/discord');

test('server selector returns every mutual server from OAuth membership and the bot heartbeat', async () => {
  const rows = await fetchMutualGuilds('unique-oauth-token-for-mutual-guild-test');
  assert.deepEqual(rows.map((guild) => guild.id).sort(), ['11111111111111111', '22222222222222222']);
  assert.equal(rows.find((guild) => guild.id === '11111111111111111').canManage, false);
  assert.equal(rows.find((guild) => guild.id === '22222222222222222').canManage, true);
  assert.equal(rows.find((guild) => guild.id === '11111111111111111').icon, 'icon-one');
  assert.equal(botUserGuildListRequests, 0, 'the bot token must never call the OAuth-only /users/@me/guilds endpoint');
});
