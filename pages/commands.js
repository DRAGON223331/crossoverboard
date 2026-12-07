import SiteHeader from '../components/SiteHeader';
import { getSession } from '../lib/session';
import { useLanguage } from '../lib/i18n';
const commandRegistry = require('../../../shared/commandRegistry');

// Public page — no login required, so anyone can check what the bot can do
// before (or without) signing in. If they're already logged in we still show
// their user chip in the top bar for a consistent feel with the rest of the
// dashboard.
export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  const groups = {};
  for (const category of ['games', 'competitive', 'general', 'server_admin', 'premium']) {
    groups[category] = commandRegistry.list({ category, visibility: 'public' }).map((entry) => ({
      id: entry.id, cmd: entry.usage, title: entry.title, desc: entry.description,
    }));
  }
  return { props: { user: session?.user ?? null, commandGroups: groups } };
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

export default function Commands({ user, commandGroups }) {
  const { t, tx, lang } = useLanguage();
  const titleFor = (entry) => entry.title?.[lang] || entry.title?.en || '';
  const descFor = (entry) => entry.desc?.[lang] || entry.desc?.en || '';
  const cards = (items) => items.map((entry) => <CommandCard key={entry.id} cmd={entry.cmd} title={titleFor(entry)} desc={descFor(entry)} />);

  return (
    <div className="shell">
      <SiteHeader user={user} active="commands" />

      <h1 className="page-title fade-in-up d1">{t.commandsTitle}</h1>
      <p className="lede fade-in-up d1">{t.commandsLede}</p>

      <section className="cmd-section fade-in-up d2">
        <h2>{t.commandsGamesTitle}</h2>
        <p className="lede">{t.commandsGamesLede}</p>
        <div className="cmd-grid">
          {cards(commandGroups.games || [])}
        </div>
      </section>

      <section className="cmd-section fade-in-up d2">
        <h2>{tx('Competitive & Seasonal')}</h2>
        <p className="lede">{tx('New cross-server competition systems.')}</p>
        <div className="cmd-grid">
          {cards(commandGroups.competitive || [])}
        </div>
      </section>

      <section className="cmd-section fade-in-up d3">
        <h2>{t.commandsGeneralTitle}</h2>
        <p className="lede">{t.commandsGeneralLede}</p>
        <div className="cmd-grid">
          {cards(commandGroups.general || [])}
        </div>
      </section>

      <section className="cmd-section fade-in-up d4">
        <h2>{t.commandsAdminTitle}</h2>
        <p className="lede">{t.commandsAdminLede}</p>
        <div className="cmd-grid">
          {cards([...(commandGroups.server_admin || []), ...(commandGroups.premium || [])])}
        </div>
      </section>
    </div>
  );
}
