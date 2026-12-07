import { useState } from 'react';
import { useRouter } from 'next/router';
import { getSession } from '../lib/session';
import { isOwner } from '../lib/owner';
import { getOwnerPanelSession } from '../lib/ownerGate';
import SiteHeader from '../components/SiteHeader';
import { useLanguage } from '../lib/i18n';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  if (!isOwner(session)) return { redirect: { destination: '/servers', permanent: false } };
  if (await getOwnerPanelSession(req)) return { redirect: { destination: '/owner-panel', permanent: false } };
  return { props: { user: session.user } };
}

export default function OwnerLogin({ user }) {
  const router = useRouter();
  const { lang } = useLanguage();
  const ar = lang === 'ar';
  const [username, setUsername] = useState('ent2am');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const text = (en, arabic) => ar ? arabic : en;

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/owner/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || text('Login failed. Try again.', 'فشل تسجيل الدخول. حاول مرة أخرى.'));
      await router.replace('/owner-panel');
    } catch (err) {
      setError(err.message || text('Could not sign in.', 'تعذر تسجيل الدخول.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="shell owner-login-shell">
      <SiteHeader user={user} active="home" />
      <main className="owner-login-stage" dir={ar ? 'rtl' : 'ltr'}>
        <div className="owner-login-glow" aria-hidden="true" />
        <section className="owner-login-card">
          <div className="owner-login-emblem" aria-hidden="true">🔐</div>
          <span className="owner-login-kicker">{text('RESTRICTED ACCESS', 'دخول مقيّد')}</span>
          <h1>{text('Owner Panel Login', 'تسجيل دخول المالك')}</h1>
          <p>{text('Enter the private website credentials to continue to the Crossover control center.', 'أدخل بيانات الدخول الخاصة بالموقع للمتابعة إلى مركز التحكم في Crossover.')}</p>
          <form onSubmit={submit}>
            <label htmlFor="owner-username">{text('Username', 'اسم المستخدم')}</label>
            <input id="owner-username" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder={text('Enter username', 'اكتب اسم المستخدم')} required maxLength={80} />
            <label htmlFor="owner-password">{text('Password', 'كلمة المرور')}</label>
            <div className="owner-password-wrap">
              <input id="owner-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={text('Enter password', 'اكتب كلمة المرور')} required maxLength={200} />
              <button type="button" className="owner-password-toggle" onClick={() => setShowPassword((value) => !value)}>{showPassword ? text('Hide', 'إخفاء') : text('Show', 'إظهار')}</button>
            </div>
            {error && <div className="owner-login-error" role="alert">{error}</div>}
            <button className="owner-login-submit" type="submit" disabled={busy || !username.trim() || !password}>{busy ? text('Checking…', 'جاري التحقق…') : text('Unlock Owner Panel', 'فتح لوحة المالك')} <span>→</span></button>
          </form>
          <div className="owner-login-foot"><span />{text('Encrypted owner session · 2-hour access', 'جلسة مالك مشفّرة · صلاحية ساعتين')}</div>
        </section>
      </main>
      <style jsx>{`
        .owner-login-stage{position:relative;min-height:calc(100vh - 150px);display:grid;place-items:center;padding:48px 16px;overflow:hidden}
        .owner-login-glow{position:absolute;width:520px;height:520px;border-radius:50%;background:radial-gradient(circle,rgba(34,197,94,.13),transparent 68%);filter:blur(12px);pointer-events:none}
        .owner-login-card{position:relative;width:min(100%,470px);padding:34px;border:1px solid rgba(148,163,184,.2);border-radius:24px;background:linear-gradient(150deg,rgba(22,27,37,.98),rgba(12,16,23,.98));box-shadow:0 28px 90px rgba(0,0,0,.38),inset 0 1px rgba(255,255,255,.04)}
        .owner-login-emblem{width:62px;height:62px;display:grid;place-items:center;border-radius:19px;background:rgba(34,197,94,.1);border:1px solid rgba(34,197,94,.25);font-size:27px;margin-bottom:22px}
        .owner-login-kicker{font-size:10px;font-weight:900;letter-spacing:2px;color:#4ade80}
        h1{font-size:clamp(25px,5vw,34px);margin:9px 0 8px;color:#f8fafc}
        p{margin:0 0 26px;color:#9ca3af;line-height:1.75;font-size:13px}
        form{display:grid;gap:9px}
        label{font-size:12px;font-weight:800;color:#d1d5db;margin-top:7px}
        input{width:100%;box-sizing:border-box;border:1px solid #303846;border-radius:11px;padding:13px 14px;background:#0b1018;color:#f8fafc;font:inherit;outline:none;transition:border-color .2s,box-shadow .2s}
        input:focus{border-color:#22c55e;box-shadow:0 0 0 3px rgba(34,197,94,.12)}
        .owner-password-wrap{position:relative}.owner-password-wrap input{padding-inline-end:68px}
        .owner-password-toggle{position:absolute;inset-inline-end:9px;top:50%;transform:translateY(-50%);border:0;background:transparent;color:#86efac;font-size:11px;font-weight:800;cursor:pointer}
        .owner-login-error{border:1px solid rgba(248,113,113,.3);background:rgba(127,29,29,.2);color:#fca5a5;border-radius:10px;padding:10px 12px;font-size:12px;margin-top:5px}
        .owner-login-submit{display:flex;justify-content:center;align-items:center;gap:10px;margin-top:14px;padding:14px 18px;border:1px solid rgba(74,222,128,.45);border-radius:12px;background:linear-gradient(110deg,#15803d,#16a34a);color:white;font:inherit;font-weight:900;cursor:pointer;box-shadow:0 10px 30px rgba(22,163,74,.18);transition:transform .2s,filter .2s}
        .owner-login-submit:hover:not(:disabled){transform:translateY(-2px);filter:brightness(1.08)}.owner-login-submit:disabled{opacity:.55;cursor:not-allowed}
        .owner-login-foot{display:flex;align-items:center;justify-content:center;gap:8px;margin-top:21px;color:#788394;font-size:10px}.owner-login-foot span{width:6px;height:6px;border-radius:50%;background:#22c55e;box-shadow:0 0 10px #22c55e}
        @media(max-width:520px){.owner-login-card{padding:25px 20px}.owner-login-stage{min-height:calc(100vh - 120px)}}
      `}</style>
    </div>
  );
}
