const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { tierFor, leaderboardRows, buildBracket, tournamentRows, clubRows, eventRows, getEventGuildCooldowns, getTournamentGuildCooldowns, defaultSeasonRewards } = require('../lib/platform');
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
  assert.equal(row.canManage, true);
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


test('recurring events expose each scheduled check-in independently and stay upcoming until the final session', () => {
  const start = Date.UTC(2026, 0, 31, 18, 0, 0);
  const viewerId = '12345678901234567';
  const [event] = eventRows({ weekly: {
    id: 'weekly', scope: 'guild', guildId: '11111111111111111', status: 'upcoming', startsAt: start,
    recurrence: { frequency: 'weekly', count: 3 }, attendees: { [viewerId]: { username: 'Player' } },
    checkedIn: { [String(start)]: { [viewerId]: { at: start + 10 } } },
  } }, start + 8 * 24 * 60 * 60 * 1000, viewerId, { visibleGuildIds: ['11111111111111111'] });
  assert.equal(event.status, 'upcoming');
  assert.equal(event.occurrences.length, 3);
  assert.equal(event.occurrences[0].checkedInByYou, true);
  assert.equal(event.occurrences[1].checkedInByYou, false);
  assert.equal(event.occurrences[0].checkedInCount, 1);
  assert.equal(JSON.stringify(event).includes(viewerId), false);
});

