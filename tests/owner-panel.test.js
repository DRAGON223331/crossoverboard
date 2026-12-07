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
  assert.match(notifications, /router\.push\('\/owner-panel'\)/);
});

test('Home page does not expose Owner Panel shortcuts', () => {
  const home = read('pages/home.js');
  assert.doesNotMatch(home, /Crossover Owner Console/);
  assert.doesNotMatch(home, /href="\/admin\/(live|analytics|moderation|core)"/);
});
