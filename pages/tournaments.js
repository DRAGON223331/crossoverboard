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

  let mutualGuilds = [];
  let memberGuildIds = [];
  let manageableGuildIds = [];
  let guildListError = false;
  try {
    const [mutual, memberships] = await Promise.all([
      fetchMutualGuilds(session.accessToken),
      fetchUserGuilds(session.accessToken),
    ]);
    mutualGuilds = mutual.map((guild) => ({
      id: String(guild.id), name: String(guild.name || 'Discord server'), icon: guildIconUrl(guild),
    }));
    manageableGuildIds = mutual.filter((guild) => guild.canManage).map((guild) => String(guild.id));
    memberGuildIds = memberships.map((guild) => String(guild.id));
  } catch (error) {
    console.error('Could not load tournament server choices:', error.message);
    guildListError = true;
  }

  try {
    const owner = isOwner(session);
    const data = await getPlatformSnapshot(session.user.id, {
      visibleGuildIds: memberGuildIds,
      manageableGuildIds,
      isBotOwner: owner,
      cooldownGuildIds: mutualGuilds.map((guild) => guild.id),
      includeAllGuildTournaments: owner,
    });
    return {
      props: {
        user: session.user,
        owner,
        tournaments: data.tournaments || [],
        guilds: mutualGuilds,
        cooldowns: data.tournamentCooldowns || {},
        loadError: false,
        guildListError,
      },
    };
  } catch (error) {
    console.error('Could not load tournament data:', error.message);
    return {
      props: {
        user: session.user, owner: isOwner(session), tournaments: [], guilds: mutualGuilds,
        cooldowns: {}, loadError: true, guildListError,
      },
    };
  }
}

