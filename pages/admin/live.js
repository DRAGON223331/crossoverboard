import { getSession } from '../../lib/session';
import { getOwnerPanelSession } from '../../lib/ownerGate';
import { isOwner } from '../../lib/owner';
import { getPlatformSnapshot } from '../../lib/platform';
import SiteHeader from '../../components/SiteHeader';
import { useLanguage } from '../../lib/i18n';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  if (!isOwner(session)) return { redirect: { destination: '/home', permanent: false } };
  if (!(await getOwnerPanelSession(req))) return { redirect: { destination: '/owner-login', permanent: false } };
  try { const data = await getPlatformSnapshot(session.user.id, { includeAdmin: true }); return { props: { user: session.user, operations: data.operations } }; }
  catch { return { props: { user: session.user, operations: null, loadError: true } }; }
}

export default function LiveOperations({ user, operations, loadError }) {
  const { lang, tx } = useLanguage();
  const tr = (value) => tx(value);
  const o = operations || {};
  const redis = o.redis || {};
  const age = o.heartbeatAt ? Math.max(0, Math.floor((Date.now() - o.heartbeatAt) / 1000)) : null;
  const dateLocale = lang === 'ar' ? 'ar-EG' : 'en-US';
  const metrics = [
    ['Discord Bot', o.online ? 'Online' : 'Offline', '🟢'],
    ['Active Matches', o.activeMatches ?? 0, '⚔️'],
    ['Active Threads', o.activeThreads ?? 0, '🧵'],
    ['Connected Servers', o.guilds ?? 0, '🖥️'],
    ['Gateway Ping', o.ping == null ? 'Unknown' : `${o.ping} ms`, '📡'],
    ['Open Reports', o.openReports ?? 0, '🚨'],
    ['Runtime Errors', o.errors ?? 0, '🧯'],
    ['Unknown Interactions (10062)', o.unknownInteractions ?? 0, '⏱️'],
    ['Slow Interactions', o.interactionsSlow ?? 0, '🐢'],
  ];
  const redisLabel = (entry) => entry?.online
    ? `${tr('Online')} · ${entry.latencyMs ?? '—'} ms`
    : entry?.configured ? `${tr('Offline')} · ${entry.error || tr('check host logs')}` : tr('Not configured');
  return (
    <div className="shell">
      <SiteHeader user={user} active="home" />
      <p className="kicker">{tr('OWNER CONSOLE')}</p><h1>🛰️ {tr('Live Operations')}</h1>
      <p className="lede">{tr('Operational health from the bot heartbeat and shared Upstash data. This page does not execute the Discord Gateway on Vercel.')}</p>
      {loadError && <div className="banner error">{tr('Live metrics could not be loaded. Check the shared Redis credentials.')}</div>}
      <div className="stats-row" style={{ marginTop: 22, flexWrap: 'wrap' }}>
        {metrics.map(([label, value, icon]) => <div className="stat-box" key={label} style={{ flex: '1 1 160px' }}><div className="stat-icon">{icon}</div><div className="stat-num" style={{ fontSize: 22 }}>{typeof value === 'string' && ['Online', 'Offline', 'Unknown'].includes(value) ? tr(value) : value}</div><div className="stat-label">{tr(label)}</div></div>)}
      </div>
      <section className="panel" style={{ marginTop: 20 }}>
        <div className="section-heading"><div><h2>{tr('Bot process')}</h2><p className="lede">{tr('Last heartbeat: ')}{age == null ? tr('Never received') : `${age} ${tr('seconds ago')}`}</p></div><span className={`status-pill ${o.online ? 'online' : 'offline'}`}>{tr(o.online ? 'HEALTHY' : 'NOT RESPONDING')}</span></div>
        <div className="ops-grid">
          <div><span>{tr('Version')}</span><strong>{o.version || tr('Unknown')}</strong></div>
          <div><span>{tr('Process started')}</span><strong>{o.startedAt ? new Date(o.startedAt).toLocaleString(dateLocale) : tr('Unknown')}</strong></div>
          <div><span>{tr('Primary Redis')}</span><strong className={redis.primary?.online ? 'health-ok' : 'health-bad'}>{redisLabel(redis.primary)}</strong></div>
          <div><span>{tr('Backup Redis')}</span><strong className={redis.backup?.online ? 'health-ok' : redis.backup?.configured ? 'health-bad' : ''}>{redisLabel(redis.backup)}</strong></div>
        </div>
        <p className="hint" style={{ marginTop: 16 }}>{tr('Heartbeat freshness is checked against a 60-second threshold. Redis database health requires a separate authenticated ping; the heartbeat alone must not be treated as proof that both replicas are healthy.')}</p>
      </section>
      <section className="home-section"><h2>{tr('Interaction Watchdog')}</h2><div className="ops-grid"><div><span>{tr('Interactions received')}</span><strong>{o.interactions ?? 0}</strong></div><div><span>{tr('Unacknowledged interactions')}</span><strong>{o.interactionsUnacked ?? 0}</strong></div><div><span>{tr('Duplicate interaction IDs')}</span><strong>{o.duplicateInteractions ?? 0}</strong></div><div><span>{tr('Anti-abuse signals')}</span><strong>{o.antiAbuseSignals ?? 0}</strong></div></div>{(o.recentErrors || []).length > 0 && <div className="panel" style={{ marginTop: 12 }}><h3>{tr('Recent runtime errors')}</h3>{o.recentErrors.map((item, index) => <div className="migration-row" key={`${item.at}-${index}`}><span>{new Date(item.at).toLocaleString(dateLocale)}</span><strong>{tr(item.type)}</strong><small>{String(item.message || '').slice(0, 160)}</small></div>)}</div>}</section>
      <section className="home-section"><h2>{tr('Top commands')}</h2><div className="stats-row" style={{ flexWrap: 'wrap' }}>{Object.entries(o.topCommands || {}).map(([name, count]) => <div className="stat-box" key={name}><div className="stat-num">{count}</div><div className="stat-label">{tr(name)}</div></div>)}</div></section>
      <section className="home-section"><h2>{tr('Recovery summary')}</h2><div className="stats-row" style={{ flexWrap: 'wrap' }}>{Object.entries(o.recoveryCounts || {}).map(([name, count]) => <div className="stat-box" key={name}><div className="stat-num">{count}</div><div className="stat-label">{tr(name)} {tr('matches restored')}</div></div>)}</div></section>
      <section className="home-section"><h2>{tr('Ranked matchmaking queues')}</h2><div className="stats-row" style={{ flexWrap: 'wrap' }}>{Object.entries(o.queueCounts || {}).map(([game, count]) => <div className="stat-box" key={game} style={{ flex: '1 1 160px' }}><div className="stat-num">{count}</div><div className="stat-label">{tr(game.toUpperCase())} {tr('queue')}</div></div>)}</div></section>
      <section className="home-section"><h2>{tr('7-day activity')}</h2><div className="stats-row" style={{ flexWrap: 'wrap' }}><div className="stat-box" style={{ flex: '1 1 180px' }}><div className="stat-num">{o.analytics?.matches || 0}</div><div className="stat-label">{tr('Matches started')}</div></div>{Object.entries(o.analytics?.games || {}).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([game,count])=><div className="stat-box" key={game} style={{ flex: '1 1 140px' }}><div className="stat-num">{count}</div><div className="stat-label">{tr(game)} {tr('matches')}</div></div>)}</div></section>
      <style jsx>{` .ops-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.ops-grid div{padding:13px;border:1px solid var(--border);border-radius:10px;background:var(--surface);display:grid;gap:5px}.ops-grid span{font-size:12px;color:var(--muted)}.ops-grid strong{font-size:14px}.status-pill{padding:6px 10px;border-radius:999px;border:1px solid var(--border);font-size:11px;font-weight:800}.status-pill.online{color:#22c55e}.status-pill.offline{color:#f87171}.health-ok{color:#22c55e}.health-bad{color:#f87171}@media(max-width:600px){.ops-grid{grid-template-columns:1fr}}`}</style>
    </div>
  );
}
