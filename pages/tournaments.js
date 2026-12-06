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
    return { props: { user: session.user, owner: isOwner(session), tournaments: data.tournaments } };
  } catch {
    return { props: { user: session.user, owner: isOwner(session), tournaments: [], loadError: true } };
  }
}

export default function Tournaments({ user, owner, tournaments: initial, loadError }) {
  const [tournaments, setTournaments] = useState(initial || []);
  const [form, setForm] = useState({ name: '', game: 'xo', maxPlayers: 16, prize: '' });
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const response = await fetch('/api/platform');
    const fresh = await response.json();
    if (!response.ok) throw new Error(fresh.error || 'Could not refresh tournament data.');
    setTournaments(fresh.tournaments || []);
  }

  async function act(body) {
    setBusy(true);
    setStatus('');
    try {
      const res = await fetch('/api/platform', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Action failed.');
      if (data.tournament) setTournaments((old) => old.map((item) => item.id === data.tournament.id ? data.tournament : item));
      await refresh();
      setStatus('Tournament updated successfully.');
    } catch (err) {
      setStatus(err.message);
    } finally {
      setBusy(false);
    }
  }

  function playerName(tournament, id) {
    if (!id) return 'BYE';
    const player = (tournament.participants || []).find((entry) => String(entry.publicId) === String(id));
    return player?.username || (id ? 'Crossover Player' : 'BYE');
  }

  return (
    <div className="shell">
      <SiteHeader user={user} active="tournaments" />
      <p className="kicker">COMPETE TOGETHER</p>
      <h1>🏆 Tournaments</h1>
      <p className="lede">Create cross-server competitions, open registration, generate brackets and record each result. The current release supports host-managed single-elimination events.</p>
      {loadError && <div className="banner error">Tournament data could not be loaded. Check the shared Redis connection.</div>}
      {status && <div className="banner info" role="status">{status}</div>}

      <section className="panel" style={{ marginTop: 22 }}>
        <h2>Create a tournament</h2>
        <p className="lede">Start with Tic Tac Toe or Connect 4. The host records match winners until the champion is determined.</p>
        <form onSubmit={(event) => { event.preventDefault(); act({ action: 'tournament.create', ...form }); }} className="platform-form">
          <label>Tournament name<input value={form.name} maxLength={60} minLength={3} required onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Crossover Weekend Cup" /></label>
          <div className="platform-form-grid">
            <label>Game<select value={form.game} onChange={(event) => setForm({ ...form, game: event.target.value })}><option value="xo">Tic Tac Toe</option><option value="connect4">Connect 4</option></select></label>
            <label>Maximum players<input type="number" min="2" max="64" value={form.maxPlayers} onChange={(event) => setForm({ ...form, maxPlayers: Number(event.target.value) })} /></label>
          </div>
          <label>Prize / reward description<input value={form.prize} maxLength={120} onChange={(event) => setForm({ ...form, prize: event.target.value })} placeholder="Optional cosmetic rewards" /></label>
          <button className="btn glow" disabled={busy || form.name.trim().length < 3}>Create tournament</button>
        </form>
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>Upcoming & active tournaments</h2><p className="lede">Players can register until the host starts the bracket.</p></div><span className="section-count">{tournaments.length}</span></div>
        {tournaments.length === 0 ? <div className="panel empty">No tournaments yet. Create the first Crossover event.</div> : <div className="engine-grid">
          {tournaments.map((tournament) => {
            const joined = (tournament.participants || []).some((player) => player.isYou);
            const canManage = owner || tournament.isCreator;
            return (
              <article key={tournament.id} className="panel tournament-card">
                <div className="tournament-top"><span className="tournament-icon">{tournament.game === 'connect4' ? '🔴🟡' : '⭕❌'}</span><span className={`status-pill status-${tournament.status}`}>{tournament.status}</span></div>
                <h3>{tournament.name}</h3>
                <p className="lede">{tournament.game === 'connect4' ? 'Connect 4' : 'Tic Tac Toe'} · Single elimination</p>
                <div className="tournament-meta"><span>👥 {tournament.participantCount}/{tournament.maxPlayers}</span><span>🗓️ {new Date(tournament.createdAt).toLocaleDateString()}</span></div>
                <p className="hint">Hosted by {tournament.createdByName || 'Crossover player'}</p>
                {tournament.prize && <p className="tournament-prize">🎁 {tournament.prize}</p>}
                {tournament.status === 'completed' && <p className="champion">🏆 Champion: <strong>{playerName(tournament, tournament.winnerId)}</strong></p>}
                <div className="tournament-actions">
                  {tournament.status === 'registration' && <button className="btn glow" disabled={busy || joined || tournament.participantCount >= tournament.maxPlayers} onClick={() => act({ action: 'tournament.join', id: tournament.id })}>{joined ? 'Registered' : 'Join tournament'}</button>}
                  {tournament.status === 'registration' && canManage && <button className="btn secondary" disabled={busy || tournament.participantCount < 2} onClick={() => act({ action: 'tournament.start', id: tournament.id })}>Start bracket</button>}
                </div>
                {tournament.bracket?.length > 0 && <details className="bracket-details" open={tournament.status === 'active'}>
                  <summary>View bracket · {tournament.bracket.length} rounds</summary>
                  <div className="bracket-rounds">
                    {tournament.bracket.map((round) => <section key={round.number} className="bracket-round">
                      <h4>{round.name || `Round ${round.number}`}</h4>
                      {(round.matches || []).map((match) => <div className="bracket-match" key={match.id}>
                        <div className="bracket-player"><span>{playerName(tournament, match.playerA)}</span>{match.winnerId === match.playerA && <b>WINNER</b>}</div>
                        <div className="bracket-player"><span>{playerName(tournament, match.playerB)}</span>{match.winnerId === match.playerB && <b>WINNER</b>}</div>
                        <small>{match.status === 'pending' ? 'Awaiting result' : match.status === 'bye' ? 'Bye · advances automatically' : 'Result recorded'}</small>
                        {canManage && match.status === 'pending' && <div className="winner-actions">
                          <button type="button" className="btn secondary" disabled={busy} onClick={() => act({ action: 'tournament.result', id: tournament.id, matchId: match.id, winnerId: match.playerA })}>Winner: {playerName(tournament, match.playerA)}</button>
                          <button type="button" className="btn secondary" disabled={busy} onClick={() => act({ action: 'tournament.result', id: tournament.id, matchId: match.id, winnerId: match.playerB })}>Winner: {playerName(tournament, match.playerB)}</button>
                        </div>}
                      </div>)}
                    </section>)}
                  </div>
                  {tournament.status === 'active' && <p className="hint">Match execution and result verification are host-managed in this release; results entered here are recorded in the shared bracket.</p>}
                </details>}
              </article>
            );
          })}
        </div>}
      </section>
      <style jsx>{`
        .platform-form{display:grid;gap:14px;max-width:760px}.platform-form label{display:grid;gap:7px;font-weight:600}.platform-form input,.platform-form select{padding:12px 14px;background:var(--surface);border:1px solid var(--border);border-radius:10px;color:var(--text);font:inherit}.platform-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.tournament-card{display:flex;flex-direction:column;gap:10px}.tournament-card h3{margin:0}.tournament-top,.tournament-meta,.tournament-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.tournament-icon{font-size:25px}.status-pill{border:1px solid var(--border);border-radius:999px;padding:4px 9px;font-size:11px;text-transform:uppercase}.status-registration{color:var(--accent)}.status-active{color:#e4b34f}.status-completed{color:var(--muted)}.tournament-prize,.champion{margin:0;color:var(--muted)}.tournament-actions{margin-top:auto;justify-content:flex-start}.bracket-details{border-top:1px solid var(--border);padding-top:10px}.bracket-details summary{cursor:pointer;font-weight:700}.bracket-rounds{display:grid;gap:12px;margin-top:12px}.bracket-round{padding:12px;border:1px solid var(--border);border-radius:12px;background:var(--surface)}.bracket-round h4{margin:0 0 10px}.bracket-match{border:1px solid var(--border);border-radius:9px;padding:10px;margin-top:8px;display:grid;gap:6px}.bracket-player{display:flex;justify-content:space-between;gap:8px}.bracket-player b{color:#22c55e;font-size:10px}.bracket-match small{color:var(--muted)}.winner-actions{display:flex;flex-wrap:wrap;gap:6px}.winner-actions .btn{font-size:12px;padding:7px 10px}@media(max-width:600px){.platform-form-grid{grid-template-columns:1fr}.winner-actions{display:grid}.winner-actions .btn{width:100%}}
      `}</style>
    </div>
  );
}
