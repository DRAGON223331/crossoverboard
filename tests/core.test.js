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

const { tierFor, leaderboardRows, buildBracket } = require('../lib/platform');

test('platform competitive helpers apply rank tiers and filter unplayed entries', () => {
  assert.equal(tierFor(2200), 'Challenger');
  const rows = leaderboardRows({ user: { xo: { rating: 1200, games: 3, wins: 2 } }, idle: { xo: { rating: 1800, games: 0 } } }, 'xo');
  assert.deepEqual(rows.map((row) => row.userId), ['user']);
});

test('tournament bracket handles three entrants with one automatic bye', () => {
  const [round] = buildBracket([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  assert.equal(round.matches.length, 2);
  assert.equal(round.matches.filter((match) => match.status === 'bye').length, 1);
});


test('public player IDs are stable opaque identifiers rather than Discord IDs', () => {
  process.env.PLAYER_DIRECTORY_ID_SECRET = 'test-public-id-secret';
  const { publicPlayerId } = require('../lib/redis');
  const one = publicPlayerId('123456789012345678');
  const two = publicPlayerId('123456789012345678');
  const other = publicPlayerId('987654321098765432');
  assert.equal(one, two);
  assert.match(one, /^[a-f0-9]{24}$/);
  assert.notEqual(one, '123456789012345678');
  assert.notEqual(one, other);
});

test('transaction history merges purchases with bot match rewards and excludes raw opponent IDs', () => {
  const { buildUserTransactionRows } = require('../lib/redis');
  const rows = buildUserTransactionRows([
    JSON.stringify({ id: 'tx-1', type: 'purchase', at: 200, amount: -50, itemId: 'cross' }),
  ], [
    { t: 300, g: 'xo', r: 'w', d: 35, o: 'Rival', oid: '123456789012345678' },
  ], 10);
  assert.equal(rows[0].type, 'match_reward');
  assert.equal(rows[0].amount, 35);
  assert.equal(rows[0].opponent, 'Rival');
  assert.equal(Object.hasOwn(rows[0], 'oid'), false);
  assert.equal(rows[1].type, 'purchase');
  assert.equal(rows[1].amount, -50);
  assert.equal(rows[1].itemName, getItem('cross').en);
});
