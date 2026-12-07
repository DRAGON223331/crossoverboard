import crypto from 'crypto';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { secureCookieAttribute } from './session';

const COOKIE_NAME = 'crossover_owner_gate';
const MAX_AGE_SECONDS = 60 * 60 * 2;

function ownerPanelConfig() {
  return {
    username: String(process.env.OWNER_PANEL_USERNAME || '').trim(),
    password: String(process.env.OWNER_PANEL_PASSWORD || ''),
  };
}

function encryptionKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET is missing or too short.');
  return crypto.createHash('sha256').update(secret).digest();
}

function readCookie(req) {
  const header = req.headers.cookie;
  if (!header) return null;
  const match = header.split(';').map((item) => item.trim()).find((item) => item.startsWith(`${COOKIE_NAME}=`));
  return match ? match.slice(COOKIE_NAME.length + 1) : null;
}

function constantTimeEqual(left, right) {
  const a = Buffer.from(String(left), 'utf8');
  const b = Buffer.from(String(right), 'utf8');
  if (a.length !== b.length) {
    // Still perform a constant-time comparison on equal-sized buffers to
    // avoid a trivial length-only early return for submitted values.
    const padded = Buffer.alloc(Math.max(a.length, b.length, 1));
    crypto.timingSafeEqual(padded, padded);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export function ownerPanelCredentialsConfigured() {
  const { username, password } = ownerPanelConfig();
  return Boolean(username && password.length >= 8);
}

export function verifyOwnerPanelCredentials(username, password) {
  const config = ownerPanelConfig();
  if (!ownerPanelCredentialsConfigured() || typeof username !== 'string' || typeof password !== 'string') return false;
  if (username.length > 80 || password.length > 256) return false;
  const usernameMatches = constantTimeEqual(username.trim(), config.username);
  const passwordMatches = constantTimeEqual(password, config.password);
  return usernameMatches && passwordMatches;
}

function credentialVersion() {
  const { username, password } = ownerPanelConfig();
  return crypto.createHash('sha256').update(`${username}\0${password}`).digest('hex');
}

export async function createOwnerPanelCookie() {
  const { username } = ownerPanelConfig();
  const key = encryptionKey();
  const token = await new EncryptJWT({ scope: 'owner-panel', username, credentialVersion: credentialVersion() })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuedAt()
    .setJti(crypto.randomUUID())
    .setSubject(username)
    .setExpirationTime(`${MAX_AGE_SECONDS}s`)
    .encrypt(key);
  const secure = secureCookieAttribute();
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict; Priority=High; Max-Age=${MAX_AGE_SECONDS}${secure}`;
}

export function clearOwnerPanelCookie() {
  const secure = secureCookieAttribute();
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Priority=High; Max-Age=0${secure}`;
}

export async function getOwnerPanelSession(req) {
  const token = readCookie(req);
  if (!token || !ownerPanelCredentialsConfigured()) return null;
  try {
    const { payload } = await jwtDecrypt(token, encryptionKey(), { clockTolerance: 5 });
    const { username } = ownerPanelConfig();
    if (payload?.scope !== 'owner-panel' || payload?.username !== username || payload?.sub !== username || payload?.credentialVersion !== credentialVersion()) return null;
    return { username, expiresAt: Number(payload.exp || 0) };
  } catch {
    return null;
  }
}
