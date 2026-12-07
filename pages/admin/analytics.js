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
  try { const data = await getPlatformSnapshot(session.user.id, { includeAdmin: true }); return { props: { user: session.user, analytics: data.operations.analytics } }; }
  catch { return { props: { user: session.user, analytics: { matches: 0, games: {} }, loadError: true } }; }
}

export default function Analytics({ user, analytics, loadError }) {
  const { tx } = useLanguage();
  const tr = (value) => tx(value);
  const games = Object.entries(analytics?.games || {}).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...games.map(([, count]) => count));
  return (
    <div className="shell"><SiteHeader user={user} active="home" /><p className="kicker">{tr('OWNER CONSOLE')}</p><h1>📊 {tr('Platform Analytics')}</h1><p className="lede">{tr("Aggregate game activity from the bot's seven most recent recorded days. This view contains no per-player private fields.")}</p>
      {loadError && <div className="banner error">{tr('Analytics could not be loaded.')}</div>}
      <div className="stats-row" style={{ marginTop: 22 }}><div className="stat-box"><div className="stat-icon">🎮</div><div className="stat-num">{analytics?.matches || 0}</div><div className="stat-label">{tr('Matches in recent 7 recorded days')}</div></div><div className="stat-box"><div className="stat-icon">🧩</div><div className="stat-num">{games.length}</div><div className="stat-label">{tr('Game types recorded')}</div></div></div>
      <section className="panel" style={{ marginTop: 20 }}><h2>{tr('Matches by game')}</h2>{games.length ? <div className="bars">{games.map(([game, count]) => <div className="bar-row" key={game}><div className="bar-label"><span>{tr(game)}</span><strong>{count}</strong></div><div className="bar-track"><span style={{ width: `${Math.max(2, count / max * 100)}%` }} /></div></div>)}</div> : <p className="empty">{tr('No activity has been recorded yet.')}</p>}</section>
      <p className="hint">{tr('These numbers come from the existing aggregate `crossover:stats` counter. Retention, average match duration, store conversion, and economy inflation are not inferred until dedicated event telemetry is added.')}</p>
      <style jsx>{` .bars{display:grid;gap:16px}.bar-label{display:flex;justify-content:space-between;text-transform:capitalize;margin-bottom:7px}.bar-track{height:11px;background:var(--surface);border:1px solid var(--border);border-radius:999px;overflow:hidden}.bar-track span{display:block;height:100%;background:var(--accent);border-radius:999px}`}</style>
    </div>
  );
}
