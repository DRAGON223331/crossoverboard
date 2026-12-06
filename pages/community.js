import { useEffect, useState } from 'react';
import { getSession } from '../lib/session';
import SiteHeader from '../components/SiteHeader';
import { useLanguage } from '../lib/i18n';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  return { props: { user: session.user } };
}

export default function Community({ user }) {
  const { tx, lang } = useLanguage();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const [isError, setIsError] = useState(false);
  const [loading, setLoading] = useState(true);
  const locale = lang === 'ar' ? 'ar-EG' : 'en-US';

  async function refresh() {
    const response = await fetch('/api/experience');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load community data.');
    setData(result);
  }
  useEffect(() => { refresh().catch((error) => { setStatus(error.message); setIsError(true); }).finally(() => setLoading(false)); }, []);

  async function act(payload, success) {
    setBusy(`${payload.action}:${payload.guildId || payload.eventId || ''}`);
    setStatus(''); setIsError(false);
    try {
      const response = await fetch('/api/experience', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'The community action failed.');
      await refresh(); setStatus(tx(success));
    } catch (error) { setStatus(tx(error.message)); setIsError(true); }
    finally { setBusy(''); }
  }

  const servers = data?.core?.serverCommunity || [];
  const events = data?.platform?.events || [];
  const upcoming = events.filter((event) => event.status === 'upcoming' || Number(event.startsAt) + 4 * 3600000 >= Date.now());

  return (
    <div className="shell">
      <SiteHeader user={user} active="community-hub" />
      <p className="kicker">{tx('CROSSOVER COMMUNITY')}</p>
      <h1>🌐 {tx('Crossover Community')}</h1>
      <p className="lede">{tx('Server achievements, verified event attendance, recurring meetups and a transparent community health score.')}</p>
      {status && <div className={`banner ${isError ? 'error' : 'info'}`} role="status">{status}</div>}
      {loading && <div className="panel empty">{tx('Loading community data…')}</div>}

      <section className="home-section">
        <div className="section-heading"><div><h2>🏆 {tx('Server Health Score')}</h2><p className="lede">{tx('A community engagement and Crossover operations indicator, not Discord service uptime.')}</p></div><span className="section-count">{servers.length}</span></div>
        {servers.length === 0 ? <div className="panel empty">{tx('No shared Crossover servers are available on this account.')}</div> : <div className="server-grid">
          {servers.map((server) => <article className="panel community-server" key={server.id}>
            <div className="section-heading"><div><h3>{server.name}</h3><span className="hint">{tx(server.health?.label || 'Needs activity')}</span></div><strong className="health-score">{server.health?.score ?? 0}<small>/100</small></strong></div>
            <div className="level-track"><span style={{ width: `${server.health?.score ?? 0}%` }} /></div>
            <div className="health-breakdown" aria-label={tx('Health score breakdown')}>
              <span>{tx('Bot uptime')} <b>{server.health?.factors?.uptime ?? 0}/40</b></span>
              <span>{tx('Activity')} <b>{server.health?.factors?.activity ?? 0}/30</b></span>
              <span>{tx('Community')} <b>{server.health?.factors?.community ?? 0}/20</b></span>
              <span>{tx('Data integrity')} <b>{server.health?.factors?.data ?? 0}/10</b></span>
            </div>
            <div className="community-metrics"><span>{server.gameCount} {tx('Games · 7 days')}</span><span>{server.hostedEvents} {tx('Hosted events')}</span><span>{server.checkins} {tx('Check-ins')}</span></div>
            <div className="feature-tags">{(server.achievements || []).map((achievement) => <span key={achievement.id} title={tx(achievement.description)}>🏅 {tx(achievement.title)}</span>)}</div>
            {server.canManage && <button type="button" className="btn secondary" disabled={Boolean(busy)} onClick={() => act({ action: 'community.evaluate', guildId: server.id }, 'Server achievements updated.')}>{tx('Recalculate achievements')}</button>}
          </article>)}
        </div>}
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>📅 {tx('Event Check-in')}</h2><p className="lede">{tx('RSVP to an event first. Check-in opens one hour before each session and closes four hours after it starts.')}</p></div><a className="btn secondary" href="/events">{tx('Manage events')} →</a></div>
        {upcoming.length === 0 ? <div className="panel empty">{tx('No upcoming community events.')}</div> : <div className="engine-grid">
          {upcoming.slice(0, 20).map((event) => {
            const sessions = event.occurrences || [{ at: event.startsAt, checkedInCount: event.checkedInCount || 0, checkedInByYou: event.checkedInByYou }];
            return <article className="panel" key={event.id}>
              <div className="feature-row"><span className="event-category">{tx(event.category || 'Community')}</span><span className="event-scope">{event.scope === 'global' ? tx('Global') : event.guildName || tx('Local')}</span></div>
              <h3>{event.name}</h3><p className="hint">{new Date(event.startsAt).toLocaleString(locale)} · {event.attendeeCount} {tx('attending')}</p>
              {event.recurrence && <p className="hint">🔁 {tx(event.recurrence.frequency === 'weekly' ? 'Weekly' : 'Monthly')} · {event.recurrence.count} {tx('sessions')}</p>}
              <p className="hint">{event.attendees?.some((person) => person.isYou) ? tx('You are registered for this event.') : tx('RSVP on the Events page to unlock check-in.')}</p>
              <div className="occurrence-list">{sessions.map((session) => {
                const now = Date.now(); const canCheckIn = now >= session.at - 3600000 && now <= session.at + 14400000;
                return <div className="occurrence-row" key={`${event.id}-${session.at}`}>
                  <span>{new Date(session.at).toLocaleString(locale)}</span><span className="hint">{session.checkedInCount} {tx('checked in')}</span>
                  {session.checkedInByYou ? <span className="status-pill online">{tx('Checked in')}</span> : <button className="btn secondary" type="button" disabled={Boolean(busy) || !canCheckIn || !event.attendees?.some((person) => person.isYou)} onClick={() => act({ action: 'event.checkin', eventId: event.id, occurrenceAt: session.at }, 'Your attendance was checked in.')}>{tx('Check in')}</button>}
                </div>;
              })}</div>
            </article>;
          })}
        </div>}
      </section>
      <style jsx>{`.community-server{min-width:0}.health-score{font-size:32px}.health-score small{font-size:12px;color:var(--muted)}.health-breakdown{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 12px;margin-top:10px;color:var(--muted);font-size:12px}.health-breakdown span{display:flex;justify-content:space-between;gap:8px}.health-breakdown b{color:var(--text);font-variant-numeric:tabular-nums}.community-metrics{display:flex;gap:10px;flex-wrap:wrap;color:var(--muted);font-size:12px;margin:14px 0}.occurrence-list{display:grid;gap:8px;margin-top:12px}.occurrence-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px;border:1px solid var(--border);border-radius:10px}.occurrence-row>span:first-child{font-size:13px;font-weight:700}`}</style>
    </div>
  );
}
