const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dashboardRoot = path.resolve(__dirname, '..');
const projectRoot = path.resolve(dashboardRoot, '../..');
const read = (relative) => fs.readFileSync(path.join(projectRoot, relative), 'utf8');
const i18n = read('dashboard/Crossover-Dashboard-Vercel/lib/i18n.js');
const page = read('dashboard/Crossover-Dashboard-Vercel/pages/commands.js');
const botIndex = read('bot/Crossover-Bot/index.js');
const privatePlay = read('bot/Crossover-Bot/handlers/privatePlay.js');
const ranked = read('bot/Crossover-Bot/handlers/ranked.js');

test('Ships and Chess are listed in both English and Arabic game catalogs', () => {
  const count = (needle) => i18n.split(needle).length - 1;
  assert.equal(count("{ cmd: 'ships'"), 2);
  assert.equal(count("{ cmd: 'chess [@user] [time]'"), 2);
  assert.match(i18n, /🚢 معركة السفن/);
  assert.match(i18n, /الشطرنج \(Chess\)/);
});

test('Commands page documents Ranked Chess and the updated challenge catalog', () => {
  assert.match(page, /cmd="ranked chess"/);
  assert.match(i18n, /'Ranked Chess': 'الشطرنج بنظام Ranked'/);
  assert.match(i18n, /Start challenges in the server/);
  assert.match(i18n, /ابدأ التحديات من روم اللعب المحددة/);
});

test('Every newly displayed game command is registered by the bot and private-play router', () => {
  assert.match(botIndex, /'ships', 'chess'/);
  assert.match(botIndex, /ships\.handleShipsCommand/);
  assert.match(botIndex, /chess\.handleChessCommand/);
  assert.match(privatePlay, /ships: \{ aliases: \['ships'\]/);
  assert.match(privatePlay, /chess: \{ aliases: \['chess'\]/);
});

test('Ranked Chess shown on the website is supported by Ranked matchmaking', () => {
  assert.match(ranked, /chess: 'Chess'/);
  assert.match(ranked, /chess: 'chess'/);
  assert.match(ranked, /require\('\.\/chess'\)/);
});
