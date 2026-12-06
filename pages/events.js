import { useMemo, useState } from 'react';
import { getSession } from '../lib/session';
import { isOwner } from '../lib/owner';
import { getPlatformSnapshot } from '../lib/platform';
import { fetchMutualGuilds, fetchUserGuilds, guildIconUrl } from '../lib/discord';
import SiteHeader from '../components/SiteHeader';
import { useLanguage } from '../lib/i18n';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  const owner = isOwner(session);
  let guilds = [];
  let memberGuildIds = [];
  let manageableGuildIds = [];
  let guildListError = false;
  try {
    const [mutual, memberships] = await Promise.all([
      fetchMutualGuilds(session.accessToken),
      fetchUserGuilds(session.accessToken),
    ]);
    guilds = mutual.map((guild) => ({
      id: String(guild.id), name: String(guild.name || 'Discord server'), icon: guildIconUrl(guild),
    }));
    manageableGuildIds = mutual.filter((guild) => guild.canManage).map((guild) => String(guild.id));
    memberGuildIds = memberships.map((guild) => String(guild.id));
  } catch (error) {
    console.error('Could not load event server choices:', error.message);
    guildListError = true;
  }
  try {
    const data = await getPlatformSnapshot(session.user.id, {
      visibleGuildIds: memberGuildIds,
      manageableGuildIds,
      isBotOwner: owner,
      eventCooldownGuildIds: guilds.map((guild) => guild.id),
      includeAllGuildEvents: owner,
    });
    return { props: {
      user: session.user, owner, events: data.events || [], guilds,
      cooldowns: data.eventCooldowns || {}, loadError: false, guildListError,
    } };
  } catch (error) {
    console.error('Events page load failed:', error.message);
    return { props: {
      user: session.user, owner, events: [], guilds, cooldowns: {},
      loadError: true, guildListError,
    } };
  }
}

