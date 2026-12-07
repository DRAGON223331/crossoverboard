const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const projectRoot = path.resolve(__dirname, '../../..');
const registry = require('../../../shared/commandRegistry');
const read = (relative) => fs.readFileSync(path.join(projectRoot, relative), 'utf8');
const page = read('dashboard/Crossover-Dashboard-Vercel/pages/commands.js');
const botIndex = read('bot/Crossover-Bot/index.js');
const privatePlay = read('bot/Crossover-Bot/handlers/privatePlay.js');
const ranked = read('bot/Crossover-Bot/handlers/ranked.js');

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

test('Bot command routing, private challenges and Ranked all use the same registered game names', () => {
  assert.match(botIndex, /commandRegistry\.resolve\(rawCommandName\)/);
  assert.match(botIndex, /ships\.handleShipsCommand/);
  assert.match(botIndex, /chess\.handleChessCommand/);
  assert.match(privatePlay, /commandRegistry\.resolve\(key\)/);
  assert.match(privatePlay, /commandRegistry\.privatePlayGames\(\)/);
  assert.match(ranked, /commandRegistry\.rankedGames\(\)/);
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
