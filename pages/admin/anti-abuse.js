import { useState } from 'react';
import { getOwnerPanelSession } from '../../lib/ownerGate';
import { getSession } from '../../lib/session';
import { isOwner } from '../../lib/owner';
import { getAntiAbuseCases, getHeldRankedResults } from '../../lib/redis';
import SiteHeader from '../../components/SiteHeader';
import { useLanguage } from '../../lib/i18n';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  if (!isOwner(session)) return { redirect: { destination: '/home', permanent: false } };
  if (!(await getOwnerPanelSession(req))) return { redirect: { destination: '/owner-login', permanent: false } };
  try {
    const [cases, heldResults] = await Promise.all([getAntiAbuseCases(100), getHeldRankedResults()]);
    return { props: { user: session.user, initialCases: cases, initialHeld: heldResults } };
  } catch (error) {
    return { props: { user: session.user, initialCases: [], initialHeld: [], loadError: true } };
  }
}

export default function AntiAbuseCenter({ user, initialCases = [], initialHeld = [], loadError }) {
  const { lang, tx } = useLanguage();
  const ar = lang === 'ar';
  const tr = (en, arabic = en) => ar ? arabic : en;
  const [cases, setCases] = useState(initialCases);
  const [held, setHeld] = useState(initialHeld);
  const [notes, setNotes] = useState({});
  const [duration, setDuration] = useState(24);
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState(false);

  async function refresh() {
    const response = await fetch('/api/owner/anti-abuse');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load anti-abuse cases.');
    setCases(data.cases || []);
    setHeld(data.heldResults || []);
  }

  async function act(key, payload, success) {
    setBusy(key); setStatus(''); setError(false);
    try {
      const response = await fetch('/api/owner/anti-abuse', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'The requested action failed.');
      await refresh();
      setStatus(Array.isArray(success) ? tr(success[0], success[1]) : tx(success));
    } catch (err) { setStatus(tx(err.message)); setError(true); }
    finally { setBusy(''); }
  }

  const scoreClass = (risk) => Number(risk) >= 12 ? 'danger' : Number(risk) >= 6 ? 'warning' : 'neutral';
  const signalName = (value) => ({ challenge_spam: tr('Challenge spam', 'إزعاج التحديات'), ranked_integrity_rejected: tr('Ranked result integrity', 'سلامة نتيجة Ranked'), repeated_ranked_pairing: tr('Repeated Ranked pairing', 'تكرار مواجهات Ranked') }[value] || value || '—');
  const statusName = (value) => ({ open: tr('Open', 'مفتوحة'), watch: tr('Watch', 'مراقبة'), reviewed: tr('Reviewed', 'تمت المراجعة'), dismissed: tr('Dismissed', 'مستبعدة'), under_review: tr('Under review', 'قيد التحقيق') }[value] || value || '—');

  return <div className="shell">
    <SiteHeader user={user} active="home" />
    <p className="kicker">{tr('OWNER CONSOLE', 'لوحة المالك')}</p>
    <h1 className="page-title">🛡️ {tr('Ranked Anti-Abuse', 'حماية Ranked من التلاعب')}</h1>
    <p className="lede">{tr('Review risk signals, temporarily restrict suspicious Ranked accounts, and decide whether held ELO results should be released or voided. Risk scores are indicators, not proof.', 'راجع إشارات المخاطر، وقيّد حسابات Ranked مؤقتًا، وقرر إطلاق نتائج ELO المعلّقة أو إلغائها. درجة المخاطر مؤشر للمراجعة وليست دليلًا قاطعًا.')}</p>
    {loadError && <div className="banner error">{tr('Risk data could not be loaded. Check the shared Redis connection.', 'تعذر تحميل بيانات المخاطر. تحقق من اتصال Redis المشترك.')}</div>}
    {status && <div className={`banner ${error ? 'error' : 'info'}`} role="status">{status}</div>}
    <div className="section-heading" style={{ marginTop: 22 }}><div><h2>{tr('Review queue', 'قائمة المراجعة')}</h2><p className="hint">{cases.length} {tr('risk records', 'سجلات مخاطر')}</p></div><button className="btn secondary" disabled={Boolean(busy)} onClick={() => refresh().catch((err) => { setStatus(tx(err.message)); setError(true); })}>{tr('Refresh', 'تحديث')}</button></div>
    <div className="risk-list">{cases.length ? cases.map((item) => <article className="panel risk-card" key={item.userId}>
      <div className="risk-head"><div><strong>{tr('Player', 'اللاعب')} · <code>{item.userId}</code></strong><p className="hint">{tr('Last signal', 'آخر إشارة')}: {signalName(item.lastSignalType)} · {item.updatedAt ? new Date(item.updatedAt).toLocaleString(ar ? 'ar-EG' : 'en-US') : '—'}</p></div><div className="risk-badges"><span className={`status-pill ${scoreClass(item.riskScore)}`}>{tr('Risk', 'المخاطر')} {item.riskScore ?? 0}/100</span><span className="status-pill">{statusName(item.status)}</span></div></div>
      <div className="signal-list">{(item.events || []).slice(-8).reverse().map((event, index) => <div className="signal" key={`${event.at}-${index}`}><strong>{signalName(event.type)}</strong><span>{event.detail}</span><small>{new Date(event.at).toLocaleString(ar ? 'ar-EG' : 'en-US')} · +{event.weight}</small></div>)}</div>
      {item.restriction && Number(item.restriction.expiresAt || 0) > Date.now() && <p className="restriction-note">⛔ {tr('Ranked restriction active until', 'تقييد Ranked نشط حتى')} {new Date(item.restriction.expiresAt).toLocaleString(ar ? 'ar-EG' : 'en-US')} · {item.restriction.freezeRating ? tr('ELO frozen', 'تجميد ELO') : tr('Queue blocked', 'منع دخول الطابور')}</p>}
      <label className="notes-field">{tr('Review notes', 'ملاحظات المراجعة')}<textarea rows="2" maxLength="1000" value={notes[item.userId] ?? item.notes ?? ''} onChange={(e) => setNotes({ ...notes, [item.userId]: e.target.value })} /></label>
      <div className="action-line"><label className="duration-field">{tr('Hours', 'عدد الساعات')}<input type="number" min="1" max="720" value={duration} onChange={(e) => setDuration(Math.max(1, Math.min(720, Number(e.target.value) || 1)))} /></label>
        <button className="btn secondary" disabled={Boolean(busy)} onClick={() => act(item.userId, { action: 'review', userId: item.userId, notes: notes[item.userId] || '' }, ['Case marked as reviewed.', 'تم وضع الحالة كتمت مراجعتها.'])}>{tr('Mark reviewed', 'تمت المراجعة')}</button>
        <button className="btn secondary" disabled={Boolean(busy)} onClick={() => { if (window.confirm(tr('Restrict new Ranked matches for this player?', 'هل تريد منع اللاعب من دخول مباريات Ranked مؤقتًا؟'))) act(item.userId, { action: 'restrict', userId: item.userId, durationHours: duration, freezeRating: false, reason: notes[item.userId] || 'Temporary Ranked queue restriction.' }, ['Ranked queue restriction applied.', 'تم تطبيق تقييد دخول Ranked.']) }}>{tr('Block Ranked queue', 'منع Ranked مؤقتًا')}</button>
        <button className="btn glow" disabled={Boolean(busy)} onClick={() => { if (window.confirm(tr('Freeze this player’s ELO and hold future Ranked results during the investigation?', 'هل تريد تجميد ELO وتعليق نتائج Ranked القادمة أثناء التحقيق؟'))) act(item.userId, { action: 'restrict', userId: item.userId, durationHours: duration, freezeRating: true, reason: notes[item.userId] || 'Temporary ELO freeze during investigation.' }, ['Ranked queue and ELO freeze applied.', 'تم منع دخول Ranked وتجميد ELO.']) }}>{tr('Freeze ELO', 'تجميد ELO')}</button>
        {item.restriction && <button className="btn secondary" disabled={Boolean(busy)} onClick={() => { if (window.confirm(tr('Remove this player’s Ranked restriction?', 'هل تريد إزالة تقييد Ranked عن اللاعب؟'))) act(item.userId, { action: 'unrestrict', userId: item.userId }, ['Ranked restriction removed.', 'تمت إزالة تقييد Ranked.']) }}>{tr('Unrestrict', 'إزالة التقييد')}</button>}
        <button className="btn secondary" disabled={Boolean(busy)} onClick={() => act(item.userId, { action: 'dismiss', userId: item.userId, notes: notes[item.userId] || '' }, ['Case dismissed.', 'تم استبعاد الحالة.'])}>{tr('Dismiss case', 'استبعاد البلاغ')}</button>
      </div>
    </article>) : <div className="panel empty">{tr('No Ranked risk cases are waiting for review.', 'لا توجد حالات مخاطر Ranked للمراجعة حاليًا.')}</div>}</div>

    <section className="home-section"><div className="section-heading"><div><h2>⏸️ {tr('Held Ranked results', 'نتائج Ranked المعلّقة')}</h2><p className="lede">{tr('These matches finished normally, but ELO settlement was held because a participant had an active rating freeze. The bot checks owner decisions every 15 seconds.', 'انتهت هذه المباريات بشكل طبيعي، لكن تحديث ELO عُلّق بسبب تجميد تقييم أحد المشاركين. يفحص البوت قرارات المالك كل 15 ثانية.')}</p></div></div>
      <div className="held-list">{held.length ? held.map((match) => <article className="panel held-card" key={match.matchId}><div><strong>{match.game} · <code>{match.matchId}</code></strong><p className="hint">{match.playerA?.username || match.playerA?.id} vs {match.playerB?.username || match.playerB?.id}</p><small>{tr('Winner', 'الفائز')}: {match.winnerId || tr('Draw', 'تعادل')} · {new Date(match.createdAt).toLocaleString(ar ? 'ar-EG' : 'en-US')}</small></div><div className="action-line"><button className="btn glow" disabled={Boolean(busy)} onClick={() => { if (window.confirm(tr('Release this verified result and apply ELO changes?', 'هل تريد إطلاق النتيجة بعد التحقق وتطبيق تغييرات ELO؟'))) act(match.matchId, { action: 'releaseHeld', matchId: match.matchId }, ['The verified result was queued for settlement.', 'تم إرسال النتيجة التي تم التحقق منها لتسوية ELO.']) }}>{tr('Release result', 'إطلاق النتيجة')}</button><button className="btn secondary" disabled={Boolean(busy)} onClick={() => { if (window.confirm(tr('Void this held result? No ELO will be awarded.', 'هل تريد إلغاء النتيجة المعلقة؟ لن يتم منح ELO.'))) act(match.matchId, { action: 'voidHeld', matchId: match.matchId }, ['The held result was queued to be voided.', 'تم إرسال النتيجة المعلقة للإلغاء.']) }}>{tr('Void result', 'إلغاء النتيجة')}</button></div></article>) : <div className="panel empty">{tr('No results are currently held for review.', 'لا توجد نتائج معلّقة للمراجعة.')}</div>}</div>
    </section>
    <p className="hint">{tr('Restrictions affect new Ranked matchmaking. ELO freezes hold results from active games until the owner releases or voids them. Expired restrictions are ignored by the bot automatically.', 'التقييد يمنع دخول مباريات Ranked جديدة. تجميد ELO يعلّق نتائج المباريات الجارية حتى يطلقها المالك أو يلغيها. يتجاهل البوت القيود المنتهية تلقائيًا.')}</p>
    <style jsx>{`.risk-list,.held-list{display:grid;gap:14px}.risk-card,.held-card{display:grid;gap:13px}.risk-head,.action-line{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}.risk-badges{display:flex;gap:7px;flex-wrap:wrap}.status-pill{border:1px solid var(--border);border-radius:999px;padding:5px 9px;font-size:11px;font-weight:800}.status-pill.danger{color:#f87171}.status-pill.warning{color:#f59e0b}.status-pill.neutral{color:var(--muted)}.signal-list{display:grid;gap:7px}.signal{display:grid;grid-template-columns:minmax(110px,160px) 1fr auto;gap:10px;padding:9px;border:1px solid var(--border);border-radius:9px;background:var(--surface);font-size:12px}.signal span{overflow-wrap:anywhere}.signal small{color:var(--muted)}.restriction-note{color:#f59e0b;font-size:13px}.notes-field,.duration-field{display:grid;gap:6px;font-size:12px;color:var(--muted)}.notes-field textarea{width:100%;resize:vertical;min-height:55px;border:1px solid var(--border);border-radius:9px;background:var(--surface);padding:10px;color:var(--text);font:inherit}.duration-field input{width:100px;padding:8px;border:1px solid var(--border);border-radius:8px;background:var(--surface);color:var(--text)}.held-card{grid-template-columns:1fr auto;align-items:center}.held-card p{margin:5px 0}.held-card small{color:var(--muted)}@media(max-width:700px){.signal{grid-template-columns:1fr}.held-card{grid-template-columns:1fr}.risk-head{align-items:flex-start;flex-direction:column}}`}</style>
  </div>;
}
