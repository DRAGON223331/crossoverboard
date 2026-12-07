'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('Owner Panel page requires an authenticated bot owner and routes other users to server management', () => {
  const page = read('pages/owner-panel.js');
  assert.match(page, /getSession\(req\)/);
  assert.match(page, /isOwner\(session\)/);
  assert.match(page, /getOwnerPanelSession\(req\)/);
  assert.match(page, /destination: '\/servers'/);
  for (const route of ['/admin/live', '/admin/bot', '/admin/core', '/admin/analytics', '/admin/moderation', '/admin/anti-abuse', '/owner/blocklist', '/owner/inventory', '/servers', '/setup']) {
    assert.ok(page.includes(route), `Owner panel is missing ${route}`);
  }
});

test('Notification bell has a hidden 12-click entry that expires after 30 seconds', () => {
  const notifications = read('components/Notifications.js');
  assert.match(notifications, /hiddenAccessClicks/);
  assert.match(notifications, /now - at <= 30_000/);
  assert.match(notifications, /recent\.length >= 12/);
  assert.match(notifications, /router\.push\('\/owner-login'\)/);
});

test('Home page does not expose Owner Panel shortcuts', () => {
  const home = read('pages/home.js');
  assert.doesNotMatch(home, /Crossover Owner Console/);
  assert.doesNotMatch(home, /href="\/admin\/(live|analytics|moderation|core)"/);
});


test('Owner menu opens a dedicated password login and owner pages/APIs enforce the second factor', () => {
  const loginPage = read('pages/owner-login.js');
  const loginApi = read('pages/api/owner/auth.js');
  const gate = read('lib/ownerGate.js');
  assert.match(loginPage, /getOwnerPanelSession\(req\)/);
  assert.match(loginPage, /fetch\('\/api\/owner\/auth'/);
  assert.match(loginApi, /verifyOwnerPanelCredentials/);
  assert.match(loginApi, /protectMutation/);
  assert.match(gate, /HttpOnly/);
  assert.match(gate, /SameSite=Strict/);
  assert.match(gate, /setExpirationTime/);
  for (const route of ['pages/owner-panel.js','pages/admin/live.js','pages/admin/bot.js','pages/admin/core.js','pages/owner/blocklist.js','pages/owner/inventory.js']) {
    assert.match(read(route), /getOwnerPanelSession\(req\)/, `${route} must require the owner login`);
  }
  for (const route of ['pages/api/owner/anti-abuse.js','pages/api/owner/bot-control.js','pages/api/owner/inventory.js','pages/api/players-visibility.js','pages/api/platform.js','pages/api/experience.js','pages/api/premium/[guildId].js']) {
    assert.match(read(route), /getOwnerPanelSession\(req\)/, `${route} must require the owner login`);
  }
});


test('Owner login username field starts empty and has no example placeholder', () => {
  const loginPage = read('pages/owner-login.js');
  assert.match(loginPage, /const \[username, setUsername\] = useState\(''\)/);
  const usernameField = loginPage.split('\n').find((line) => line.includes('<input id="owner-username"'));
  assert.ok(usernameField, 'Username field must exist');
  assert.doesNotMatch(usernameField, /placeholder=/i);
  assert.doesNotMatch(usernameField, /defaultValue=/i);
});