export default function Events({ user, owner, events: initialEvents, guilds = [], cooldowns: initialCooldowns = {}, loadError, guildListError }) {
  const { tx, lang } = useLanguage();
  const [events, setEvents] = useState(initialEvents || []);
  const [cooldowns, setCooldowns] = useState(initialCooldowns || {});
  const [form, setForm] = useState({
    scope: 'guild', guildId: guilds[0]?.id || '', name: '', description: '',
    category: 'gaming', startsAt: '', maxAttendees: 50, location: 'Crossover Discord',
    repeatFrequency: 'none', repeatCount: 4,
  });
  const [status, setStatus] = useState('');
  const [statusIsError, setStatusIsError] = useState(false);
  const [busy, setBusy] = useState(false);

  const selectedGuild = useMemo(() => guilds.find((guild) => guild.id === form.guildId) || null, [guilds, form.guildId]);
  const selectedCooldown = cooldowns?.[form.guildId] || null;
  const cooldownRemaining = Math.max(0, Number(selectedCooldown?.availableAt || 0) - Date.now());
  const localBlocked = form.scope === 'guild' && (!selectedGuild || cooldownRemaining > 0);

  function formatRemaining(milliseconds) {
    const minutes = Math.max(1, Math.ceil(milliseconds / 60000));
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    if (lang === 'ar') {
      const parts = [];
      if (days) parts.push(`${days} يوم`);
      if (hours) parts.push(`${hours} ساعة`);
      if (mins && parts.length < 2) parts.push(`${mins} دقيقة`);
      return parts.join(' و');
    }
    const parts = [];
    if (days) parts.push(`${days}d`);
    if (hours) parts.push(`${hours}h`);
    if (mins && parts.length < 2) parts.push(`${mins}m`);
    return parts.join(' ');
  }

  async function refresh() {
    const response = await fetch('/api/platform');
    const fresh = await response.json();
    if (!response.ok) throw new Error(fresh.error || 'Could not refresh event data.');
    setEvents(fresh.events || []);
    setCooldowns(fresh.eventCooldowns || {});
  }

  async function act(payload) {
    setBusy(true);
    setStatus('');
    setStatusIsError(false);
    try {
      const response = await fetch('/api/platform', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.retryAt) {
          setCooldowns((old) => ({ ...old, [payload.guildId || form.guildId]: {
            lastCreatedAt: data.retryAt - 7 * 86400000, availableAt: data.retryAt,
          } }));
        }
        throw new Error(data.error || 'The event action failed.');
      }
      await refresh();
      setStatus(payload.action === 'event.create' ? tx('Event published successfully.') : tx('Event updated successfully.'));
      if (payload.action === 'event.create') setForm((current) => ({ ...current, name: '', description: '' }));
      return data;
    } catch (error) {
      setStatus(tx(error.message));
      setStatusIsError(true);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function checkIn(eventId, occurrenceAt) {
    setBusy(true); setStatus(''); setStatusIsError(false);
    try {
      const response = await fetch('/api/experience', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'event.checkin', eventId, occurrenceAt }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not check in to this event.');
      await refresh();
      setStatus(tx('Your attendance was checked in.'));
    } catch (error) { setStatus(tx(error.message)); setStatusIsError(true); }
    finally { setBusy(false); }
  }

  function create(event) {
    event.preventDefault();
    const startsAt = new Date(form.startsAt).getTime();
    act({ ...form, startsAt, repeatCount: Number(form.repeatCount), action: 'event.create' });
  }

  const upcoming = events.filter((event) => event.status === 'upcoming');
  const past = events.filter((event) => event.status !== 'upcoming');

  return (
    <div className="shell">
      <SiteHeader user={user} active="events" />
      <p className="kicker">{tx('CROSSOVER COMMUNITY')}</p>
      <h1>📅 {tx('Events')}</h1>
      <p className="lede">{tx('Create community meetups, game nights and cross-server events. Players can RSVP from the website while the bot continues to run on its dedicated host.')}</p>
      {loadError && <div className="banner error">{tx('Events could not be loaded. Check the shared Redis connection.')}</div>}
      {guildListError && <div className="banner error">{tx('Could not load your Discord server list. Check the Discord connection and reload the page.')}</div>}
      {status && <div className={`banner ${statusIsError ? 'error' : 'info'}`} role="status">{status}</div>}

      <section className="panel event-create" style={{ marginTop: 22 }}>
        <h2>{tx('Create a community event')}</h2>
        {owner && <div className="scope-toggle" role="group" aria-label={tx('Event scope')}>
          <button type="button" className={form.scope === 'guild' ? 'selected' : ''} onClick={() => setForm({ ...form, scope: 'guild' })}>{tx('Local event')}</button>
          <button type="button" className={form.scope === 'global' ? 'selected' : ''} onClick={() => setForm({ ...form, scope: 'global' })}>{tx('Global cross-server event')}</button>
        </div>}
        <p className="hint scope-description">
          {form.scope === 'global'
            ? tx('Only the Crossover bot owner can create global events. Global events have no weekly creation limit.')
            : tx('Local events appear only to members of the selected server. Each server can create one event every 7 days.')}
        </p>
        <form onSubmit={create} className="event-form">
          {form.scope === 'guild' && <label>{tx('Choose a Discord server')}
            <select value={form.guildId} onChange={(event) => setForm({ ...form, guildId: event.target.value })} required disabled={guilds.length === 0}>
              <option value="">{tx('Select a server')}</option>
              {guilds.map((guild) => <option key={guild.id} value={guild.id}>{guild.name}</option>)}
            </select>
          </label>}
          {form.scope === 'guild' && guilds.length === 0 && <div className="banner error">{tx('No mutual servers found. Crossover must be installed in a server you belong to.')}</div>}
          {form.scope === 'guild' && selectedGuild && cooldownRemaining > 0 && <div className="banner warning">{tx('This server can create its next event in ')}<strong>{formatRemaining(cooldownRemaining)}</strong>.</div>}
          {form.scope === 'guild' && selectedGuild && cooldownRemaining === 0 && <p className="hint cooldown-ready">{tx('You can create an event in this server now.')}</p>}
          <label>{tx('Event name')}<input required minLength={3} maxLength={70} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder={lang === 'ar' ? 'ليلة ألعاب Crossover' : 'Crossover Friday Game Night'} /></label>
          <label>{tx('Description')}<textarea rows={3} maxLength={400} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder={tx('Tell players what to expect…')} /></label>
          <div className="event-form-grid">
            <label>{tx('Category')}<select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}><option value="gaming">{tx('Gaming')}</option><option value="community">{tx('Community')}</option><option value="tournament">{tx('Tournament')}</option></select></label>
            <label>{tx('Start time')}<input type="datetime-local" required value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} /></label>
            <label>{tx('Maximum attendees')}<input type="number" min="2" max={form.scope === 'global' ? '1000' : '250'} value={form.maxAttendees} onChange={(event) => setForm({ ...form, maxAttendees: Number(event.target.value) })} /></label>
            <label>{tx('Location / room')}<input maxLength={100} value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} /></label>
            <label>{tx('Recurring schedule')}<select value={form.repeatFrequency} onChange={(event) => setForm({ ...form, repeatFrequency: event.target.value })}><option value="none">{tx('One-time event')}</option><option value="weekly">{tx('Weekly')}</option><option value="monthly">{tx('Monthly')}</option></select></label>
            {form.repeatFrequency !== 'none' && <label>{tx('Number of sessions')}<input type="number" min="2" max="12" value={form.repeatCount} onChange={(event) => setForm({ ...form, repeatCount: Number(event.target.value) })} /></label>}
          </div>
          {form.repeatFrequency !== 'none' && <p className="hint">{tx('This creates a recurring series. Members RSVP once and can check in separately at each scheduled session.')}</p>}
          <button className="btn glow" disabled={busy || form.name.trim().length < 3 || (form.scope === 'guild' && localBlocked) || (form.scope === 'global' && !owner)}>{tx('Publish event')}</button>
        </form>
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>{tx('Upcoming events')}</h2><p className="lede">{tx('Register to reserve a place. Hosts can cancel an event before it begins.')}</p></div><span className="section-count">{upcoming.length}</span></div>
        {upcoming.length === 0 ? <div className="panel empty">{tx('There are no upcoming events. Create the first one.')}</div> : <div className="engine-grid">{upcoming.map((event) => {
          const attending = (event.attendees || []).some((attendee) => attendee.isYou);
          const host = Boolean(event.isHost);
          const canManage = Boolean(owner || event.canManage || host);
          const full = event.attendeeCount >= event.maxAttendees;
          return <article className="panel event-card" key={event.id}>
            <div className="event-top"><span className="event-category">{tx(event.category || 'Gaming')}</span><span className="event-scope">{event.scope === 'guild' ? `🏠 ${event.guildName || tx('Local')}` : `🌍 ${tx('Global')}`}</span><span className="event-count">👥 {event.attendeeCount}/{event.maxAttendees}</span></div>
            <h3>{event.name}</h3>
            <p className="lede">{event.description || tx('A Crossover community event.')}</p>
            <div className="event-details"><span>🗓️ {new Date(event.startsAt).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US')}</span><span>📍 {event.location}</span></div>
            {event.recurrence && <p className="hint">🔁 {tx(event.recurrence.frequency === 'weekly' ? 'Weekly' : 'Monthly')} · {event.recurrence.count} {tx('sessions')}</p>}
            <p className="hint">{tx('Hosted by ')}{event.createdByName || tx('Crossover player')}</p>
            {attending && <div className="event-session-list">{(event.occurrences || [{ at: event.startsAt, checkedInByYou: event.checkedInByYou, checkedInCount: event.checkedInCount }]).map((session) => {
              const now = Date.now(); const open = now >= session.at - 3600000 && now <= session.at + 14400000;
              return <div className="event-session-row" key={`${event.id}-${session.at}`}><span>{new Date(session.at).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US')}</span><span className="hint">{session.checkedInCount || 0} {tx('checked in')}</span>{session.checkedInByYou ? <span className="status-pill online">{tx('Checked in')}</span> : <button className="btn secondary" type="button" disabled={busy || !open} onClick={() => checkIn(event.id, session.at)}>{tx('Check in')}</button>}</div>;
            })}</div>}
            <div className="event-actions">
              <button className={attending ? 'btn secondary' : 'btn glow'} disabled={busy || (!attending && full)} onClick={() => act({ action: 'event.rsvp', id: event.id, mode: attending ? 'leave' : 'join' })}>{attending ? tx('Cancel RSVP') : full ? tx('Event full') : tx('Join event')}</button>
              {canManage && <button className="btn secondary" disabled={busy} onClick={() => { if (window.confirm(tx('Cancel this event?'))) act({ action: 'event.cancel', id: event.id }); }}>{tx('Cancel event')}</button>}
            </div>
          </article>;
        })}</div>}
      </section>

      {past.length > 0 && <section className="home-section"><div className="section-heading"><h2>{tx('Past & cancelled')}</h2><span className="section-count">{past.length}</span></div><div className="engine-grid">{past.slice(0, 12).map((event) => <article className="panel event-card event-past" key={event.id}><span className="event-category">{tx(event.status)}</span><h3>{event.name}</h3><p className="hint">{new Date(event.startsAt).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US')} · {event.attendeeCount} {tx('registered')}</p></article>)}</div></section>}

      <style jsx>{`
        .event-form{display:grid;gap:14px;max-width:900px}.event-form label{display:grid;gap:7px;font-weight:600}.event-form input,.event-form select,.event-form textarea{width:100%;padding:12px 14px;background:var(--surface);border:1px solid var(--border);border-radius:10px;color:var(--text);font:inherit}.event-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.scope-toggle{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0 8px}.scope-toggle button{border:1px solid var(--border);background:var(--surface);color:var(--text);padding:10px 14px;border-radius:10px;cursor:pointer;font:inherit}.scope-toggle button.selected{border-color:var(--accent);background:var(--accent-soft);font-weight:800}.scope-description{margin:8px 0 18px}.cooldown-ready{margin:0;color:var(--success,#22c55e)}.event-card{display:flex;flex-direction:column;gap:10px}.event-card h3{margin:0}.event-top,.event-details,.event-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.event-category{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--accent);font-weight:800}.event-scope{font-size:11px;color:var(--accent);font-weight:700}.event-count,.event-details{font-size:13px;color:var(--muted)}.event-actions{justify-content:flex-start;margin-top:auto}.event-session-list{display:grid;gap:7px}.event-session-row{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;border:1px solid var(--border);border-radius:9px;padding:8px;font-size:12px}.status-pill.online{color:#22c55e}.event-past{opacity:.78}@media(max-width:640px){.event-form-grid{grid-template-columns:1fr}.event-actions{display:grid}.event-actions button{width:100%}}
      `}</style>
    </div>
  );
}
