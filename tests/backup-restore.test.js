const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const crypto = require('node:crypto');

const store = new Map();
const clone = (value) => value == null ? value : JSON.parse(JSON.stringify(value));
const fakeRedis = {
  remoteGetJSON: async (key, fallback = null) => clone(store.has(String(key)) ? store.get(String(key)) : fallback),
  remoteSetJSON: async (key, value) => { store.set(String(key), clone(value)); return true; },
  remotePipeline: async (commands) => {
    const replies = [];
    for (const command of commands || []) {
      if (command[0] === 'DEL') { const removed = store.delete(String(command[1])); replies.push(removed ? 1 : 0); continue; }
      if (command[0] !== 'EVAL') throw new Error(`Unexpected fake Redis command: ${command[0]}`);
      const source = String(command[1] || '');
      const keyCount = Number(command[2] || 0);
      const keys = command.slice(3, 3 + keyCount).map(String);
      const args = command.slice(3 + keyCount);
      if (source.includes('local version=tonumber(redis.call')) {
        const previous = Number(store.get(keys[0]) || 0);
        const defaults = args.slice(0, 3).map((value) => JSON.parse(String(value)));
        for (const collection of defaults) {
          for (const [key, value] of Object.entries(collection || {})) if (!store.has(key)) store.set(key, clone(value));
        }
        const version = Number(args[3] || 0);
        store.set(keys[0], version);
        replies.push(JSON.stringify({ ok: true, previous, version }));
      } else if (source.includes('local values=cjson.decode(ARGV[1])')) {
        const snapshot = JSON.parse(String(args[0] || '{}'));
        for (const [key, value] of Object.entries(snapshot)) store.set(key, clone(value));
        replies.push(JSON.stringify({ ok: true, restored: Object.keys(snapshot).length }));
      } else {
        throw new Error('Unknown Redis script in backup restore test.');
      }
    }
    return replies;
  },
  publicPlayerId: (id) => `public-${String(id).slice(-6)}`,
  getGuildStats: async () => ({}),
  getRedisDiagnostics: async () => ({ online: true }),
  getPlayersVisibility: async () => ({}),
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === './redis' && parent?.filename?.includes(`${path.sep}dashboard${path.sep}Crossover-Dashboard-Vercel${path.sep}lib${path.sep}`)) return fakeRedis;
  return originalLoad.call(this, request, parent, isMain);
};
let core;
try { core = require('../lib/core'); } finally { Module._load = originalLoad; }

const manifest = require('../../../shared/backup-manifest.json');

 test('backup creation, SHA verification, restore and pre-restore safety backup work end-to-end against an isolated Redis simulator', async () => {
  store.clear();
  store.set('crossover:scores', { alpha: { points: 25 } });
  store.set('crossover:languages', { guildA: 'ar' });
  store.set('crossover:matches:active', { matchA: { kind: 'chess', fen: 'saved-fen' } });

  const created = await core.createBackup({ id: 'owner-test' });
  assert.ok(created.id.startsWith('backup-'));
  const verified = await core.verifyBackup(created.id);
  assert.equal(verified.valid, true);
  assert.equal(verified.complete, true);
  assert.equal(verified.expectedKeys, manifest.keys.length);

  store.set('crossover:scores', { alpha: { points: 999 } });
  store.set('crossover:languages', { guildA: 'en' });
  const restored = await core.restoreBackup(created.id, { id: 'owner-test' });
  assert.equal(restored.restoredBackupId, created.id);
  assert.ok(restored.safetyBackupId);
  assert.deepEqual(store.get('crossover:scores'), { alpha: { points: 25 } });
  assert.deepEqual(store.get('crossover:languages'), { guildA: 'ar' });
  assert.deepEqual(store.get('crossover:matches:active'), { matchA: { kind: 'chess', fen: 'saved-fen' } });

  const safety = await fakeRedis.remoteGetJSON(`crossover:core:backup:${restored.safetyBackupId}`);
  assert.deepEqual(safety.snapshot['crossover:scores'], { alpha: { points: 999 } });
  assert.deepEqual(safety.snapshot['crossover:languages'], { guildA: 'en' });
});

test('restore rejects a modified digest and an incomplete manifest snapshot', async () => {
  store.clear();
  for (const key of manifest.keys) store.set(key, null);
  const backup = await core.createBackup({ id: 'owner-test' });
  const storageKey = `crossover:core:backup:${backup.id}`;
  const record = await fakeRedis.remoteGetJSON(storageKey);

  record.snapshot['crossover:scores'] = { tampered: true };
  await fakeRedis.remoteSetJSON(storageKey, record);
  await assert.rejects(core.restoreBackup(backup.id, { id: 'owner-test' }), (error) => error.code === 'BACKUP_INTEGRITY');

  record.snapshot = Object.fromEntries(Object.entries(record.snapshot).filter(([key]) => key !== manifest.keys[0]));
  record.digest = crypto.createHash('sha256').update(JSON.stringify(record.snapshot)).digest('hex');
  await fakeRedis.remoteSetJSON(storageKey, record);
  const verified = await core.verifyBackup(backup.id);
  assert.equal(verified.digestValid, true);
  assert.equal(verified.complete, false);
  assert.equal(verified.valid, false);
  await assert.rejects(core.restoreBackup(backup.id, { id: 'owner-test' }), (error) => error.code === 'BACKUP_INCOMPLETE');
});

test('backup retention keeps ten index entries and prunes old backup objects', async () => {
  store.clear();
  const ids = [];
  for (let index = 0; index < 11; index++) ids.push((await core.createBackup({ id: 'owner-test' })).id);
  const listed = await fakeRedis.remoteGetJSON('crossover:core:backups:index', []);
  assert.equal(listed.length, 10);
  assert.equal(await fakeRedis.remoteGetJSON(`crossover:core:backup:${ids[0]}`, null), null);
  assert.ok(await fakeRedis.remoteGetJSON(`crossover:core:backup:${ids[10]}`, null));
});
