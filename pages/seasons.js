import { getSession } from '../lib/session';
import { isOwner } from '../lib/owner';
import { getPlatformSnapshot } from '../lib/platform';
import { getPersonalPremium } from '../lib/personalPremium';
import SiteHeader from '../components/SiteHeader';
import { useState } from 'react';
import { useLanguage } from '../lib/i18n';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  try {
    const [data, premium] = await Promise.all([getPlatformSnapshot(session.user.id), getPersonalPremium(session.user.id)]);
    return { props: { user: session.user, owner: isOwner(session), season: data.activeSeason, progress: data.progress, hasPersonalPremium: premium.status === 'active' } };
  } catch {
    return { props: { user: session.user, owner: isOwner(session), season: null, progress: {}, hasPersonalPremium: false, loadError: true } };
  }
}

export default function Seasons({ user, owner, season: initialSeason, progress: initialProgress, hasPersonalPremium, loadError }) {
  const { tx } = useLanguage();
  const [season, setSeason] = useState(initialSeason);
  const [progress, setProgress] = useState(initialProgress || {});
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [name, setName] = useState('Crossover Season');
  const [claimStatus, setClaimStatus] = useState('');
  async function createSeason() {
    setBusy(true); setStatus('');
    try {
      const res = await fetch('/api/platform', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'season.create', name }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || 'Could not create season.');
      const freshResponse = await fetch('/api/platform'); const fresh = await freshResponse.json();
      if (!freshResponse.ok) throw new Error(fresh.error || 'Could not refresh season data.');
      setSeason(fresh.activeSeason); setProgress(fresh.progress); setStatus(tx('New season published.'));
    } catch (err) { setStatus(tx(err.message)); }
    finally { setBusy(false); }
  }
  const xp = Number(progress.xp || 0); const level = Math.max(1, Math.min(50, Math.floor(xp / 100) + 1)); const inLevel = xp % 100;
  async function claimReward(reward) {
    setBusy(true); setClaimStatus('');
    try {
      const res = await fetch('/api/platform', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'season.claim', level: reward.level, track: reward.track }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || 'Could not claim reward.');
      const freshResponse = await fetch('/api/platform'); const fresh = await freshResponse.json();
      if (!freshResponse.ok || !fresh || !Array.isArray(fresh.tournaments)) throw new Error('Reward claimed, but progress could not be refreshed. Reload the page.');
      setProgress(fresh.progress || {}); setClaimStatus(`${tx(reward.label)}${tx(' claimed successfully.')}`);
    } catch (err) { setClaimStatus(tx(err.message)); }
    finally { setBusy(false); }
  }
  return (
    <div className="shell">
      <SiteHeader user={user} active="seasons" />
      <p className="kicker">{tx('SEASONAL PROGRESSION')}</p><h1>🌟 {tx('Seasons & Missions')}</h1>
      <p className="lede">{tx('Play, complete challenges and unlock seasonal progress. Season XP is separate from store points and Ranked MMR.')}</p>
      {loadError && <div className="banner error">{tx('Season data could not be loaded.')}</div>}
      {status && <div className="banner info" role="status">{status}</div>}
      {season ? <>
        <section className="panel season-hero" style={{ marginTop: 22 }}>
          <div className="season-heading"><div><span className="season-label">{tx('ACTIVE SEASON')}</span><h2>{season.name}</h2><p className="lede">{tx('Season progress is tracked separately for each Crossover player.')}</p></div><span className="status-pill">{tx('ACTIVE')}</span></div>
          <div className="season-level-row"><strong>{tx('LEVEL')} {level}<small> / 50</small></strong><span>{xp} XP</span></div>
          <div className="season-track"><span style={{ width: `${inLevel}%` }} /></div>
          <div className="season-progress-note">{inLevel}/100 XP {tx('to the next level')} · {progress.matches || 0} {tx('matches')} · {progress.wins || 0} {tx('wins')}</div>
        </section>
        <section className="home-section"><h2>{tx('Season missions')}</h2><div className="engine-grid">{(season.missions || []).map((mission) => { const value = Number(progress.missions?.[mission.id] || 0); const target = Number(mission.target || 1); const done = value >= target; return <article className="panel mission-card" key={mission.id}><div className="mission-icon">{done ? '✅' : '🎯'}</div><h3>{tx(mission.name)}</h3><div className="mission-track"><span style={{ width: `${Math.min(100, value / target * 100)}%` }} /></div><div className="mission-meta"><span>{Math.min(value, target)} / {target}</span><span>+{mission.rewardXP || 0} XP</span></div></article>; })}</div></section>
        <section className="home-section"><div className="section-heading"><div><h2>{tx('Season reward track')}</h2><p className="lede">{tx('Claim free rewards as you progress. Premium rewards require active Personal Premium.')}</p></div></div>{claimStatus && <div className="banner info" role="status">{claimStatus}</div>}<div className="engine-grid">{(season.rewards || []).map((reward) => { const claimId = `${reward.level}:${reward.track}`; const claimed = Boolean(progress.claimedRewards?.[claimId]); const earned = xp >= (Number(reward.level) - 1) * 100; const premiumLocked = reward.track === 'premium' && !hasPersonalPremium; const buttonLabel = claimed ? 'Claimed' : premiumLocked ? 'Premium required' : earned ? 'Claim reward' : 'Locked'; return <article className="panel reward-card" key={claimId}><div className="reward-top"><span className={`reward-track ${reward.track}`}>{tx(reward.track)}</span><span>{tx('LEVEL')} {reward.level}</span></div><h3>{tx(reward.label)}</h3><p className="hint">{reward.type === 'item' ? tx('Cosmetic item') : `${reward.points} ${tx('Crossover Points')}`}</p><button className={claimed ? 'btn secondary' : 'btn glow'} disabled={busy || claimed || !earned || premiumLocked} onClick={() => claimReward(reward)}>{tx(buttonLabel)}</button></article>; })}</div></section>
      </> : <section className="panel empty" style={{ marginTop: 22 }}>{tx('There is no active season right now. Check back for the next Crossover event.')}</section>}
      {owner && <section className="panel" style={{ marginTop: 24 }}><h2>{tx('Owner · Publish a new season')}</h2><div className="season-create"><input aria-label={tx('Season name')} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /><button className="btn glow" disabled={busy || name.trim().length < 3} onClick={createSeason}>{tx('Publish season')}</button></div><p className="hint">{tx('Publishing a new season archives the previous active season. The default mission set is included automatically.')}</p></section>}
      <style jsx>{` .season-hero{background:linear-gradient(120deg,var(--panel),var(--accent-soft))}.season-heading,.season-level-row,.mission-meta{display:flex;justify-content:space-between;align-items:center;gap:14px}.season-heading h2{margin:5px 0}.season-label{color:var(--accent);font-weight:800;font-size:11px;letter-spacing:.12em}.season-level-row{margin:24px 0 10px}.season-level-row strong{font-size:28px}.season-level-row small{font-size:14px;color:var(--muted)}.season-track,.mission-track{height:10px;background:var(--surface);border-radius:999px;overflow:hidden;border:1px solid var(--border)}.season-track span,.mission-track span{display:block;height:100%;background:var(--accent);border-radius:999px}.season-progress-note{margin-top:9px;color:var(--muted);font-size:13px}.mission-card h3{margin:8px 0 18px}.mission-icon{font-size:23px}.mission-meta{margin-top:8px;color:var(--muted);font-size:12px}.season-create{display:flex;gap:10px;flex-wrap:wrap}.reward-card{display:flex;flex-direction:column;gap:9px}.reward-card h3{margin:0}.reward-card .btn{margin-top:auto}.reward-top{display:flex;justify-content:space-between;gap:8px;align-items:center;font-size:11px;text-transform:uppercase;color:var(--muted)}.reward-track{font-weight:900}.reward-track.free{color:var(--accent)}.reward-track.premium{color:#d6a84c}.season-create input{flex:1;min-width:180px;padding:12px;background:var(--surface);border:1px solid var(--border);border-radius:10px;color:var(--text);font:inherit}`}</style>
    </div>
  );
}
