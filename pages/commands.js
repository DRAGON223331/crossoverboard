import SiteHeader from '../components/SiteHeader';
import { getSession } from '../lib/session';
import { useLanguage } from '../lib/i18n';

// Public page — no login required, so anyone can check what the bot can do
// before (or without) signing in. If they're already logged in we still show
// their user chip in the top bar for a consistent feel with the rest of the
// dashboard.
export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  return { props: { user: session?.user ?? null } };
}

function CommandCard({ cmd, title, desc }) {
  return (
    <div className="cmd-card stagger-in">
      <code>!{cmd}</code>
      <div className="cmd-title">{title}</div>
      <div className="cmd-desc">{desc}</div>
    </div>
  );
}

export default function Commands({ user }) {
  const { t, tx } = useLanguage();

  return (
    <div className="shell">
      <SiteHeader user={user} active="commands" />

      <h1 className="page-title fade-in-up d1">{t.commandsTitle}</h1>
      <p className="lede fade-in-up d1">{t.commandsLede}</p>

      <section className="cmd-section fade-in-up d2">
        <h2>{t.commandsGamesTitle}</h2>
        <p className="lede">{t.commandsGamesLede}</p>
        <div className="cmd-grid">
          {t.commands.games.map((c) => (
            <CommandCard key={c.cmd} {...c} />
          ))}
        </div>
      </section>

      <section className="cmd-section fade-in-up d2">
        <h2>{tx('Competitive & Seasonal')}</h2>
        <p className="lede">{tx('New cross-server competition systems.')}</p>
        <div className="cmd-grid">
          <CommandCard cmd="ranked xo" title={tx("Ranked Tic Tac Toe")} desc={tx("Find a cross-server opponent near your MMR and earn or lose Ranked rating.")} />
          <CommandCard cmd="ranked connect4" title={tx("Ranked Connect 4")} desc={tx("Queue for a rated Connect 4 match against a player of similar skill.")} />
          <CommandCard cmd="ranked chess" title={tx("Ranked Chess")} desc={tx("Queue for a rated Chess match. Chess has its own separate ELO/MMR, rank and match history.")} />
          <CommandCard cmd="ranked profile" title={tx("Ranked Profile")} desc={tx("View your MMR, rank tier, wins, losses, draws and peak rating for the selected game.")} />
          <CommandCard cmd="ranked leave" title={tx("Leave Ranked Queue")} desc={tx("Cancel your active Ranked matchmaking search.")} />
          <CommandCard cmd="season" title={tx("Season Progress")} desc={tx("Check your active season level, earned XP, missions and reward track.")} />
          <CommandCard cmd="reputation [@user]" title={tx("Player Reputation")} desc={tx("View completed matches, recorded forfeits and reliability score.")} />
        </div>
      </section>

      <section className="cmd-section fade-in-up d3">
        <h2>{t.commandsGeneralTitle}</h2>
        <p className="lede">{t.commandsGeneralLede}</p>
        <div className="cmd-grid">
          {t.commands.general.map((c) => (
            <CommandCard key={c.cmd} {...c} />
          ))}
        </div>
      </section>

      <section className="cmd-section fade-in-up d4">
        <h2>{t.commandsAdminTitle}</h2>
        <p className="lede">{t.commandsAdminLede}</p>
        <div className="cmd-grid">
          {t.commands.admin.map((c) => (
            <CommandCard key={c.cmd} {...c} />
          ))}
        </div>
      </section>
    </div>
  );
}