export default function Tournaments({ user, owner, tournaments: initial, guilds = [], cooldowns: initialCooldowns = {}, loadError, guildListError }) {
  const { tx, lang } = useLanguage();
  const [tournaments, setTournaments] = useState(initial || []);
  const [cooldowns, setCooldowns] = useState(initialCooldowns || {});
  const [form, setForm] = useState({
    scope: 'guild', guildId: guilds[0]?.id || '', name: '', game: 'xo', maxPlayers: 16,
  });
  const [status, setStatus] = useState('');
  const [statusIsError, setStatusIsError] = useState(false);
  const [busy, setBusy] = useState(false);

  const selectedGuild = useMemo(() => guilds.find((guild) => guild.id === form.guildId) || null, [guilds, form.guildId]);
  const selectedCooldown = cooldowns?.[form.guildId] || null;
  const now = Date.now();
  const cooldownRemaining = Math.max(0, Number(selectedCooldown?.availableAt || 0) - now);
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
    if (!response.ok) throw new Error(fresh.error || 'Could not refresh tournament data.');
    setTournaments(fresh.tournaments || []);
    setCooldowns(fresh.tournamentCooldowns || {});
  }

  async function act(body) {
    setBusy(true);
    setStatus('');
    setStatusIsError(false);
    try {
      const res = await fetch('/api/platform', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        const message = data.error || 'Action failed.';
        if (data.retryAt) {
          setCooldowns((old) => ({ ...old, [body.guildId || form.guildId]: { lastCreatedAt: data.retryAt - 7 * 86400000, availableAt: data.retryAt } }));
        }
        throw new Error(message);
      }
      await refresh();
      if (body.action === 'tournament.create') setStatus(tx('Tournament created successfully.'));
      else if (body.action === 'tournament.result' && data.prizeAwarded) setStatus(lang === 'ar' ? `تم تسجيل النتيجة ومنح البطل ${data.prizePoints || 10} نقاط.` : `Result recorded. The champion received ${data.prizePoints || 10} Points.`);
      else setStatus(tx('Tournament updated successfully.'));
    } catch (error) {
      setStatus(tx(error.message));
      setStatusIsError(true);
    } finally {
      setBusy(false);
    }
  }

  function playerName(tournament, id) {
    if (!id) return tx('BYE');
    const player = (tournament.participants || []).find((entry) => String(entry.publicId) === String(id));
    return player?.username || tx('Crossover player');
  }

  const visibleTournaments = tournaments || [];

  return (
    <div className="shell">
      <SiteHeader user={user} active="tournaments" />
      <p className="kicker">{tx('COMPETE TOGETHER')}</p>
      <h1>🏆 {tx('Tournaments')}</h1>
      <p className="lede">{tx('Create cross-server competitions, open registration, generate brackets and record each result. The current release supports host-managed single-elimination events.')}</p>
      {loadError && <div className="banner error">{tx('Tournament data could not be loaded. Check the shared Redis connection.')}</div>}
      {guildListError && <div className="banner error">{tx('Could not load your Discord server list. Check the Discord connection and reload the page.')}</div>}
      {form.scope === 'guild' && guilds.length === 0 && <div className="hint">{tx('Only mutual servers where Crossover is installed and you are a member appear here.')} {tx('If a server is missing, invite Crossover to it and sign in again with Discord.')}</div>}
      {status && <div className={`banner ${statusIsError ? 'error' : 'info'}`} role="status">{status}</div>}

      <section className="panel" style={{ marginTop: 22 }}>
        <h2>{tx('Create a tournament')}</h2>
        <p className="lede">{tx('Start with Tic Tac Toe or Connect 4. The host records match winners until the champion is determined.')}</p>

        {owner && <div className="scope-toggle" role="group" aria-label={tx('Tournament scope')}>
          <button type="button" className={form.scope === 'guild' ? 'selected' : ''} onClick={() => setForm({ ...form, scope: 'guild' })}>{tx('Local tournament')}</button>
          <button type="button" className={form.scope === 'global' ? 'selected' : ''} onClick={() => setForm({ ...form, scope: 'global' })}>{tx('Global cross-server tournament')}</button>
        </div>}

        <p className="hint scope-description">
          {form.scope === 'global'
            ? tx('Only the Crossover bot owner can create global tournaments. Global tournaments have no weekly creation limit.')
            : tx('Local tournaments appear only to members of the selected server. A server can create one tournament every 7 days.')}
        </p>

        <form onSubmit={(event) => { event.preventDefault(); act({ action: 'tournament.create', ...form }); }} className="platform-form">
          {form.scope === 'guild' && <label>{tx('Choose a Discord server')}
            <select value={form.guildId} onChange={(event) => setForm({ ...form, guildId: event.target.value })} required disabled={guilds.length === 0}>
              <option value="">{tx('Select a server')}</option>
              {guilds.map((guild) => <option key={guild.id} value={guild.id}>{guild.name}</option>)}
            </select>
          </label>}

          {form.scope === 'guild' && guilds.length === 0 && <div className="banner error">{tx('No mutual servers found. Crossover must be installed in a server you belong to.')}</div>}
          {form.scope === 'guild' && selectedGuild && cooldownRemaining > 0 && <div className="banner warning">{tx('This server can create its next tournament in ')}<strong>{formatRemaining(cooldownRemaining)}</strong>.</div>}
          {form.scope === 'guild' && selectedGuild && cooldownRemaining === 0 && <p className="hint cooldown-ready">{tx('You can create a tournament in this server now.')}</p>}

          <label>{tx('Tournament name')}<input value={form.name} maxLength={60} minLength={3} required onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder={lang === 'ar' ? 'بطولة نهاية الأسبوع' : 'Crossover Weekend Cup'} /></label>
          <div className="platform-form-grid">
            <label>{tx('Game')}<select value={form.game} onChange={(event) => setForm({ ...form, game: event.target.value })}><option value="xo">{tx('Tic Tac Toe')}</option><option value="connect4">{tx('Connect 4')}</option></select></label>
            <label>{tx('Maximum players')}<input type="number" min="2" max={form.scope === 'global' ? '250' : '64'} value={form.maxPlayers} onChange={(event) => setForm({ ...form, maxPlayers: Number(event.target.value) })} /></label>
          </div>
          <div className="fixed-reward"><span>🏆 {tx('First place reward')}</span><strong>{tx('10 Crossover Points')}</strong><small>{tx('The first-place winner receives exactly 10 Crossover Points.')}</small></div>
          <button className="btn glow" disabled={busy || form.name.trim().length < 3 || localBlocked || (form.scope === 'global' && !owner)}>{tx('Create tournament')}</button>
        </form>
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>{tx('Upcoming & active tournaments')}</h2><p className="lede">{tx('Players can register until the host starts the bracket.')}</p></div><span className="section-count">{visibleTournaments.length}</span></div>
        {visibleTournaments.length === 0 ? <div className="panel empty">{tx('No tournaments yet. Create the first Crossover event.')}</div> : <div className="engine-grid">
          {visibleTournaments.map((tournament) => {
            const joined = (tournament.participants || []).some((player) => player.isYou);
            const canManage = owner || tournament.canManage || tournament.isCreator;
            const hostCannotJoin = Boolean(tournament.isCreator);
            return (
              <article key={tournament.id} className="panel tournament-card">
                <div className="tournament-top">
                  <span className="tournament-icon">{tournament.game === 'connect4' ? '🔴🟡' : '⭕❌'}</span>
                  <span className={`status-pill status-${tournament.status}`}>{tx(tournament.status)}</span>
                </div>
                <h3>{tournament.name}</h3>
                <div className="scope-label">{tournament.scope === 'guild' ? `🏠 ${tournament.guildName || tx('Local')}` : `🌍 ${tx('Cross-server')}`}</div>
                <p className="lede">{tx(tournament.game === 'connect4' ? 'Connect 4' : 'Tic Tac Toe')} · {tx('Single elimination')}</p>
                <div className="tournament-meta"><span>👥 {tournament.participantCount}/{tournament.maxPlayers}</span><span>🗓️ {new Date(tournament.createdAt).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US')}</span></div>
                <p className="hint">{tx('Hosted by ')}{tournament.createdByName || tx('Crossover player')}</p>
                <p className="tournament-prize">🎁 {tx('10 Crossover Points')} · {tx('First place reward')}</p>
                {tournament.status === 'completed' && <p className="champion">🏆 {tx('Champion:')} <strong>{playerName(tournament, tournament.winnerId)}</strong>{tournament.prizeAwardedAt ? ` · +${tournament.prizePoints || 10}` : ''}</p>}
                <div className="tournament-actions">
                  {tournament.status === 'registration' && <button className="btn glow" disabled={busy || joined || hostCannotJoin || tournament.participantCount >= tournament.maxPlayers} onClick={() => act({ action: 'tournament.join', id: tournament.id })}>{hostCannotJoin ? tx('The organizer cannot join their own tournament.') : joined ? tx('Registered') : tx('Join tournament')}</button>}
                  {tournament.status === 'registration' && canManage && <button className="btn secondary" disabled={busy || tournament.participantCount < 2} onClick={() => act({ action: 'tournament.start', id: tournament.id })}>{tx('Start bracket')}</button>}
                </div>
                {tournament.bracket?.length > 0 && <details className="bracket-details" open={tournament.status === 'active'}>
                  <summary>{tx('View bracket')} · {tournament.bracket.length} {tx('rounds')}</summary>
                  <div className="bracket-rounds">
                    {tournament.bracket.map((round) => <section key={round.number} className="bracket-round">
                      <h4>{round.name || tx(`Round ${round.number}`)}</h4>
                      {(round.matches || []).map((match) => <div className="bracket-match" key={match.id}>
                        <div className="bracket-player"><span>{playerName(tournament, match.playerA)}</span>{match.winnerId === match.playerA && <b>{tx('WINNER')}</b>}</div>
                        <div className="bracket-player"><span>{playerName(tournament, match.playerB)}</span>{match.winnerId === match.playerB && <b>{tx('WINNER')}</b>}</div>
                        <small>{tx(match.status === 'pending' ? 'Awaiting result' : match.status === 'bye' ? 'Bye · advances automatically' : 'Result recorded')}</small>
                        {canManage && match.status === 'pending' && <div className="winner-actions">
                          <button type="button" className="btn secondary" disabled={busy} onClick={() => act({ action: 'tournament.result', id: tournament.id, matchId: match.id, winnerId: match.playerA })}>{tx('Winner:')} {playerName(tournament, match.playerA)}</button>
                          <button type="button" className="btn secondary" disabled={busy} onClick={() => act({ action: 'tournament.result', id: tournament.id, matchId: match.id, winnerId: match.playerB })}>{tx('Winner:')} {playerName(tournament, match.playerB)}</button>
                        </div>}
                      </div>)}
                    </section>)}
                  </div>
                  {tournament.status === 'active' && <p className="hint">{tx('Match execution and result verification are host-managed in this release; results entered here are recorded in the shared bracket.')}</p>}
                </details>}
              </article>
            );
          })}
        </div>}
      </section>
      <style jsx>{`
        .platform-form{display:grid;gap:14px;max-width:760px}.platform-form label{display:grid;gap:7px;font-weight:600}.platform-form input,.platform-form select{padding:12px 14px;background:var(--surface);border:1px solid var(--border);border-radius:10px;color:var(--text);font:inherit}.platform-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.scope-toggle{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0 8px}.scope-toggle button{border:1px solid var(--border);background:var(--surface);color:var(--text);padding:10px 14px;border-radius:10px;cursor:pointer;font:inherit}.scope-toggle button.selected{border-color:var(--accent);background:var(--accent-soft);font-weight:800}.scope-description{margin:8px 0 18px}.cooldown-ready{margin:0;color:var(--success,#22c55e)}.fixed-reward{display:grid;gap:5px;padding:13px 15px;border:1px solid var(--border);border-radius:12px;background:var(--surface)}.fixed-reward strong{font-size:18px;color:var(--accent)}.fixed-reward small{color:var(--muted)}.tournament-card{display:flex;flex-direction:column;gap:10px}.tournament-card h3{margin:0}.tournament-top,.tournament-meta,.tournament-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.tournament-icon{font-size:25px}.scope-label{font-size:12px;color:var(--accent);font-weight:800}.status-pill{border:1px solid var(--border);border-radius:999px;padding:4px 9px;font-size:11px;text-transform:uppercase}.status-registration{color:var(--accent)}.status-active{color:#e4b34f}.status-completed{color:var(--muted)}.tournament-prize,.champion{margin:0;color:var(--muted)}.tournament-actions{margin-top:auto;justify-content:flex-start}.bracket-details{border-top:1px solid var(--border);padding-top:10px}.bracket-details summary{cursor:pointer;font-weight:700}.bracket-rounds{display:grid;gap:12px;margin-top:12px}.bracket-round{padding:12px;border:1px solid var(--border);border-radius:12px;background:var(--surface)}.bracket-round h4{margin:0 0 10px}.bracket-match{border:1px solid var(--border);border-radius:9px;padding:10px;margin-top:8px;display:grid;gap:6px}.bracket-player{display:flex;justify-content:space-between;gap:8px}.bracket-player b{color:#22c55e;font-size:10px}.bracket-match small{color:var(--muted)}.winner-actions{display:flex;flex-wrap:wrap;gap:6px}.winner-actions .btn{font-size:12px;padding:7px 10px}@media(max-width:600px){.platform-form-grid{grid-template-columns:1fr}.winner-actions{display:grid}.winner-actions .btn{width:100%}}
      `}</style>
    </div>
  );
}
