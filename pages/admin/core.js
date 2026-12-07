import { useEffect, useState } from 'react';
import { getOwnerPanelSession } from '../../lib/ownerGate';
import { getSession } from '../../lib/session';
import { isOwner } from '../../lib/owner';
import SiteHeader from '../../components/SiteHeader';
import { useLanguage } from '../../lib/i18n';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  if (!isOwner(session)) return { redirect: { destination: '/home', permanent: false } };
  if (!(await getOwnerPanelSession(req))) return { redirect: { destination: '/owner-login', permanent: false } };
  return { props: { user: session.user } };
}

export default function CoreAdmin({ user }) {
  const { tx, lang } = useLanguage();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [isError, setIsError] = useState(false);
  const locale = lang === 'ar' ? 'ar-EG' : 'en-US';

  async function refresh() {
    const response = await fetch('/api/experience');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load Core diagnostics.');
    setData(result.coreAdmin);
  }
  useEffect(() => { refresh().catch((error) => { setStatus(error.message); setIsError(true); }); }, []);

  async function act(payload, success) {
    setBusy(true); setStatus(''); setIsError(false);
    try {
      const response = await fetch('/api/experience', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'The Core operation failed.');
      await refresh(); setStatus(tx(typeof success === 'function' ? success(result) : success));
      return result;
    } catch (error) { setStatus(tx(error.message)); setIsError(true); return null; }
    finally { setBusy(false); }
  }

  const redis = data?.redis || {};
  const stores = [['Primary Redis', redis.primary], ['Backup Redis', redis.backup]];
  return (
    <div className="shell">
      <SiteHeader user={user} active="home" />
      <p className="kicker">{tx('OWNER CONSOLE')}</p>
      <h1>🧱 {tx('Crossover Core 2.0')}</h1>
      <p className="lede">{tx('Versioned database migrations, anti-fraud signals, live infrastructure diagnostics and verified backup recovery.')}</p>
      {status && <div className={`banner ${isError ? 'error' : 'info'}`} role="status">{status}</div>}
      {!data && <div className="panel empty">{tx('Loading infrastructure diagnostics…')}</div>}

      <section className="home-section">
        <div className="section-heading"><div><h2>🧬 {tx('Database Migrations')}</h2><p className="lede">{tx('Migrations are applied idempotently by the server before Core data is accessed.')}</p></div><span className="status-pill online">{tx('CURRENT')}</span></div>
        <div className="panel"><div className="section-heading"><strong>{tx('Schema version')} {data?.schemaVersion ?? '—'}</strong><span className="hint">{tx('Next.js')} 16.5.0 · React 19.3.1</span></div>
          {(data?.migrations || []).map((migration) => <div className="migration-row" key={migration.version}><span className="status-pill online">✓ v{migration.version}</span><span>{tx(migration.name)}</span><strong>{migration.applied ? tx('Applied') : tx('Pending')}</strong></div>)}
        </div>
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>📡 {tx('Monitoring')}</h2><p className="lede">{tx('Authenticated Redis PING and database-size checks against each configured store.')}</p></div><button className="btn secondary" disabled={busy} onClick={() => refresh().catch((error) => { setStatus(tx(error.message)); setIsError(true); })}>{tx('Refresh diagnostics')}</button></div>
        <div className="server-grid">{stores.map(([name, store]) => <article className="panel" key={name}><div className="feature-row"><h3>{tx(name)}</h3><span className={`status-pill ${store?.online ? 'online' : 'offline'}`}>{tx(store?.online ? 'Online' : store?.configured ? 'Offline' : 'Not configured')}</span></div><div className="ops-grid"><div><span>{tx('Latency')}</span><strong>{store?.latencyMs == null ? '—' : `${store.latencyMs} ms`}</strong></div><div><span>{tx('Database keys')}</span><strong>{store?.dbSize ?? '—'}</strong></div></div>{store?.error && <p className="hint">{tx('Redis diagnostic failed. Check server logs.')}</p>}</article>)}</div>
        <div className="stats-row" style={{ marginTop: 14 }}><div className="stat-box"><div className="stat-num">{data?.metricTotals ?? 0}</div><div className="stat-label">{tx('Recorded Core operations')}</div></div><div className="stat-box"><div className="stat-num">{data?.backups?.length ?? 0}</div><div className="stat-label">{tx('Available backups')}</div></div><div className="stat-box"><div className="stat-num">{data?.fraud?.length ?? 0}</div><div className="stat-label">{tx('Risk review records')}</div></div></div>
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>🧪 {tx('Translation Auditor')}</h2><p className="lede">{tx('Untranslated English strings detected at runtime in Arabic servers. Review and add missing translations to the catalog.')}</p></div><span className="status-pill">{data?.translationAudit?.totalOccurrences ?? 0} {tx('occurrences')}</span></div>
        {(data?.translationAudit?.samples || []).length === 0 ? <div className="panel empty">{tx('No missing Arabic translations have been detected.')}</div> : <div className="panel">{data.translationAudit.samples.slice(0, 12).map((item) => <div className="migration-row" key={item.id}><div style={{ minWidth: 0 }}><strong>{item.count}×</strong><p className="hint">{item.text}</p></div><span className="hint">{new Date(item.lastSeenAt).toLocaleString(locale)}</span></div>)}</div>}
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>🛡️ {tx('Advanced Anti-Fraud')}</h2><p className="lede">{tx('Weighted risk signals use a rolling 24-hour window. Review scores are indicators, not automatic proof of misconduct.')}</p></div></div>
        {(data?.fraud || []).length === 0 ? <div className="panel empty">{tx('No anti-fraud signals are currently recorded.')}</div> : <div className="panel fraud-list">{data.fraud.map((risk) => <article className="fraud-row" key={risk.publicId}><div><strong>{tx('Player')} · {risk.publicId}</strong><p className="hint">{risk.events.map((event) => `${tx(event.type)}: ${tx(event.detail)}`).join(' · ')}</p></div><span className={`status-pill ${risk.score >= 30 ? 'offline' : 'online'}`}>{risk.score}/100</span></article>)}</div>}
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>💾 {tx('Backup & Recovery')}</h2><p className="lede">{tx('Backups use the shared manifest for bot and dashboard data, include a SHA-256 integrity digest and are limited to 1 MB per snapshot. Scheduled bot backups run at least once every 24 hours.')}</p></div><button className="btn glow" disabled={busy} onClick={() => act({ action: 'core.backup.create' }, 'Backup created successfully.')}>{tx('Create backup')}</button></div>
        {(data?.backups || []).length === 0 ? <div className="panel empty">{tx('No backups have been created yet.')}</div> : <div className="panel">{data.backups.map((backup) => <div className="backup-row" key={backup.id}><div><strong>{new Date(backup.createdAt).toLocaleString(locale)}</strong><p className="hint">{backup.id} · {Math.ceil(backup.bytes / 1024)} KB · SHA-256 {String(backup.digest).slice(0, 12)}…</p></div><div className="backup-actions"><button className="btn secondary" disabled={busy} onClick={() => act({ action: 'core.backup.verify', backupId: backup.id }, (result) => result.valid ? 'Backup integrity verified.' : 'Backup integrity check failed. Restore is blocked.')}>{tx('Verify')}</button><button className="btn secondary" disabled={busy} onClick={() => { if (window.confirm(tx('Restore this snapshot? A safety backup of the current data will be created first.'))) act({ action: 'core.backup.restore', backupId: backup.id, confirm: true }, 'Backup restored. A safety snapshot was also created.'); }}>{tx('Restore')}</button></div></div>)}</div>}
        <p className="hint">{tx('Restore requires owner access and explicit confirmation. The current data is backed up automatically before any restore attempt.')}</p>
      </section>
      <style jsx>{`.migration-row,.backup-row,.fraud-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid var(--border)}.migration-row:last-child,.backup-row:last-child,.fraud-row:last-child{border-bottom:0}.migration-row strong{font-size:12px}.backup-row>div,.fraud-row>div{min-width:0}.backup-actions{display:flex;gap:8px;flex-wrap:wrap}.backup-row .hint,.fraud-row .hint{overflow-wrap:anywhere}.ops-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:12px}.ops-grid>div{padding:12px;border:1px solid var(--border);border-radius:10px;display:grid;gap:5px}.ops-grid span{font-size:12px;color:var(--muted)}.status-pill{padding:5px 9px;border:1px solid var(--border);border-radius:999px;font-size:11px;font-weight:800}.status-pill.online{color:#22c55e}.status-pill.offline{color:#f87171}@media(max-width:600px){.migration-row,.backup-row,.fraud-row{align-items:flex-start;flex-direction:column}.ops-grid{grid-template-columns:1fr}}`}</style>
    </div>
  );
}
