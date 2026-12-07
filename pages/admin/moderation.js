import { getSession } from '../../lib/session';
import { getOwnerPanelSession } from '../../lib/ownerGate';
import { isOwner } from '../../lib/owner';
import { getPlatformSnapshot } from '../../lib/platform';
import SiteHeader from '../../components/SiteHeader';
import { useState } from 'react';
import { useLanguage } from '../../lib/i18n';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  if (!isOwner(session)) return { redirect: { destination: '/home', permanent: false } };
  if (!(await getOwnerPanelSession(req))) return { redirect: { destination: '/owner-login', permanent: false } };
  try { const data = await getPlatformSnapshot(session.user.id, { includeAdmin: true }); return { props: { user: session.user, reports: data.reports } }; }
  catch { return { props: { user: session.user, reports: [], loadError: true } }; }
}

export default function Moderation({ user, reports: initial, loadError }) {
  const { lang, tx } = useLanguage();
  const tr = (value) => tx(value);
  const dateLocale = lang === 'ar' ? 'ar-EG' : 'en-US';
  const statusLabels = { open: 'Open', reviewed: 'Reviewed', dismissed: 'Dismissed', actioned: 'Actioned' };
  const [reports, setReports] = useState(initial || []);
  const [notes, setNotes] = useState({});
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  async function review(id, state) {
    setBusy(id); setStatus('');
    try {
      const res = await fetch('/api/platform', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'report.update', id, status: state, notes: notes[id] || '' }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || 'Could not update report.');
      setReports((old) => old.map((r) => r.id === id ? data.report : r));
      setStatus('Report status updated.');
    } catch (err) { setStatus(err.message); }
    finally { setBusy(''); }
  }
  return (
    <div className="shell"><SiteHeader user={user} active="home" /><p className="kicker">{tr('OWNER CONSOLE')}</p><h1>🛡️ {tr('Moderation Center')}</h1><p className="lede">{tr('Review player reports submitted from active game threads. Every review action is stored with the reviewer and timestamp.')}</p>
      {loadError && <div className="banner error">{tr('Reports could not be loaded.')}</div>}{status && <div className="banner info">{tr(status)}</div>}
      <div className="stats-row" style={{ marginTop: 20 }}><div className="stat-box"><div className="stat-num">{reports.filter((r) => r.status === 'open').length}</div><div className="stat-label">{tr('Open reports')}</div></div><div className="stat-box"><div className="stat-num">{reports.length}</div><div className="stat-label">{tr('Total stored reports')}</div></div></div>
      <section className="home-section"><h2>{tr('Player reports')}</h2>{reports.length === 0 ? <div className="panel empty">{tr('No reports have been submitted.')}</div> : <div className="report-list">{reports.map((report) => <article className="panel report-card" key={report.id}>
        <div className="report-heading"><div><strong>{report.reportedName || report.reportedId || tr('Unknown player')}</strong><p className="lede">{tr('Reported by')} {report.reporterName || report.reporterId || tr('Unknown')} · {new Date(report.createdAt || Date.now()).toLocaleString(dateLocale)}</p></div><span className={`report-status report-${report.status}`}>{tr(statusLabels[report.status] || 'Unknown')}</span></div>
        <p><strong>{tr('Reason:')}</strong> {report.reason || tr('No reason supplied.')}</p>
        {report.transcript && <details><summary>{tr('Conversation excerpt')}</summary><pre>{report.transcript}</pre></details>}
        {report.threadId && <p className="hint">{tr('Thread ID:')} <code>{report.threadId}</code> · {tr('Game:')} {tr(report.game || 'Unknown')}</p>}
        <label className="notes-label">{tr('Moderator notes')}<textarea rows="2" maxLength="1000" value={notes[report.id] ?? report.moderatorNotes ?? ''} onChange={(e) => setNotes({ ...notes, [report.id]: e.target.value })} /></label>
        <div className="report-actions"><button className="btn secondary" disabled={busy === report.id} onClick={() => review(report.id, 'reviewed')}>{tr('Mark reviewed')}</button><button className="btn secondary" disabled={busy === report.id} onClick={() => review(report.id, 'dismissed')}>{tr('Dismiss')}</button><button className="btn glow" disabled={busy === report.id} onClick={() => review(report.id, 'actioned')}>{tr('Action taken')}</button></div>
      </article>)}</div>}</section>
      <p className="hint">{tr('This center records review decisions; it does not automatically ban users or issue Discord server punishments. Those actions require explicit moderator permissions and a separate confirmation workflow.')}</p>
      <style jsx>{` .report-list{display:grid;gap:14px}.report-card{display:grid;gap:12px}.report-heading,.report-actions{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}.report-heading p{margin:5px 0 0}.report-status{font-size:11px;text-transform:uppercase;padding:5px 9px;border:1px solid var(--border);border-radius:999px}.report-open{color:#f59e0b}.report-reviewed,.report-actioned{color:#22c55e}.report-dismissed{color:var(--muted)}.notes-label{display:grid;gap:7px;font-weight:600}.notes-label textarea{resize:vertical;min-height:55px;background:var(--surface);border:1px solid var(--border);border-radius:9px;padding:10px;color:var(--text);font:inherit}.report-card pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:260px;overflow:auto;background:var(--surface);padding:12px;border-radius:9px;color:var(--muted)}`}</style>
    </div>
  );
}
