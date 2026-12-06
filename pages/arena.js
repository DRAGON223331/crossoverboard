import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { getSession } from '../lib/session';
import SiteHeader from '../components/SiteHeader';
import { useLanguage } from '../lib/i18n';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  return { props: { user: session.user } };
}

export default function Arena({ user }) {
  const { tx, lang } = useLanguage();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState(false);
  const [warForm, setWarForm] = useState({ name: '', challengerGuildId: '', opponentGuildId: '', game: 'xo', scheduledAt: '' });
  const [scores, setScores] = useState({});
  const [winners, setWinners] = useState({});

  const refresh = async () => {
    const response = await fetch('/api/experience');
    const fresh = await response.json();
    if (!response.ok) throw new Error(fresh.error || 'Could not load Crossover Arena.');
    setData(fresh);
    setError(false);
    return fresh;
  };

  useEffect(() => {
    refresh().catch((e) => { setError(true); setStatus(e.message); }).finally(() => setLoading(false));
  }, []);

  const guilds = data?.guilds || [];
  const manageable = guilds.filter((g) => g.canManage);
  const opponents = guilds.filter((g) => g.id !== warForm.challengerGuildId);
  const tournaments = data?.platform?.tournaments || [];
  const queueCounts = data?.platform?.operations?.queueCounts || {};
  const refereeMap = useMemo(() => Object.fromEntries((data?.core?.referee || []).map((r) => [`${r.tournamentId}:${r.matchId}`, r])), [data]);

  async function act(payload, key = payload.action) {
    setBusy(key); setStatus('');
    try {
      const response = await fetch('/api/experience', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Action failed.');
      await refresh();
      setStatus(tx('Action completed successfully.'));
      return result;
    } catch (e) {
      setStatus(tx(e.message)); setError(true); return null;
    } finally { setBusy(''); }
  }

  async function createWar(event) {
    event.preventDefault();
    const result = await act({ ...warForm, scheduledAt: warForm.scheduledAt ? new Date(warForm.scheduledAt).getTime() : 0, action: 'war.create' });
    if (result) setWarForm((old) => ({ ...old, name: '', scheduledAt: '' }));
  }

  function submitScore(war) {
    const own = scores[war.id] || {};
    act({ action: 'war.propose', id: war.id, guildId: war.actionGuildId, forScore: own.forScore, againstScore: own.againstScore });
  }

  function playerName(tournament, publicId) {
    return tournament.participants?.find((p) => p.publicId === publicId)?.username || tx('Unknown player');
  }

  return (
    <div className="shell">
      <SiteHeader user={user} active="arena" />
      <p className="kicker">{tx('CROSSOVER ARENA')}</p>
      <h1>⚔️ {tx('Crossover Arena')}</h1>
      <p className="lede">{tx('Competitive play across Crossover servers: verified tournament results, server-versus-server challenges and adaptive Ranked matchmaking.')}</p>
      {status && <div className={`banner ${error ? 'error' : 'info'}`} role="status">{status}</div>}
      {loading && <div className="panel empty">{tx('Loading Crossover Arena…')}</div>}
      {!loading && error && <div className="banner error">{tx('Arena data could not be loaded.')}</div>}

      <section className="home-section">
        <div className="section-heading"><div><h2>🎯 {tx('Smart Matchmaking')}</h2><p className="lede">{tx('Ranked searches widen their skill range as players wait, while keeping each game rating separate.')}</p></div><span className="section-count">{tx('LIVE QUEUES')}</span></div>
        <div className="stats-row" style={{ flexWrap: 'wrap' }}>
          {['xo', 'connect4'].map((game) => <div className="stat-box" key={game} style={{ flex: '1 1 190px' }}><div className="stat-icon">{game === 'xo' ? '⭕❌' : '🔴🟡'}</div><div className="stat-num">{queueCounts[game] ?? 0}</div><div className="stat-label">{tx(game === 'xo' ? 'Tic Tac Toe' : 'Connect 4')} · {tx('players searching')}</div></div>)}
        </div>
        <div className="panel" style={{ marginTop: 14 }}>
          <div className="feature-row"><div><strong>{tx('Adaptive rating search')}</strong><p className="hint">{tx('The bot begins with close MMR opponents and gradually expands the allowed rating gap while a player waits. Stale queue entries are removed automatically.')}</p></div><span className="status-pill online">{tx('ENABLED')}</span></div>
          <p className="hint">{tx('Join from Discord with')} <code>!ranked xo</code> {tx('or')} <code>!ranked connect4</code>. {tx('Cancel with')} <code>!ranked leave</code>.</p>
          <Link href="/ranked" className="btn secondary">{tx('Open Ranked profile and leaderboard')} →</Link>
        </div>
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>🏆 {tx('Automated Tournament Referee')}</h2><p className="lede">{tx('Players submit match outcomes and the opponent confirms them. Disputed results are sent to the tournament organizer for review.')}</p></div><Link href="/tournaments" className="btn secondary">{tx('Manage tournaments')} →</Link></div>
        {tournaments.length === 0 ? <div className="panel empty">{tx('No tournaments are available right now.')}</div> : <div className="engine-grid">
          {tournaments.slice(0, 8).map((tournament) => <article className="panel" key={tournament.id}>
            <div className="feature-row"><span className="event-category">{tx(tournament.status || 'registration')}</span><span className="event-scope">{tournament.scope === 'global' ? tx('Global') : tournament.guildName || tx('Local')}</span></div>
            <h3>{tournament.name}</h3>
            <p className="hint">{tx(tournament.game === 'xo' ? 'Tic Tac Toe' : 'Connect 4')} · {tournament.participantCount} {tx('players registered')}</p>
            {(tournament.bracket || []).map((round) => <div className="referee-round" key={`${tournament.id}-${round.number}`}>
              <strong>{tx(round.name || `Round ${round.number}`)}</strong>
              {round.matches.map((match) => {
                const a = tournament.participants?.find((p) => p.publicId === match.playerA);
                const b = tournament.participants?.find((p) => p.publicId === match.playerB);
                const isPlayer = Boolean(a?.isYou || b?.isYou);
                const ref = refereeMap[`${tournament.id}:${match.id}`];
                const waiting = ref?.status === 'awaiting_confirmation';
                const disputed = ref?.status === 'disputed';
                const myChoice = winners[`${tournament.id}:${match.id}`] || ref?.reportedWinnerPublicId || match.playerA || '';
                const canResolve = tournament.canManage && disputed;
                const canRespond = isPlayer && !disputed && (!waiting || !ref?.isSubmitter);
                return <div className="referee-match" key={match.id}>
                  <div className="match-pair"><span>{a?.username || (match.playerA ? tx('Player') : '—')}</span><b>VS</b><span>{b?.username || (match.playerB ? tx('Player') : '—')}</span></div>
                  <div className="match-result">{match.status === 'completed' ? `${tx('Winner:')} ${playerName(tournament, match.winnerId)}` : waiting ? tx('Waiting for the other player to confirm') : disputed ? tx('Disputed — organizer review required') : tx('Awaiting match result')}</div>
                  {disputed && ref?.disputedWinnerPublicId && <p className="hint">{tx('Disputed claim:')} {playerName(tournament, ref.disputedWinnerPublicId)}</p>}
                  {match.status === 'pending' && canRespond && <div className="inline-actions">
                    <select aria-label={tx('Select winner')} value={myChoice} onChange={(e) => setWinners((old) => ({ ...old, [`${tournament.id}:${match.id}`]: e.target.value }))}>
                      {[a, b].filter(Boolean).map((p) => <option key={p.publicId} value={p.publicId}>{p.username}</option>)}
                    </select>
                    <button className="btn small glow" disabled={busy === 'referee.submit'} onClick={() => act({ action: 'referee.submit', tournamentId: tournament.id, matchId: match.id, winnerId: myChoice })}>{waiting ? tx('Confirm result') : tx('Submit result')}</button>
                    {waiting && <button className="btn small secondary" disabled={busy === 'referee.dispute'} onClick={() => act({ action: 'referee.dispute', tournamentId: tournament.id, matchId: match.id })}>{tx('Dispute')}</button>}
                  </div>}
                  {match.status === 'pending' && waiting && ref?.isSubmitter && <p className="hint">{tx('Waiting for the other player to confirm')}</p>}
                  {match.status === 'pending' && canResolve && <div className="inline-actions">
                    <select aria-label={tx('Organizer winner decision')} value={myChoice} onChange={(e) => setWinners((old) => ({ ...old, [`${tournament.id}:${match.id}`]: e.target.value }))}>
                      {[a, b].filter(Boolean).map((p) => <option key={p.publicId} value={p.publicId}>{p.username}</option>)}
                    </select>
                    <button className="btn small glow" onClick={() => act({ action: 'referee.resolve', tournamentId: tournament.id, matchId: match.id, winnerId: myChoice })}>{tx('Resolve dispute')}</button>
                  </div>}
                  {match.status === 'pending' && !isPlayer && !canResolve && <p className="hint">{tx('Only match participants can submit the result.')}</p>}
                </div>;
              })}
            </div>)}
            {tournament.status === 'registration' && <p className="hint">{tx('Registration is open. The organizer can start the bracket from the tournament page.')}</p>}
          </article>)}
        </div>}
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>🛡️ {tx('Server Wars')}</h2><p className="lede">{tx('Challenge another Crossover server. Both server managers must agree on the final score before a war is marked complete.')}</p></div><span className="section-count">{(data?.core?.wars || []).length}</span></div>
        <div className="panel" style={{ marginBottom: 16 }}>
          <h3>{tx('Create a server challenge')}</h3>
          {manageable.length < 1 || guilds.length < 2 ? <p className="hint">{tx('You need Crossover installed in two servers, and Manage Server permission in the server issuing the challenge.')}</p> : <form className="experience-form" onSubmit={createWar}>
            <label>{tx('Challenge name')}<input value={warForm.name} maxLength={60} onChange={(e) => setWarForm({ ...warForm, name: e.target.value })} placeholder={tx('Friday Server Clash')} /></label>
            <label>{tx('Your server')}<select required value={warForm.challengerGuildId} onChange={(e) => setWarForm({ ...warForm, challengerGuildId: e.target.value, opponentGuildId: '' })}><option value="">{tx('Choose your server')}</option>{manageable.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
            <label>{tx('Opponent server')}<select required value={warForm.opponentGuildId} onChange={(e) => setWarForm({ ...warForm, opponentGuildId: e.target.value })}><option value="">{tx('Choose an opponent')}</option>{opponents.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
            <label>{tx('Game')}<select value={warForm.game} onChange={(e) => setWarForm({ ...warForm, game: e.target.value })}><option value="xo">{tx('Tic Tac Toe')}</option><option value="connect4">{tx('Connect 4')}</option><option value="rps">{tx('Rock Paper Scissors')}</option><option value="trivia">{tx('Trivia')}</option></select></label>
            <label>{tx('Scheduled date (optional)')}<input type="datetime-local" value={warForm.scheduledAt} onChange={(e) => setWarForm({ ...warForm, scheduledAt: e.target.value })} /></label>
            <button className="btn glow" disabled={Boolean(busy)}>{tx('Send server challenge')}</button>
          </form>}
        </div>
        {(data?.core?.wars || []).length === 0 ? <div className="panel empty">{tx('No server wars yet. Create the first challenge.')}</div> : <div className="engine-grid">{data.core.wars.map((war) => <article className="panel war-card" key={war.id}>
          <div className="feature-row"><span className="event-category">{tx(war.status)}</span><span className="event-scope">{tx(war.game === 'xo' ? 'Tic Tac Toe' : war.game === 'connect4' ? 'Connect 4' : war.game)}</span></div>
          <h3>{war.name}</h3><div className="war-sides"><strong>{war.challengerName}</strong><b>VS</b><strong>{war.opponentName}</strong></div>
          {war.score && <p className="war-score">{war.score.challenger} : {war.score.opponent}</p>}
          {war.canAccept && <button className="btn glow" disabled={Boolean(busy)} onClick={() => act({ action: 'war.accept', id: war.id, guildId: war.actionGuildId })}>{tx('Accept challenge')}</button>}
          {['active', 'disputed'].includes(war.status) && war.canManage && <div className="score-form">
            <p className="hint">{tx('Submit your server score. The other manager must submit the matching inverse score.')}</p>
            <div className="inline-actions"><input type="number" min="0" max="999" aria-label={tx('Your score')} value={scores[war.id]?.forScore ?? ''} onChange={(e) => setScores((old) => ({ ...old, [war.id]: { ...old[war.id], forScore: e.target.value } }))} placeholder={tx('Your score')} /><input type="number" min="0" max="999" aria-label={tx('Opponent score')} value={scores[war.id]?.againstScore ?? ''} onChange={(e) => setScores((old) => ({ ...old, [war.id]: { ...old[war.id], againstScore: e.target.value } }))} placeholder={tx('Opponent score')} /><button className="btn small glow" disabled={scores[war.id]?.forScore === '' || scores[war.id]?.againstScore === '' || !scores[war.id]} onClick={() => submitScore(war)}>{tx('Submit score')}</button></div>
          </div>}
          {war.status === 'disputed' && <p className="hint">{tx('The submitted scores do not match. Both server managers must submit a corrected score.')}</p>}
        </article>)}</div>}
      </section>

      <style jsx>{`
        .feature-row{display:flex;align-items:center;justify-content:space-between;gap:12px}.referee-round{margin-top:16px;padding-top:12px;border-top:1px solid var(--border)}.referee-round>strong{display:block;margin-bottom:10px}.referee-match{padding:12px;border:1px solid var(--border);border-radius:12px;margin-top:8px;background:var(--surface)}.match-pair,.war-sides{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:10px;text-align:center}.match-pair span,.war-sides strong{font-size:13px;overflow-wrap:anywhere}.match-pair b,.war-sides b{color:var(--accent);font-size:11px}.match-result{margin:8px 0;color:var(--muted);font-size:12px}.inline-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px}.inline-actions select,.inline-actions input{min-width:120px;flex:1;padding:9px 10px;background:var(--surface);border:1px solid var(--border);border-radius:9px;color:var(--text);font:inherit}.experience-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.experience-form label{display:grid;gap:6px;font-size:13px;font-weight:650}.experience-form input,.experience-form select{width:100%;padding:11px 12px;border:1px solid var(--border);border-radius:10px;background:var(--surface);color:var(--text);font:inherit}.experience-form button{align-self:end}.war-card{display:flex;flex-direction:column;gap:12px}.war-sides{padding:13px;background:var(--surface);border-radius:12px}.war-score{font-size:28px;font-weight:900;text-align:center;margin:0}.score-form{margin-top:auto}.btn.small{padding:8px 11px;font-size:12px}@media(max-width:620px){.experience-form{grid-template-columns:1fr}.inline-actions{display:grid;grid-template-columns:1fr}.inline-actions>*{width:100%}}
      `}</style>
    </div>
  );
}
