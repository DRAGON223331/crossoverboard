import SiteHeader from '../../../components/SiteHeader';
import { getSession } from '../../../lib/session';
import { getGuildEntry, canOpenPremiumTab } from '../../../lib/premium';
import { isOwner } from '../../../lib/owner';
import { userCanManageGuild, fetchUserGuilds } from '../../../lib/discord';
import { getGuildStats, getGuildLeaderboard } from '../../../lib/redis';
import { useLanguage } from '../../../lib/i18n';

export async function getServerSideProps({ req, params }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };

  const { guildId } = params;
  const allowed = await userCanManageGuild(session.accessToken, guildId);
  if (!allowed) return { redirect: { destination: '/servers', permanent: false } };

  const [userGuilds, stats, leaderboard] = await Promise.all([
    fetchUserGuilds(session.accessToken),
    getGuildStats(guildId),
    getGuildLeaderboard(guildId),
  ]);
  const guild = userGuilds.find((g) => g.id === guildId);
  const premiumEntry = await getGuildEntry(guildId);
  const showPremiumTab = canOpenPremiumTab(premiumEntry, {
    userId: session.user.id,
    isServerOwner: guild?.owner === true,
    isBotOwner: isOwner(session),
    inGuild: Boolean(guild),
  });

  return {
    props: {
      user: session.user,
      guildId,
      guildName: guild?.name || 'This server',
      stats,
      leaderboard,
      showPremiumTab,
    },
  };
}

export default function GuildLeaderboard({ user, guildId, guildName, stats, leaderboard, showPremiumTab }) {
  const { t } = useLanguage();

  return (
    <div className="shell">
      <SiteHeader user={user} active="servers" />

      <a href="/servers" className="back-link fade-in-up">← {t.allServers}</a>
      <h1 className="page-title fade-in-up d1">{guildName}</h1>
      <p className="lede fade-in-up d1">{t.changesLive}</p>

      <div className="guild-layout fade-in-up d2">
        <nav className="guild-sidebar">
          <a className="tab" href={`/servers/${guildId}`}>⚙️ {t.tabManage}</a>
          <span className="tab active">🏆 {t.tabLeaderboard}</span>
          {showPremiumTab && <a className="tab" href={`/servers/${guildId}/premium`}>💎 {t.tabPremium}</a>}
        </nav>

        <div className="guild-content">
          <div className="stats-row">
            <div className="stat-box">
              <div className="stat-num">{stats.today}</div>
              <div className="stat-label">{t.gamesToday}</div>
            </div>
            <div className="stat-box">
              <div className="stat-num">{stats.last7Days}</div>
              <div className="stat-label">{t.last7Days}</div>
            </div>
          </div>

          <div className="panel">
            <label className="field-label-standalone">{t.leaderboard}</label>
            {leaderboard.rows.length === 0 ? (
              <div className="empty">{t.noScores}</div>
            ) : (
              <table className="board">
                <tbody>
                  {leaderboard.rows.map((row, i) => (
                    <tr key={row.userId} className="stagger-in" style={{ animationDelay: `${Math.min(i, 10) * 0.04}s` }}>
                      <td className="rank">{i + 1}</td>
                      <td className="name">{row.name}</td>
                      <td className="pts">{row.points} pts</td>
                      <td className="wl">{row.w}W/{row.l}L</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {leaderboard.total > leaderboard.rows.length && (
              <div className="hint">{t.rankedTotal(leaderboard.total, leaderboard.rows.length)}</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
