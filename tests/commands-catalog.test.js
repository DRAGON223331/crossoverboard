const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const registry = require('../shared/commandRegistry');
const page = fs.readFileSync(path.join(__dirname, '../pages/commands.js'), 'utf8');

// This repository deploys the website only. The bot consumes the same shared
// registry from its separate repository and has its own integration tests.

test('Ships, Memory and Chess are sourced from the shared bilingual command registry', () => {
  for (const name of ['ships', 'memory', 'chess']) {
    const entry = registry.resolve(name);
    assert.ok(entry, `${name} is registered`);
    assert.ok(entry.title.ar && entry.title.en);
    assert.ok(entry.description.ar && entry.description.en);
  }
  assert.match(registry.resolve('ships').title.ar, /السفن/);
  assert.match(registry.resolve('memory').title.ar, /الذاكرة/);
  assert.match(registry.resolve('chess').title.ar, /الشطرنج/);
});

test('Commands page serializes public registry groups and deliberately excludes owner-only commands', () => {
  assert.match(page, /commandRegistry\.list\(\{ category, visibility: 'public' \}\)/);
  assert.match(page, /commandGroups/);
  assert.equal(registry.resolve('blacklist').visibility, 'owner');
  assert.equal(registry.resolve('crossservs').visibility, 'owner');
  assert.ok(registry.list({ category: 'competitive', visibility: 'public' }).some((entry) => entry.command === 'ranked'));
  assert.ok(registry.resolve('ranked').description.en.includes('Chess'));
});

test('Shared registry contains the same private-play and Ranked game catalog expected by the bot', () => {
  assert.ok(registry.privatePlayGames().some((entry) => entry.id === 'ships'));
  assert.ok(registry.privatePlayGames().some((entry) => entry.id === 'chess'));
  assert.ok(registry.rankedGames().some((entry) => entry.id === 'chess'));
});

test('Registry includes full command descriptions and bilingual owner syntax', () => {
  const result = registry.validate();
  assert.equal(result.valid, true, result.errors.join('; '));
  assert.ok(registry.resolve('premium').ownerSyntax.ar.some((line) => line === 'premium add user <ID> [duration]'));
  assert.ok(registry.resolve('blacklist').ownerSyntax.en.some((line) => line === 'blacklist add server <server ID>'));
});

test('Ludo is listed as a bilingual public group game and is not advertised as Ranked', () => {
  const entry = registry.resolve('ludo');
  assert.ok(entry);
  assert.equal(entry.title.ar, 'لودو');
  assert.equal(entry.title.en, 'Ludo');
  assert.match(entry.description.ar, /2 إلى 4/);
  assert.match(entry.description.en, /2–4 players/);
  assert.equal(entry.ranked, undefined);
  assert.ok(registry.list({ category: 'games', visibility: 'public' }).some((game) => game.id === 'ludo'));
  const gamesPage = fs.readFileSync(path.join(__dirname, '../pages/games.js'), 'utf8');
  assert.match(gamesPage, /key: 'ludo'.*!ludo/s);
});
