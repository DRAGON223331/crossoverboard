const test = require('node:test');
const assert = require('node:assert/strict');
const { tierFor, leaderboardRows, buildBracket, tournamentRows, clubRows, eventRows, defaultSeasonRewards } = require('../lib/platform');
const { getItem } = require('../lib/storeCatalog');
const { isReadOnlyPipeline } = require('../lib/redis');

test('rank tiers follow the documented rating thresholds', () => {
  assert.equal(tierFor(999), 'Bronze');
  assert.equal(tierFor(1100), 'Silver');
  assert.equal(tierFor(1300), 'Gold');
  assert.equal(tierFor(1600), 'Platinum');
  assert.equal(tierFor(1900), 'Diamond');
  assert.equal(tierFor(2200), 'Challenger');
});

test('ranked leaderboard excludes unplaced players and sorts by rating', () => {
  const rows = leaderboardRows({
    a: { xo: { rating: 1400, games: 12, wins: 8 } },
    b: { xo: { rating: 1800, games: 4, wins: 3 } },
    c: { xo: { rating: 2000, games: 0, wins: 0 } },
  }, 'xo');
  assert.deepEqual(rows.map((row) => row.userId), ['b', 'a']);
});

test('single-elimination bracket inserts a bye for a non-power-of-two field', () => {
  const bracket = buildBracket([
    { id: '1', username: 'A' },
    { id: '2', username: 'B' },
    { id: '3', username: 'C' },
  ]);
  assert.equal(bracket.length, 1);
  assert.equal(bracket[0].matches.length, 2);
  assert.equal(bracket[0].matches.filter((match) => match.status === 'bye').length, 1);
  assert.equal(bracket[0].matches.filter((match) => match.status === 'pending').length, 1);
});

test('platform list helpers tolerate malformed Redis values', () => {
  assert.deepEqual(tournamentRows(null), []);
  assert.deepEqual(clubRows([]), []);
  assert.deepEqual(eventRows(null), []);
});

test('event rows safely convert attendee maps, hide Discord IDs and sort by start time', () => {
  const rows = eventRows({
    later: { id: 'later', startsAt: 200, status: 'upcoming', attendees: { user2: { username: 'Player Two' } } },
    sooner: { id: 'sooner', startsAt: 100, status: 'upcoming', attendees: {} },
  }, 0, 'user2');
  assert.deepEqual(rows.map((event) => event.id), ['sooner', 'later']);
  assert.equal(rows[0].attendeeCount, 0);
  assert.equal(rows[1].attendees[0].isYou, true);
  assert.equal(rows[1].attendees[0].id, undefined);
  assert.notEqual(rows[1].attendees[0].publicId, 'user2');
});

test('tournament and bracket responses expose only opaque player identifiers', () => {
  const ownerId = '12345678901234567';
  const secondId = '23456789012345678';
  const [row] = tournamentRows({ event: {
    id: 'event', name: 'Cup', createdBy: ownerId, participants: [
      { id: ownerId, username: 'Owner' }, { id: secondId, username: 'Rival' },
    ], bracket: [{ number: 1, matches: [{ id: 'r1-m1', playerA: ownerId, playerB: secondId, winnerId: ownerId }] }],
  } }, ownerId);
  assert.equal(row.isCreator, true);
  assert.equal(row.participants[0].isYou, true);
  assert.equal(row.bracket[0].matches[0].playerA, row.participants[0].publicId);
  assert.equal(row.bracket[0].matches[0].winnerId, row.participants[0].publicId);
  assert.equal(JSON.stringify(row).includes(ownerId), false);
  assert.equal(JSON.stringify(row).includes(secondId), false);
});

test('club responses omit raw member and owner identifiers', () => {
  const ownerId = '12345678901234567';
  const memberId = '23456789012345678';
  const [row] = clubRows({ club: {
    id: 'club', name: 'Test Club', ownerId, members: [
      { id: ownerId, username: 'Owner', role: 'owner' }, { id: memberId, username: 'Member' },
    ],
  } }, memberId);
  assert.equal(row.isOwner, false);
  assert.equal(row.isMember, true);
  assert.equal(row.members[1].isYou, true);
  assert.equal(JSON.stringify(row).includes(ownerId), false);
  assert.equal(JSON.stringify(row).includes(memberId), false);
});


test('event responses omit raw creator and attendee IDs', () => {
  const userId = '12345678901234567';
  const [row] = eventRows({ event: {
    id: 'event', name: 'Launch', startsAt: 5000, status: 'upcoming', createdBy: userId,
    attendees: { [userId]: { username: 'Host' } },
  } }, 0, userId);
  assert.equal(row.isHost, true);
  assert.equal(row.attendees[0].isYou, true);
  assert.equal(JSON.stringify(row).includes(userId), false);
});

test('events transition to completed in read models after their start time', () => {
  const [event] = eventRows({ event: { id: 'event', startsAt: 1000, status: 'upcoming', attendees: {} } }, 1000);
  assert.equal(event.status, 'completed');
});

test('season reward catalog references real cosmetic items', () => {
  const rewards = defaultSeasonRewards();
  assert.ok(rewards.some((reward) => reward.track === 'free'));
  assert.ok(rewards.some((reward) => reward.track === 'premium'));
  for (const reward of rewards.filter((entry) => entry.itemId)) {
    assert.ok(getItem(reward.itemId), `Missing catalog item ${reward.itemId}`);
  }
});

test('dashboard Redis fallback rejects write and mixed pipelines', () => {
  assert.equal(isReadOnlyPipeline([['GET', 'key'], ['MGET', 'a', 'b']]), true);
  assert.equal(isReadOnlyPipeline([['GET', 'key'], ['SET', 'key', 'value']]), false);
  assert.equal(isReadOnlyPipeline([['EVAL', 'return 1', '0']]), false);
});
