const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const i18nSource = fs.readFileSync(path.join(root, 'lib/i18n.js'), 'utf8');

function collectPlatformKeys() {
  const start = i18nSource.indexOf('const PLATFORM_AR_TEXT = Object.freeze({');
  const end = i18nSource.indexOf('\n});\n\nfunction translatePlatformText', start);
  assert.ok(start >= 0 && end > start, 'platform Arabic dictionary should exist');
  const block = i18nSource.slice(start, end);
  const keys = new Set();
  const linePattern = /^\s*(['"])((?:\\.|(?!\1)[\s\S])*?)\1\s*:/gm;
  const commaPattern = /,\s*(['"])((?:\\.|(?!\1)[\s\S])*?)\1\s*:/g;
  for (const match of [...block.matchAll(linePattern), ...block.matchAll(commaPattern)]) {
    keys.add(match[2].replace(/\\(['"\\])/g, '$1'));
  }
  return keys;
}

function collectFiles(directory) {
  const found = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (['node_modules', '.next', '.git'].includes(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...collectFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.js')) found.push(full);
  }
  return found;
}

test('all literal tx() calls used by pages and components have Arabic translations', () => {
  const keys = collectPlatformKeys();
  const missing = [];
  for (const file of [...collectFiles(path.join(root, 'pages')), ...collectFiles(path.join(root, 'components'))]) {
    const source = fs.readFileSync(file, 'utf8');
    const pattern = /\btx\(\s*(['"])((?:\\.|(?!\1)[\s\S])*?)\1\s*\)/g;
    for (const match of source.matchAll(pattern)) {
      const key = match[2].replace(/\\(['"\\])/g, '$1');
      if (!keys.has(key)) missing.push(`${path.relative(root, file)}: ${key}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('all root translation keys referenced by t.* exist in the Arabic catalog', () => {
  const arStart = i18nSource.indexOf('  ar: {', i18nSource.indexOf('export const translations = {'));
  const arEnd = i18nSource.indexOf('\n  },\n};', arStart);
  assert.ok(arStart >= 0 && arEnd > arStart, 'Arabic dictionary should exist');
  const arBlock = i18nSource.slice(arStart, arEnd);
  const arabicKeys = new Set([...arBlock.matchAll(/^\s*([A-Za-z_$][\w$]*)\s*:/gm)].map((match) => match[1]));
  const used = new Set();
  for (const file of [...collectFiles(path.join(root, 'pages')), ...collectFiles(path.join(root, 'components'))]) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/\bt\.([A-Za-z_$][\w$]*)/g)) used.add(match[1]);
  }
  const missing = [...used].filter((key) => !arabicKeys.has(key));
  assert.deepEqual(missing, []);
});


test('all literal server/API action errors have Arabic translations', () => {
  const keys = collectPlatformKeys();
  const files = [path.join(root, 'lib/platform.js'), path.join(root, 'lib/discord.js'), path.join(root, 'lib/core.js'), path.join(root, 'pages/api/platform.js'), path.join(root, 'pages/api/experience.js')];
  const messages = new Set();
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const pattern of [/message='([^']+)'/g, /throw new Error\('([^']+)'\)/g, /error: '([^']+)'/g, /return fail\('[^']+',\s*'([^']+)'/g, /fail\(res,\s*\d+,\s*'([^']+)'/g]) {
      for (const match of source.matchAll(pattern)) messages.add(match[1]);
    }
  }
  const missing = [...messages].filter((message) => !keys.has(message));
  assert.deepEqual(missing, []);
});
