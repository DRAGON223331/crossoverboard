import { getSession } from '../../../lib/session';
import { isOwner } from '../../../lib/owner';
import { protectMutation } from '../../../lib/security';
import {
  clearOwnerPanelCookie, createOwnerPanelCookie, getOwnerPanelSession,
  ownerPanelCredentialsConfigured, verifyOwnerPanelCredentials,
} from '../../../lib/ownerGate';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'سجّل دخولك إلى الموقع أولاً باستخدام Discord.' });
  if (!isOwner(session)) return res.status(403).json({ error: 'هذه اللوحة مخصصة لمالك Crossover فقط.' });

  if (req.method === 'GET') {
    return res.status(200).json({ authenticated: Boolean(await getOwnerPanelSession(req)) });
  }

  if (req.method === 'DELETE') {
    if (!(await protectMutation(req, res, session.user.id, 'owner-panel-logout', { limit: 20, windowSeconds: 60 }))) return;
    res.setHeader('Set-Cookie', clearOwnerPanelCookie());
    return res.status(200).json({ ok: true });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).end();
  }

  if (!ownerPanelCredentialsConfigured()) {
    return res.status(503).json({ error: 'إعدادات دخول لوحة المالك غير مكتملة. أضف OWNER_PANEL_USERNAME و OWNER_PANEL_PASSWORD إلى إعدادات السيرفر ثم أعد النشر.' });
  }

  if (!(await protectMutation(req, res, session.user.id, 'owner-panel-login', { limit: 8, windowSeconds: 900 }))) return;
  const { username, password } = req.body || {};
  const valid = await verifyOwnerPanelCredentials(username, password);
  if (!valid) return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });

  try {
    res.setHeader('Set-Cookie', await createOwnerPanelCookie());
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Owner panel login could not create a session:', error.message);
    return res.status(500).json({ error: 'تعذر إنشاء جلسة آمنة. راجع إعداد SESSION_SECRET.' });
  }
}