test('monthly recurring events clamp the date to the last day of shorter months', () => {
  const start = Date.UTC(2026, 0, 31, 18, 0, 0);
  const [event] = eventRows({ monthly: {
    id: 'monthly', status: 'upcoming', startsAt: start, recurrence: { frequency: 'monthly', count: 3 }, attendees: {},
  } }, 0);
  const dates = event.occurrences.map((item) => new Date(item.at).toISOString().slice(0, 10));
  assert.deepEqual(dates, ['2026-01-31', '2026-02-28', '2026-03-31']);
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


test('local events are visible only to selected-server members while global events remain public', () => {
  const rows = eventRows({
    local: { id: 'local', scope: 'guild', guildId: '11111111111111111', guildName: 'Local Guild', status: 'upcoming', startsAt: 5000, attendees: {} },
    hiddenLocal: { id: 'hidden', scope: 'guild', guildId: '22222222222222222', guildName: 'Other Guild', status: 'upcoming', startsAt: 4000, attendees: {} },
    global: { id: 'global', scope: 'global', status: 'upcoming', startsAt: 3000, attendees: {} },
    _guildCooldowns: { '11111111111111111': 1000 },
  }, 0, 'viewer', { visibleGuildIds: ['11111111111111111'] });
  assert.deepEqual(rows.map((event) => event.id), ['global', 'local']);
  assert.equal(rows[0].scope, 'global');
  assert.equal(rows[1].guildName, 'Local Guild');
});

test('event cooldown metadata exposes one seven-day cooldown per selected guild', () => {
  const now = 9 * 24 * 60 * 60 * 1000;
  const cooldowns = getEventGuildCooldowns({
    _guildCooldowns: { one: now - 2 * 24 * 60 * 60 * 1000, two: now - 8 * 24 * 60 * 60 * 1000 },
  }, ['one', 'two', 'three'], now);
  assert.equal(cooldowns.one.availableAt, now - 2 * 24 * 60 * 60 * 1000 + 7 * 24 * 60 * 60 * 1000);
  assert.equal(cooldowns.one.remainingMs, 5 * 24 * 60 * 60 * 1000);
  assert.equal(cooldowns.two.remainingMs, 0);
  assert.equal(cooldowns.three.remainingMs, 0);
});


test('local tournaments are visible only to members of their selected server while global tournaments remain public', () => {
  const rows = tournamentRows({
    local: { id: 'local', scope: 'guild', guildId: '11111111111111111', name: 'Local Cup', participants: [] },
    hidden: { id: 'hidden', scope: 'guild', guildId: '22222222222222222', name: 'Hidden Cup', participants: [] },
    global: { id: 'global', scope: 'global', name: 'Global Cup', participants: [] },
    _guildCooldowns: { '11111111111111111': 1000 },
  }, 'viewer', { visibleGuildIds: ['11111111111111111'] });
  assert.deepEqual(rows.map((row) => row.id).sort(), ['global', 'local']);
});


test('server managers can manage local tournaments and events without exposing Discord IDs', () => {
  const managerId = '34567890123456789';
  const localTournament = tournamentRows({ cup: {
    id: 'cup', scope: 'guild', guildId: '11111111111111111', createdBy: '23456789012345678',
    participants: [],
  } }, managerId, { visibleGuildIds: ['11111111111111111'], manageableGuildIds: ['11111111111111111'] })[0];
  const localEvent = eventRows({ event: {
    id: 'event', scope: 'guild', guildId: '11111111111111111', createdBy: '23456789012345678',
    startsAt: 5000, status: 'upcoming', attendees: {},
  } }, 0, managerId, { visibleGuildIds: ['11111111111111111'], manageableGuildIds: ['11111111111111111'] })[0];
  assert.equal(localTournament.canManage, true);
  assert.equal(localEvent.canManage, true);
  assert.equal(JSON.stringify(localTournament).includes(managerId), false);
  assert.equal(JSON.stringify(localEvent).includes(managerId), false);
});

test('local tournaments expose one seven-day cooldown per mutual server', () => {
  const now = 9 * 24 * 60 * 60 * 1000;
  const cooldowns = getTournamentGuildCooldowns({
    _guildCooldowns: { one: now - 2 * 24 * 60 * 60 * 1000, two: now - 8 * 24 * 60 * 60 * 1000 },
  }, ['one', 'two', 'three'], now);
  assert.equal(cooldowns.one.remainingMs, 5 * 24 * 60 * 60 * 1000);
  assert.equal(cooldowns.two.remainingMs, 0);
  assert.equal(cooldowns.three.remainingMs, 0);
});


test('tournament and event server selectors keep Discord permissions in SSR scope', () => {
  for (const page of ['tournaments.js', 'events.js']) {
    const source = fs.readFileSync(path.join(__dirname, '..', 'pages', page), 'utf8');
    assert.match(source, /let manageableGuildIds = \[\]/);
    assert.match(source, /manageableGuildIds = mutual\.filter\(\(guild\) => guild\.canManage\)/);
    assert.match(source, /manageableGuildIds,/);
  }
});

test('local tournaments and events use per-server seven-day cooldowns while global creation is owner-only and cooldown-free', () => {
  const platformSource = fs.readFileSync(path.join(__dirname, '..', 'lib', 'platform.js'), 'utf8');
  const apiSource = fs.readFileSync(path.join(__dirname, '..', 'pages', 'api', 'platform.js'), 'utf8');
  const tournamentScript = platformSource.slice(platformSource.indexOf('const CREATE_TOURNAMENT_SCRIPT'), platformSource.indexOf('const JOIN_TOURNAMENT_SCRIPT'));
  const eventScript = platformSource.slice(platformSource.indexOf('const CREATE_EVENT_SCRIPT'), platformSource.indexOf('const RSVP_EVENT_SCRIPT'));

  for (const script of [tournamentScript, eventScript]) {
    assert.match(script, /if \w+\.scope=='guild' then/);
    assert.match(script, /local retryAt=last\+604800000/);
    assert.match(script, /data\._guildCooldowns\[guildId\]=now/);
  }
  assert.match(apiSource, /action === 'tournament\.create'[\s\S]*?if \(scope === 'global'\) \{\s*if \(!isOwner\(session\)\)/);
  assert.match(apiSource, /action === 'event\.create'[\s\S]*?if \(scope === 'global'\) \{\s*if \(!isOwner\(session\)\)/);
  assert.match(platformSource, /prizePoints: 10/);
  assert.match(platformSource, /champion\.points=math\.max\(0,tonumber\(champion\.points or 0\)\)\+10/);
  assert.match(platformSource, /t\.prizeAwardedAt=tonumber\(ARGV\[4\]\); t\.prizePoints=10/);
});
