const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizePlayersDirectoryRows } = require('../lib/redis');
const { getItem, ITEMS, LOOT_BOX_COST, PITY_THRESHOLD } = require('../lib/storeCatalog');

test('hidden player fields are omitted from the serialized public directory', () => {
  const [row] = sanitizePlayersDirectoryRows([{
    userId: '123456789012345678', name: 'Player', level: 4, points: 99,
    wins: 8, losses: 2, draws: 1, winRate: 73, totalGames: 11, best: 5, achievementCount: 3,
  }], { userId: false, points: false, record: false, winRate: false, totalGames: false, streak: false, achievements: false });
  assert.equal(row.name, 'Player');
  assert.equal(row.level, 4);
  assert.equal(typeof row.publicId, 'string');
  for (const key of ['userId', 'points', 'wins', 'losses', 'draws', 'winRate', 'totalGames', 'best', 'achievementCount']) {
    assert.equal(Object.hasOwn(row, key), false, `${key} must not be serialized`);
  }
});

test('enabled public player fields are serialized deliberately', () => {
  const [row] = sanitizePlayersDirectoryRows([{ userId: '1', name: 'A', level: 2, points: 10, wins: 1, losses: 2, draws: 3, winRate: 17, totalGames: 6, best: 4, achievementCount: 1 }], {
    userId: true, points: true, record: true, winRate: true, totalGames: true, streak: true, achievements: true,
  });
  assert.equal(row.userId, '1');
  assert.equal(row.points, 10);
  assert.deepEqual([row.wins, row.losses, row.draws], [1, 2, 3]);
});

test('store catalog includes valid positive-price non-loot items and loot box settings', () => {
  assert.ok(Object.keys(ITEMS).length > 0);
  assert.equal(getItem('cross').price, 20);
  assert.ok(LOOT_BOX_COST > 0);
  assert.ok(PITY_THRESHOLD > 0);
});
