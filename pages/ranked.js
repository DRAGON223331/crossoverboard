import { getSession } from '../lib/session';
import { getPlatformSnapshot } from '../lib/platform';
import SiteHeader from '../components/SiteHeader';
import { useState } from 'react';
import { useLanguage } from '../lib/i18n';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  try {
    const data = await getPlatformSnapshot(session.user.id);
    return { props: { user: session.user, ranked: data.ranked } };
  } catch {
    return { props: { user: session.user, ranked: { xo: [], connect4: [], mine: {} }, loadError: true } };
  }
}

const games = [{ id: 'xo', label: 'Tic Tac Toe', icon: '⭕❌' }, { id: 'connect4', label: 'Connect 4', icon: '🔴🟡' }];

export default function Ranked({ user, ranked, loadError }) {
  const { tx } = useLanguage();
  const [game, setGame] = useState('xo');
  const own = ranked?.mine?.[game];
  const rows = ranked?.[game] || [];
  const tier = (rating) => rating >= 2200 ? 'Challenger' : rating >= 1900 ? 'Diamond' : rating >= 1600 ? 'Platinum' : rating >= 1300 ? 'Gold' : rating >= 1100 ? 'Silver' : 'Bronze';
  return (
    <div className="shell">
      <SiteHeader user={user} active="ranked" />
      <p className="kicker">{tx('COMPETITIVE PLAY')}</p>
      <h1>🏅 {tx('Ranked Arena')}</h1>
      <p className="lede">{tx('Compete across Discord servers. Each supported game has its own rating, rank and history.')}</p>
      {loadError && <div className="banner error">{tx('Ranked data is temporarily unavailable.')}</div>}
      <section className="stats-row" style={{ marginTop: 22 }}>
        <div className="stat-box"><div className="stat-icon">🏆</div><div className="stat-num">{own?.rating ?? 1000}</div><div className="stat-label">{tx('Your MMR')}</div></div>
        <div className="stat-box"><div className="stat-icon">🎖️</div><div className="stat-num">{tx(tier(own?.rating ?? 1000))}</div><div className="stat-label">{tx('Current tier')}</div></div>
        <div className="stat-box"><div className="stat-icon">⚔️</div><div className="stat-num">{own?.games ?? 0}</div><div className="stat-label">{tx('Ranked matches')}</div></div>
        <div className="stat-box"><div className="stat-icon">📈</div><div className="stat-num">{own?.peak ?? 1000}</div><div className="stat-label">{tx('Peak MMR')}</div></div>
      </section>
      <section className="panel" style={{ marginTop: 18 }}>
        <div className="section-heading">
          <div><h2 style={{ margin: 0 }}>{tx('Global leaderboard')}</h2><p className="lede">{tx('Your account is ')}{user.username}{tx('. Open a player profile to view public statistics.')}</p></div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {games.map((g) => <button key={g.id} className={`btn ${game === g.id ? 'glow' : 'secondary'}`} onClick={() => setGame(g.id)}>{g.icon} {tx(g.label)}</button>)}
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="platform-table">
            <thead><tr><th>#</th><th>{tx('Player')}</th><th>{tx('Tier')}</th><th>MMR</th><th>{tx('W')}</th><th>{tx('L')}</th><th>{tx('D')}</th><th>{tx('Matches')}</th></tr></thead>
            <tbody>
              {rows.length === 0 ? <tr><td colSpan="8">{tx('No Ranked results yet. Start with ')}<code>!ranked {game === 'xo' ? 'xo' : 'connect4'}</code>{tx(' in Discord.')}</td></tr> : rows.map((row, index) => (
                <tr key={row.publicId} className={row.isYou ? 'platform-row-me' : ''}>
                  <td>{index + 1}</td><td><a href={`/player/${row.publicId}`}>{row.name}{row.isYou ? ` (${tx('You')})` : ''}</a>{row.discordId && <small className="ranked-discord-id"> · {row.discordId}</small>}</td><td>{tx(row.tier)}</td><td><strong>{row.rating}</strong></td><td>{row.wins}</td><td>{row.losses}</td><td>{row.draws}</td><td>{row.games}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="home-section">
        <h2>{tx('How to enter Ranked')}</h2>
        <div className="engine-grid">
          <article className="panel"><h3>{tx('1. Join matchmaking')}</h3><p>{tx('In any server where Crossover is installed, use ')}<code>!ranked xo</code>{tx(' or ')}<code>!ranked connect4</code>.</p></article>
          <article className="panel"><h3>{tx('2. Accept your match')}</h3><p>{tx('When a suitable opponent is found, only the matched opponent can accept the invitation.')}</p></article>
          <article className="panel"><h3>{tx('3. Build your rating')}</h3><p>{tx('Each game has a separate Elo rating. Ranked rematches are disabled so each result counts once.')}</p></article>
          <article className="panel"><h3>{tx('4. Check your profile')}</h3><p>{tx('Use ')}<code>!ranked profile xo</code>{tx(' or ')}<code>!ranked profile connect4</code>{tx(' in Discord')}</p></article>
        </div>
      </section>
      <style jsx>{` .platform-table{width:100%;border-collapse:collapse;min-width:680px}.platform-table th,.platform-table td{padding:13px 12px;border-bottom:1px solid var(--border);text-align:left;white-space:nowrap}.platform-table th{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.06em}.platform-row-me{background:var(--accent-soft)}.ranked-discord-id{color:var(--muted);font-size:11px}`}</style>
    </div>
  );
}
