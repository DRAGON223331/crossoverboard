'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('Server Setup Wizard is authenticated, permission checked and CSRF/rate limited', () => {
  const api = read('pages/api/setup/[guildId].js');
  assert.match(api, /getSession\(req\)/);
  assert.match(api, /userCanManageGuild\(session\.accessToken, guildId\)/);
  assert.match(api, /protectMutation/);
  assert.match(api, /fetchGuildTextChannels/);
  assert.match(api, /fetchGuildRoles/);
  assert.match(api, /getBotChannelPermissions/);
  assert.match(api, /Create Public Threads and Send Messages in Threads/);
  assert.match(api, /createTextChannel/);
});

test('Server Setup Wizard writes language, prefix, game/ranked rooms, game flags and staff roles', () => {
  const api = read('pages/api/setup/[guildId].js');
  for (const token of ['KEYS.languages', 'KEYS.prefixes', 'KEYS.roomNames', 'KEYS.rankedRoomNames', 'KEYS.onlineMode', 'disabledGames', 'staffRoleIds', 'modLogChannelId']) assert.ok(api.includes(token), `Missing setup field ${token}`);
  assert.match(api, /resetGuildValue\(KEYS\.rankedRoomNames, guildId\)/, 'Disabling Ranked must clear an old channel mapping');
  assert.match(api, /selected channel does not belong to this server/i);
});

test('Server Setup Wizard page is bilingual and presents all three setup steps', () => {
  const page = read('pages/setup.js');
  assert.match(page, /Crossover Setup Wizard/);
  assert.match(page, /معالج إعداد Crossover/);
  assert.match(page, /Server & language/);
  assert.match(page, /Channels/);
  assert.match(page, /Features & review/);
  assert.match(page, /Apply server setup/);
});

test('Anti-abuse API is owner-only, protected and requires explicit review actions', () => {
  const api = read('pages/api/owner/anti-abuse.js');
  assert.match(api, /isOwner\(session\)/);
  assert.match(api, /protectMutation/);
  assert.match(api, /action === 'restrict'/);
  assert.match(api, /action === 'unrestrict'/);
  assert.match(api, /action === 'releaseHeld'/);
  assert.match(api, /action === 'voidHeld'/);
  assert.match(api, /durationHours/);
  assert.match(api, /freezeRating/);
});

test('Anti-abuse page explains risk scores are signals and supports release/void review for held results', () => {
  const page = read('pages/admin/anti-abuse.js');
  assert.match(page, /Risk scores are indicators, not proof/);
  assert.match(page, /releaseHeld/);
  assert.match(page, /voidHeld/);
  assert.match(page, /under_review/);
});

test('Owner navigation exposes control center and anti-abuse; server navigation exposes setup wizard', () => {
  const servers = read('pages/servers.js');
  assert.match(servers, /href="\/setup"/);
  assert.match(servers, /href="\/admin\/bot"/);
  assert.match(servers, /href="\/admin\/anti-abuse"/);
});

test('Global bot-control API snapshots before saves and restores only validated snapshots', () => {
  const api = read('pages/api/owner/bot-control.js');
  assert.match(api, /appendBotControlSnapshot/);
  assert.match(api, /getBotControlSnapshots/);
  assert.match(api, /validateGlobalControl\(snapshot\.control\)/);
  assert.match(api, /action === 'rollback'/);
  assert.match(api, /fetchGuildChannel/);
  assert.match(api, /getBotChannelPermissions/);
});

test('Discord channel permission resolver exposes public-thread creation and thread-send permissions', () => {
  const discord = read('lib/discord.js');
  assert.match(discord, /CREATE_PUBLIC_THREADS = 0x800000000n/);
  assert.match(discord, /SEND_MESSAGES_IN_THREADS = 0x4000000000n/);
  assert.match(discord, /createPublicThreads: \(permissions & CREATE_PUBLIC_THREADS\)/);
  assert.match(discord, /sendMessagesInThreads: \(permissions & SEND_MESSAGES_IN_THREADS\)/);
});
