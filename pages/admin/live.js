import { getSession } from '../../lib/session';
import { isOwner } from '../../lib/owner';
import { getPlatformSnapshot } from '../../lib/platform';
import SiteHeader from '../../components/SiteHeader';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  if (!isOwner(session)) return { redirect: { destination: '/home', permanent: false } };
  try { const data = await getPlatformSnapshot(session.user.id, { includeAdmin: true }); return { props: { user: session.user, operations: data.operations } }; }
  catch { return { props: { user: session.user, operations: null, loadError: true } }; }
}

export default function LiveOperations({ user, operations, loadError }) {
  const o = operations || {};
  const redis = o.redis || {};
  const age = o.heartbeatAt ? Math.max(0, Math.floor((Date.now() - o.heartbeatAt) / 1000)) : null;
  const metrics = [
    ['Discord Bot', o.online ? 'Online' : 'Offline', o.online ? '🟢' : '🔴'],
    ['Active Matches', o.activeMatches ?? 0, '⚔️'],
    ['Active Threads', o.activeThreads ?? 0, '🧵'],
    ['Connected Servers', o.guilds ?? 0, '🖥️'],
    ['Gateway Ping', o.ping == null ? 'Unknown' : `${o.ping} ms`, '📡'],
    ['Open Reports', o.openReports ?? 0, '🚨'],
  ];
  return (
    <div className="shell">
      <SiteHeader user={user} active="home" />
      <p className="kicker">OWNER CONSOLE</p><h1>🛰️ Live Operations</h1>
      <p className="lede">Operational health from the bot heartbeat and shared Upstash data. This page does not execute the Discord Gateway on Vercel.</p>
      {loadError && <div className="banner error">Live metrics could not be loaded. Check the shared Redis credentials.</div>}
      <div className="stats-row" style={{ marginTop: 22, flexWrap: 'wrap' }}>
        {metrics.map(([label, value, icon]) => <div className="stat-box" key={label} style={{ flex: '1 1 160px' }}><div className="stat-icon">{icon}</div><div className="stat-num" style={{ fontSize: 22 }}>{value}</div><div className="stat-label">{label}</div></div>)}
      </div>
      <section className="panel" style={{ marginTop: 20 }}>
        <div className="section-heading"><div><h2>Bot process</h2><p className="lede">Last heartbeat: {age == null ? 'Never received' : `${age} seconds ago`}</p></div><span className={`status-pill ${o.online ? 'online' : 'offline'}`}>{o.online ? 'HEALTHY' : 'NOT RESPONDING'}</span></div>
        <div className="ops-grid">
          <div><span>Version</span><strong>{o.version || 'Unknown'}</strong></div>
          <div><span>Process started</span><strong>{o.startedAt ? new Date(o.startedAt).toLocaleString() : 'Unknown'}</strong></div>
          <div><span>Primary Redis</span><strong className={redis.primary?.online ? 'health-ok' : 'health-bad'}>{redis.primary?.online ? `Online · ${redis.primary.latencyMs ?? '—'} ms` : redis.primary?.configured ? `Offline · ${redis.primary.error || 'check host logs'}` : 'Not configured'}</strong></div>
          <div><span>Backup Redis</span><strong className={redis.backup?.online ? 'health-ok' : redis.backup?.configured ? 'health-bad' : ''}>{redis.backup?.online ? `Online · ${redis.backup.latencyMs ?? '—'} ms` : redis.backup?.configured ? `Offline · ${redis.backup.error || 'check host logs'}` : 'Not configured'}</strong></div>
        </div>
        <p className="hint" style={{ marginTop: 16 }}>Heartbeat freshness is checked against a 60-second threshold. Redis database health requires a separate authenticated ping; the heartbeat alone must not be treated as proof that both replicas are healthy.</p>
      </section>
      <section className="home-section"><h2>Ranked matchmaking queues</h2><div className="stats-row" style={{ flexWrap: 'wrap' }}>{Object.entries(o.queueCounts || {}).map(([game, count]) => <div className="stat-box" key={game} style={{ flex: '1 1 160px' }}><div className="stat-num">{count}</div><div className="stat-label">{game.toUpperCase()} queue</div></div>)}</div></section>
      <section className="home-section"><h2>7-day activity</h2><div className="stats-row" style={{ flexWrap: 'wrap' }}><div className="stat-box" style={{ flex: '1 1 180px' }}><div className="stat-num">{o.analytics?.matches || 0}</div><div className="stat-label">Matches started</div></div>{Object.entries(o.analytics?.games || {}).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([game,count])=><div className="stat-box" key={game} style={{ flex: '1 1 140px' }}><div className="stat-num">{count}</div><div className="stat-label">{game} matches</div></div>)}</div></section>
      <style jsx>{` .ops-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.ops-grid div{padding:13px;border:1px solid var(--border);border-radius:10px;background:var(--surface);display:grid;gap:5px}.ops-grid span{font-size:12px;color:var(--muted)}.ops-grid strong{font-size:14px}.status-pill{padding:6px 10px;border-radius:999px;border:1px solid var(--border);font-size:11px;font-weight:800}.status-pill.online{color:#22c55e}.status-pill.offline{color:#f87171}.health-ok{color:#22c55e}.health-bad{color:#f87171}@media(max-width:600px){.ops-grid{grid-template-columns:1fr}}`}</style>
    </div>
  );
}
