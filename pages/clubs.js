import { getSession } from '../lib/session';
import { getPlatformSnapshot } from '../lib/platform';
import SiteHeader from '../components/SiteHeader';
import { useState } from 'react';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  try { const data = await getPlatformSnapshot(session.user.id); return { props: { user: session.user, clubs: data.clubs } }; }
  catch { return { props: { user: session.user, clubs: [], loadError: true } }; }
}

export default function Clubs({ user, clubs: initial, loadError }) {
  const [clubs, setClubs] = useState(initial || []);
  const [form, setForm] = useState({ name: '', tag: '', description: '' });
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  async function act(body) {
    setBusy(true); setStatus('');
    try {
      const res = await fetch('/api/platform', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || 'Action failed.');
      const fresh = await fetch('/api/platform').then((r) => r.json());
      setClubs(fresh.clubs || []); setStatus('Your club data has been updated.');
    } catch (err) { setStatus(err.message); }
    finally { setBusy(false); }
  }
  return (
    <div className="shell">
      <SiteHeader user={user} active="clubs" />
      <p className="kicker">COMMUNITY & TEAM PLAY</p><h1>🛡️ Crossover Clubs</h1>
      <p className="lede">Create a team, build a shared identity, recruit across servers and prepare for future club-versus-club competition.</p>
      {loadError && <div className="banner error">Club data could not be loaded.</div>}
      {status && <div className="banner info" role="status">{status}</div>}
      <section className="panel" style={{ marginTop: 22 }}>
        <h2>Create a club</h2>
        <form className="club-form" onSubmit={(e) => { e.preventDefault(); act({ action: 'club.create', ...form }); }}>
          <label>Club name<input required minLength={3} maxLength={40} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Crossover Legends" /></label>
          <div className="club-form-grid">
            <label>Club tag<input required minLength={2} maxLength={5} value={form.tag} onChange={(e) => setForm({ ...form, tag: e.target.value.toUpperCase() })} placeholder="CXL" /></label>
            <label>Description<input maxLength={180} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="A team for competitive players" /></label>
          </div>
          <button className="btn glow" disabled={busy}>Create club</button>
        </form>
      </section>
      <section className="home-section">
        <div className="section-heading"><div><h2>Discover clubs</h2><p className="lede">Open clubs can accept new members until they reach their member limit.</p></div><span className="section-count">{clubs.length}</span></div>
        {clubs.length === 0 ? <div className="panel empty">No clubs have been created yet.</div> : <div className="engine-grid">{clubs.map((club) => {
          const member = Boolean(club.isMember);
          const isOwner = Boolean(club.isOwner);
          return <article className="panel club-card" key={club.id}>
            <div className="club-emblem">{club.tag}</div>
            <div className="club-main"><h3>{club.name}</h3><p className="lede">{club.description || 'A Crossover community club.'}</p><div className="club-meta"><span>👥 {club.memberCount}/{club.maxMembers}</span><span>🏅 {club.rating || 1000} Team Rating</span></div><small>Created by {club.ownerName}</small></div>
            <div className="club-actions">{member ? <button className="btn secondary" disabled={busy || isOwner} onClick={() => act({ action: 'club.leave', id: club.id })}>{isOwner ? 'Club owner' : 'Leave club'}</button> : <button className="btn glow" disabled={busy || club.memberCount >= club.maxMembers} onClick={() => act({ action: 'club.join', id: club.id })}>Join club</button>}</div>
          </article>;
        })}</div>}
      </section>
      <style jsx>{`
        .club-form{display:grid;gap:14px;max-width:800px}.club-form label{display:grid;gap:7px;font-weight:600}.club-form input{padding:12px 14px;background:var(--surface);border:1px solid var(--border);border-radius:10px;color:var(--text);font:inherit}.club-form-grid{display:grid;grid-template-columns:180px 1fr;gap:12px}.club-card{display:flex;gap:16px;align-items:flex-start}.club-emblem{width:62px;height:62px;flex:0 0 62px;display:grid;place-items:center;border-radius:18px;background:var(--accent-soft);border:1px solid var(--accent);font-weight:900;letter-spacing:.08em}.club-main{min-width:0;flex:1}.club-main h3{margin:0 0 7px}.club-meta{display:flex;gap:14px;flex-wrap:wrap;margin:12px 0;color:var(--muted);font-size:13px}.club-main small{color:var(--muted)}.club-actions{align-self:center}@media(max-width:600px){.club-form-grid{grid-template-columns:1fr}.club-card{flex-wrap:wrap}.club-actions{width:100%}}
      `}</style>
    </div>
  );
}
