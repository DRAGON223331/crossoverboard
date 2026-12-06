import SiteHeader from '../../components/SiteHeader';
import { getSession } from '../../lib/session';
import { getPublicPlayerProfile } from '../../lib/redis';

export async function getServerSideProps({ req, params }) {
  const session = await getSession(req);
  try {
    const player = await getPublicPlayerProfile(params.id);
    if (!player) return { notFound: true };
    return { props: { user: session?.user || null, player } };
  } catch (err) {
    console.error('Public player profile failed:', err.message);
    return { props: { user: session?.user || null, player: null, loadError: true } };
  }
}

export default function PublicPlayerProfile({ user, player, loadError }) {
  if (!player) return <div className="shell"><SiteHeader user={user} active="players" /><h1>Player profile unavailable</h1><p className="lede">The profile could not be loaded. Please try again later.</p>{loadError && <div className="banner error">Shared player data is temporarily unavailable.</div>}<a className="btn secondary" href="/players">Back to players</a></div>;
  const stats = [];
  if (player.points !== undefined) stats.push(['Points', player.points, '⭐']);
  if (player.record) stats.push(['W / L / D', `${player.record.wins} / ${player.record.losses} / ${player.record.draws}`, '⚔️']);
  if (player.winRate !== undefined) stats.push(['Win rate', `${player.winRate}%`, '📈']);
  if (player.totalGames !== undefined) stats.push(['Matches', player.totalGames, '🎮']);
  if (player.bestStreak !== undefined) stats.push(['Best streak', player.bestStreak, '🔥']);
  if (player.achievementCount !== undefined) stats.push(['Achievements', player.achievementCount, '🏆']);
  return (
    <div className="shell">
      <SiteHeader user={user} active="players" />
      <p className="kicker">CROSSOVER ID</p>
      <section className="panel public-hero">
        <div className="public-avatar">{String(player.name || '?').slice(0, 1).toUpperCase()}</div>
        <div className="public-identity"><h1>{player.name}</h1><p className="lede">Level {player.level} · Player ID {player.publicId}</p>{player.userId && <p className="hint">Discord ID · {player.userId}</p>}</div>
      </section>
      {stats.length > 0 && <section className="home-section"><h2>Player statistics</h2><div className="stats-row">{stats.map(([label, value, icon]) => <div className="stat-box" key={label}><span className="stat-icon">{icon}</span><div className="stat-num">{value}</div><div className="stat-label">{label}</div></div>)}</div></section>}
      {player.reputation && <section className="home-section"><h2>🤝 Reliability</h2><div className="panel"><div className="section-heading"><strong>{player.reputation.score}/100</strong><span>{player.reputation.completed} completed · {player.reputation.forfeits} forfeits</span></div><p className="hint">Based on recorded match completions. Unverified reports do not affect this score.</p></div></section>}
      {player.ranked && <section className="home-section"><h2>Ranked records</h2>{player.ranked.length ? <div className="engine-grid">{player.ranked.map((row) => <article className="panel" key={row.game}><div className="section-heading"><h3>{row.game === 'xo' ? 'Tic Tac Toe' : 'Connect 4'}</h3><b>{row.rating} MMR</b></div><p className="lede">{row.wins} wins · {row.losses} losses · {row.games} matches</p><div className="hint">Peak rating: {row.peak}</div></article>)}</div> : <div className="panel empty">No Ranked matches recorded yet.</div>}</section>}
      {player.season && <section className="home-section"><h2>Season progress</h2><div className="panel"><div className="section-heading"><h3>{player.season.name}</h3><strong>Level {player.season.level}/50</strong></div><p className="lede">{player.season.xp} Season XP</p></div></section>}
      {player.clubs && <section className="home-section"><h2>Clubs</h2>{player.clubs.length ? <div className="server-grid">{player.clubs.map((club) => <a href="/clubs" className="server-card" key={club.id}><div className="guild-fallback">{club.tag}</div><div className="name">{club.name}</div><span className="manage-tag">View clubs →</span></a>)}</div> : <div className="panel empty">This player has not joined a club.</div>}</section>}
      <div className="home-section"><button className="btn secondary" type="button" onClick={() => navigator.clipboard?.writeText(`${window.location.origin}/player/${player.publicId}`)}>Copy public profile link</button></div>
      <style jsx>{`.public-hero{display:flex;align-items:center;gap:18px;margin-top:22px}.public-avatar{width:88px;height:88px;display:grid;place-items:center;border-radius:24px;background:var(--accent-soft);border:1px solid var(--accent);font-size:36px;font-weight:900}.public-identity h1{margin:0}.public-identity p{margin:6px 0}@media(max-width:560px){.public-hero{align-items:flex-start;flex-direction:column}}`}</style>
    </div>
  );
}
