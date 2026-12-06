import { useState } from 'react';
import { getSession } from '../lib/session';
import { isOwner } from '../lib/owner';
import { getPlatformSnapshot } from '../lib/platform';
import SiteHeader from '../components/SiteHeader';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  try {
    const data = await getPlatformSnapshot(session.user.id);
    return { props: { user: session.user, owner: isOwner(session), events: data.events || [] } };
  } catch (err) {
    console.error('Events page load failed:', err.message);
    return { props: { user: session.user, owner: isOwner(session), events: [], loadError: true } };
  }
}


export default function Events({ user, owner, events: initialEvents, loadError }) {
  const [events, setEvents] = useState(initialEvents || []);
  const [form, setForm] = useState({ name: '', description: '', category: 'gaming', startsAt: '', maxAttendees: 50, location: 'Crossover Discord' });
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const response = await fetch('/api/platform');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not refresh event data.');
    setEvents(data.events || []);
  }

  async function act(payload) {
    setBusy(true);
    setStatus('');
    try {
      const response = await fetch('/api/platform', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'The event action failed.');
      await refresh();
      setStatus('Event updated successfully.');
      return data;
    } catch (err) {
      setStatus(err.message);
      return null;
    } finally { setBusy(false); }
  }

  function create(event) {
    event.preventDefault();
    const startsAt = new Date(form.startsAt).getTime();
    act({ ...form, startsAt, action: 'event.create' }).then((result) => {
      if (result?.event) setForm((current) => ({ ...current, name: '', description: '' }));
    });
  }

  const upcoming = events.filter((event) => event.status === 'upcoming');
  const past = events.filter((event) => event.status !== 'upcoming');

  return (
    <div className="shell">
      <SiteHeader user={user} active="events" />
      <p className="kicker">CROSSOVER COMMUNITY</p>
      <h1>📅 Events</h1>
      <p className="lede">Create community meetups, game nights and cross-server events. Players can RSVP from the website while the bot continues to run on its dedicated host.</p>
      {loadError && <div className="banner error">Events could not be loaded. Check the shared Redis connection.</div>}
      {status && <div className="banner info" role="status">{status}</div>}

      <section className="panel event-create" style={{ marginTop: 22 }}>
        <h2>Create a community event</h2>
        <form onSubmit={create} className="event-form">
          <label>Event name<input required minLength={3} maxLength={70} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Crossover Friday Game Night" /></label>
          <label>Description<textarea rows={3} maxLength={400} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Tell players what to expect…" /></label>
          <div className="event-form-grid">
            <label>Category<select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}><option value="gaming">Gaming</option><option value="community">Community</option><option value="tournament">Tournament</option></select></label>
            <label>Start time<input type="datetime-local" required value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} /></label>
            <label>Maximum attendees<input type="number" min="2" max="250" value={form.maxAttendees} onChange={(e) => setForm({ ...form, maxAttendees: Number(e.target.value) })} /></label>
            <label>Location / room<input maxLength={100} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></label>
          </div>
          <button className="btn glow" disabled={busy || form.name.trim().length < 3 || !form.startsAt}>Publish event</button>
        </form>
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>Upcoming events</h2><p className="lede">Register to reserve a place. Hosts can cancel an event before it begins.</p></div><span className="section-count">{upcoming.length}</span></div>
        {upcoming.length === 0 ? <div className="panel empty">There are no upcoming events. Create the first one.</div> : <div className="engine-grid">{upcoming.map((event) => {
          const attending = (event.attendees || []).some((attendee) => attendee.isYou);
          const host = Boolean(event.isHost);
          const canManage = owner || host;
          const full = event.attendeeCount >= event.maxAttendees;
          return <article className="panel event-card" key={event.id}>
            <div className="event-top"><span className="event-category">{event.category}</span><span className="event-count">👥 {event.attendeeCount}/{event.maxAttendees}</span></div>
            <h3>{event.name}</h3>
            <p className="lede">{event.description || 'A Crossover community event.'}</p>
            <div className="event-details"><span>🗓️ {new Date(event.startsAt).toLocaleString()}</span><span>📍 {event.location}</span></div>
            <p className="hint">Hosted by {event.createdByName || 'Crossover player'}</p>
            <div className="event-actions">
              <button className={attending ? 'btn secondary' : 'btn glow'} disabled={busy || (!attending && full)} onClick={() => act({ action: 'event.rsvp', id: event.id, mode: attending ? 'leave' : 'join' })}>{attending ? 'Cancel RSVP' : full ? 'Event full' : 'Join event'}</button>
              {canManage && <button className="btn secondary" disabled={busy} onClick={() => { if (window.confirm('Cancel this event?')) act({ action: 'event.cancel', id: event.id }); }}>Cancel event</button>}
            </div>
          </article>;
        })}</div>}
      </section>

      {past.length > 0 && <section className="home-section"><div className="section-heading"><h2>Past & cancelled</h2><span className="section-count">{past.length}</span></div><div className="engine-grid">{past.slice(0, 12).map((event) => <article className="panel event-card event-past" key={event.id}><span className="event-category">{event.status}</span><h3>{event.name}</h3><p className="hint">{new Date(event.startsAt).toLocaleString()} · {event.attendeeCount} registered</p></article>)}</div></section>}

      <style jsx>{`
        .event-form{display:grid;gap:14px;max-width:900px}.event-form label{display:grid;gap:7px;font-weight:600}.event-form input,.event-form select,.event-form textarea{width:100%;padding:12px 14px;background:var(--surface);border:1px solid var(--border);border-radius:10px;color:var(--text);font:inherit}.event-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.event-card{display:flex;flex-direction:column;gap:10px}.event-card h3{margin:0}.event-top,.event-details,.event-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.event-category{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--accent);font-weight:800}.event-count,.event-details{font-size:13px;color:var(--muted)}.event-actions{justify-content:flex-start;margin-top:auto}.event-past{opacity:.78}@media(max-width:640px){.event-form-grid{grid-template-columns:1fr}.event-actions{display:grid}.event-actions button{width:100%}}
      `}</style>
    </div>
  );
}
