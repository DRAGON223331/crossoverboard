import SiteHeader from '../components/SiteHeader';
import { getSession } from '../lib/session';
import { fetchManageableMutualGuilds, guildIconUrl, fetchBotStatus } from '../lib/discord';
import { getUserProfile } from '../lib/redis';
import { useLanguage } from '../lib/i18n';
import BotStatusCard from '../components/BotStatusCard';
import { isOwner } from '../lib/owner';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };

  let guilds = [];
  let profile = null;
  let botStatus = null;
  try {
    [guilds, profile, botStatus] = await Promise.all([
      fetchManageableMutualGuilds(session.accessToken),
      getUserProfile(session.user.id),
      fetchBotStatus(),
    ]);
  } catch {
    // Keep the home page useful even if one remote source is temporarily down.
    try { guilds = await fetchManageableMutualGuilds(session.accessToken); } catch {}
    try { profile = await getUserProfile(session.user.id); } catch {}
    try { botStatus = await fetchBotStatus(); } catch {}
  }

  return {
    props: {
      user: session.user,
      profile,
      botStatus,
      owner: isOwner(session),
      guilds: guilds.map((g) => ({ id: g.id, name: g.name, icon: guildIconUrl(g) })),
    },
  };
}

export default function Home({ user, profile, guilds, botStatus, owner }) {
  const { t, tx } = useLanguage();
  const engines = profile?.engines || [
    { key: 'xo', label: 'Tic Tac Toe', icon: '⭕❌', played: 0, wins: 0, completed: false },
    { key: 'connect4', label: 'Connect 4', icon: '🔴🟡', played: 0, wins: 0, completed: false },
    { key: 'memory', label: 'Memory Match', icon: '🃏', played: 0, wins: 0, completed: false },
    { key: 'rps', label: 'Rock Paper Scissors', icon: '🪨📄✂️', played: 0, wins: 0, completed: false },
    { key: 'fast', label: 'Fastest Click', icon: '⚡', played: 0, wins: 0, completed: false },
    { key: 'flag', label: 'Guess the Flag', icon: '🌍', played: 0, wins: 0, completed: false },
    { key: 'trivia', label: 'Trivia', icon: '🧠', played: 0, wins: 0, completed: false },
    { key: 'word', label: 'Guess the Word', icon: '🔤', played: 0, wins: 0, completed: false },
    { key: 'math', label: 'Math Race', icon: '🧮', played: 0, wins: 0, completed: false },
    { key: 'mafia', label: 'Mafia', icon: '🕵️', played: 0, wins: 0, completed: false },
    { key: 'chairs', label: 'Musical Chairs', icon: '🪑', played: 0, wins: 0, completed: false },
  ];
  const playedCount = engines.filter((e) => e.completed).length;
  const totalGames = (profile?.w || 0) + (profile?.l || 0) + (profile?.d || 0);

  return (
    <div className="shell">
      <SiteHeader user={user} active="home" />


      <div className="home-topbar fade-in-up">
        <p className="kicker">{t.homeGreeting(user.username)}</p>
        <BotStatusCard status={botStatus} />
      </div>

      <section className="home-hero fade-in-up">
        <div>
          <h1>{t.homeTitle}</h1>
          <p className="home-lede">{t.homeLedeShort}</p>
          <div className="hero-actions">
            <a className="btn glow" href="/profile">{t.homeViewProfile}</a>
            <a className="btn secondary" href="/commands">{t.homeExploreCommands}</a>
          </div>
        </div>
        <div className="home-level-card">
          <div className="home-level-top">
            <span className="home-level-label"><span aria-hidden="true">🏆</span> {t.homeLevel}</span>
            <strong>{profile?.level ?? 1}<small>/100</small></strong>
          </div>
          <div className="level-track">
            <span style={{ width: `${Math.max(2, Math.min(100, profile?.level ?? 1))}%` }} />
          </div>
          <div className="home-level-meta">
            <span>{profile?.points ?? 0} {t.homePoints}</span>
          </div>
          <div className="level-divider" />
          <div className="home-level-meta">
            <span>{t.homeProgress(playedCount, engines.length)}</span>
            <span>{Math.round((playedCount / engines.length) * 100)}%</span>
          </div>
          <div className="level-track thin">
            <span style={{ width: `${Math.round((playedCount / engines.length) * 100)}%` }} />
          </div>
        </div>
      </section>

      <div className="stats-row home-stats fade-in-up d1">
        <div className="stat-box"><span className="stat-icon" aria-hidden="true">⭐</span><div className="stat-num">{profile?.points ?? 0}</div><div className="stat-label">{t.homePoints}</div></div>
        <div className="stat-box"><span className="stat-icon" aria-hidden="true">⚔️</span><div className="stat-num">{profile ? `${profile.w}/${profile.l}` : '0/0'}</div><div className="stat-label">{t.homeRecord}</div><div className="stat-hint">{t.homeRecordHint}</div></div>
        <div className="stat-box"><span className="stat-icon" aria-hidden="true">🔥</span><div className="stat-num">{profile?.best ?? 0}</div><div className="stat-label">{t.homeStreak}</div></div>
        <div className="stat-box"><span className="stat-icon" aria-hidden="true">🏅</span><div className="stat-num">{profile?.achievements?.length ?? 0}/4</div><div className="stat-label">{t.homeAchievements}</div></div>
      </div>

      {owner && <section className="home-section fade-in-up d2">
        <div className="section-heading"><div><h2>{tx('Crossover Owner Console')}</h2><p className="lede">{tx('Live operations, platform analytics and player-report review.')}</p></div><span className="section-count">{tx('OWNER')}</span></div>
        <div className="server-grid">
          <a href="/admin/live" className="server-card"><div className="guild-fallback">🛰️</div><div className="name">{tx('Live Operations')}</div><span className="manage-tag">{tx('Open')} →</span></a>
          <a href="/admin/analytics" className="server-card"><div className="guild-fallback">📊</div><div className="name">{tx('Analytics')}</div><span className="manage-tag">{tx('Open')} →</span></a>
          <a href="/admin/moderation" className="server-card"><div className="guild-fallback">🛡️</div><div className="name">{tx('Moderation')}</div><span className="manage-tag">{tx('Open')} →</span></a>
          <a href="/admin/core" className="server-card"><div className="guild-fallback">🧱</div><div className="name">{tx('Crossover Core 2.0')}</div><span className="manage-tag">{tx('Open')} →</span></a>
        </div>
      </section>}

      <section className="home-section fade-in-up d2">
        <div className="section-heading">
          <div>
            <h2>{t.homeEnginesTitle}</h2>
            <p className="lede">{t.homeEnginesLede}</p>
          </div>
          <span className="section-count">{playedCount}/{engines.length}</span>
        </div>
        <div className="engine-grid">
          {engines.map((engine) => (
            <div key={engine.key} className={`engine-card ${engine.completed ? 'done' : 'todo'}`}>
              <div className="engine-icon">{engine.icon}</div>
              <div className="engine-body">
                <div className="engine-name">{tx(engine.label)}</div>
                <div className="engine-meta">
                  {engine.completed ? `${t.homePlayed} · ${engine.played} · ${engine.wins} ${t.homeWins}` : t.homeNotPlayedTag}
                </div>
              </div>
              <span className="engine-state">{engine.completed ? '✓' : '○'}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="home-section fade-in-up d3">
        <div className="section-heading">
          <div>
            <h2>{t.homeServersTitle}</h2>
            <p className="lede">{t.homeServersLede}</p>
          </div>
          <a href="/servers" className="btn secondary">{t.homeViewAllServers}</a>
        </div>
        {guilds.length === 0 ? (
          <p className="empty">{t.homeNoServers}</p>
        ) : (
          <div className="server-grid">
            {guilds.slice(0, 6).map((g) => (
              <a key={g.id} href={`/servers/${g.id}`} className="server-card">
                {g.icon ? <img src={g.icon} alt="" /> : <div className="guild-fallback">{g.name.slice(0, 1)}</div>}
                <div className="name">{g.name}</div>
                <span className="manage-tag">{t.manage} →</span>
              </a>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
