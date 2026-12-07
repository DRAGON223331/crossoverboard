'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const schema = require('../../../shared/botControl');
const root = path.join(__dirname, '..');

function source(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

test('owner control page consumes the shared bilingual command catalog and exposes default prefix controls', () => {
  const page = source('pages/admin/bot.js');
  assert.match(page, /shared\/botControl/);
  assert.match(page, /MANAGEABLE_COMMAND_ENTRIES/);
  assert.match(page, /defaultPrefix/);
  assert.match(page, /disabledCommands/);
  assert.match(page, /Global command access/);
  assert.match(page, /التحكم في الأوامر العامة/);
});

test('per-server settings expose individual command and game controls using the same schema', () => {
  const page = source('pages/servers/[guildId].js');
  assert.match(page, /\.\.\/\.\.\/\.\.\/\.\.\/shared\/botControl/);
  assert.match(page, /MANAGEABLE_COMMAND_ENTRIES/);
  assert.match(page, /disabledCommands/);
  assert.match(page, /disabledGames/);
  assert.match(page, /staffRoleIds/);
});

test('global bot-control API is bot-owner-only and validates every saved setting', () => {
  const api = source('pages/api/owner/bot-control.js');
  assert.match(api, /isOwner\(session\)/);
  assert.match(api, /protectMutation/);
  assert.match(api, /validateGlobalControl/);
  assert.match(api, /setBotControlGlobal/);
});

test('per-server bot-control API rechecks Discord guild permissions and validates roles/channels', () => {
  const api = source('pages/api/settings/[guildId].js');
  assert.match(api, /userCanManageGuild\(session\.accessToken, guildId\)/);
  assert.match(api, /validateGuildControl/);
  assert.match(api, /moderation log channel must belong to this server/i);
  assert.match(api, /selected staff roles do not belong to this server/i);
  assert.match(api, /isValidPrefix/);
  assert.match(api, /no hidden characters or spaces/i);
});

test('command controls exclude dedicated game toggles, Ranked controls and protected recovery commands', () => {
  const ids = new Set(schema.COMMAND_CONTROL_IDS);
  for (const id of ['daily', 'store', 'replay', 'friends', 'chname', 'chset', 'chcreate', 'premium']) assert.ok(ids.has(id));
  for (const id of ['xo', 'ships', 'chess', 'ranked', 'help', 'report', 'setprefix']) assert.equal(ids.has(id), false);
});
