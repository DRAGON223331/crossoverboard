const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('authenticated expensive GET APIs apply shared Redis read limits', () => {
  for (const [file, scope] of [
    ['pages/api/experience.js', "'experience'"],
    ['pages/api/platform.js', "'platform'"],
    ['pages/api/players.js', "'players-directory'"],
  ]) {
    const source = read(file);
    assert.match(source, /protectRead/);
    assert.ok(source.includes(scope), `${file} must use its own read-limit scope`);
  }
  assert.match(read('lib/security.js'), /kind = 'mutation'/);
  assert.match(read('lib/security.js'), /export async function protectRead/);
  assert.match(read('lib/security.js'), /'read'/);
});

test('owner logout is CSRF protected and regular logout clears both cookies', () => {
  const ownerAuth = read('pages/api/owner/auth.js');
  const logout = read('pages/api/auth/logout.js');
  assert.match(ownerAuth, /req\.method === 'DELETE'[\s\S]*?protectMutation/);
  assert.match(logout, /clearOwnerPanelCookie/);
  assert.match(logout, /\[clearSessionCookie\(\), clearOwnerPanelCookie\(\)\]/);
});

test('nonce-based CSP is applied to Next.js scripts and response headers', () => {
  const proxy = read('proxy.js');
  const document = read('pages/_document.js');
  assert.match(proxy, /Content-Security-Policy/);
  assert.match(proxy, /nonce-/);
  assert.match(proxy, /strict-dynamic/);
  assert.match(proxy, /frame-ancestors 'none'/);
  assert.match(document, /x-csp-nonce/);
  assert.match(document, /NextScript nonce=\{this\.props\.nonce\}/);
});

test('dashboard runtime requires a maintained Node version', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.engines.node, />=24/);
});


test('chat action counter sets its expiry atomically in one Redis Lua call', () => {
  const chat = read('lib/chat.js');
  assert.match(chat, /CHAT_RATE_LIMIT_SCRIPT/);
  assert.match(chat, /redis\.call\('INCR', KEYS\[1\]\)/);
  assert.match(chat, /redis\.call\('EXPIRE', KEYS\[1\]/);
  assert.match(chat, /\['EVAL', CHAT_RATE_LIMIT_SCRIPT/);
  assert.doesNotMatch(chat, /remotePipeline\(\[\['INCR', k\.rate/);
});

test('owner credential inputs have explicit length limits', () => {
  const gate = read('lib/ownerGate.js');
  assert.match(gate, /username\.length > 80/);
  assert.match(gate, /password\.length > 256/);
});
