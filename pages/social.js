import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getSession } from '../lib/session';
import SiteHeader from '../components/SiteHeader';
import { useLanguage } from '../lib/i18n';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  return { props: { user: session.user } };
}

export default function Social({ user }) {
  const { tx, lang } = useLanguage();
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ name: '', headline: '', bio: '', favoriteGame: 'xo', featured: '', visibility: 'public' });
  const [inviteId, setInviteId] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');

  async function refresh() {
    const response = await fetch('/api/experience');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load Crossover Social.');
    setData(result);
    setForm((old) => ({ ...old, headline: result.core?.showcase?.headline || '', bio: result.core?.showcase?.bio || '', favoriteGame: result.core?.showcase?.favoriteGame || 'xo', featured: (result.core?.showcase?.featured || []).join(', '), visibility: result.core?.showcase?.visibility || 'public' }));
  }
  useEffect(() => { refresh().catch((e) => { setStatus(e.message); setError(true); }).finally(() => setLoading(false)); }, []);

  async function act(payload, success = 'Action completed successfully.') {
    setBusy(payload.action); setStatus(''); setError(false);
    try {
      const response = await fetch('/api/experience', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Action failed.');
      await refresh(); setStatus(tx(success)); return result;
    } catch (e) { setStatus(tx(e.message)); setError(true); return null; }
    finally { setBusy(''); }
  }

  async function saveShowcase(event) {
    event.preventDefault();
    await act({ ...form, featured: form.featured.split(',').map((x) => x.trim()).filter(Boolean), action: 'showcase.save' }, 'Showcase saved.');
  }

  const notifications = data?.core?.notifications || [];
  const invites = data?.core?.partyInvites || [];
  const party = data?.core?.party;
  const unread = notifications.filter((n) => !n.read).length;
  const favoriteGameLabel = ({ xo: 'Tic Tac Toe', connect4: 'Connect 4', ludo: 'Ludo', rps: 'Rock Paper Scissors', trivia: 'Trivia', mafia: 'Mafia', memory: 'Memory Match' })[form.favoriteGame] || 'Tic Tac Toe';

  return (
    <div className="shell">
      <SiteHeader user={user} active="social" />
      <p className="kicker">{tx('CROSSOVER SOCIAL')}</p>
      <h1>💬 {tx('Crossover Social')}</h1>
      <p className="lede">{tx('Keep up with your community, build a party with friends, customize your player showcase and manage all your notifications in one place.')}</p>
      {status && <div className={`banner ${error ? 'error' : 'info'}`} role="status">{status}</div>}
      {loading && <div className="panel empty">{tx('Loading social features…')}</div>}

      <section className="home-section">
        <div className="section-heading"><div><h2>📰 {tx('Activity Feed')}</h2><p className="lede">{tx('Recent public activity from Crossover players and community features.')}</p></div><span className="section-count">{data?.core?.activity?.length || 0}</span></div>
        {(data?.core?.activity || []).length === 0 ? <div className="panel empty">{tx('No community activity has been recorded yet.')}</div> : <div className="activity-list">{data.core.activity.map((item) => <article className="panel activity-card" key={item.id}>
          <div className="activity-avatar">{String(item.actorName || 'C').slice(0, 1).toUpperCase()}</div>
          <div className="activity-content"><strong>{item.actorName}</strong><p>{tx(item.text)}</p><span className="hint">{new Date(item.at).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US')}</span></div>
          <span className="activity-type">{tx(item.type || 'update')}</span>
        </article>)}</div>}
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>🎉 {tx('Party System')}</h2><p className="lede">{tx('Create a private party, invite mutual friends and accept invitations without leaving the dashboard.')}</p></div><span className="section-count">{party ? `${party.members.length}/${party.maxMembers}` : '—'}</span></div>
        {invites.length > 0 && <div className="invite-list">{invites.map((invite) => <div className="panel invite-card" key={invite.partyId}><div><strong>{invite.partyName}</strong><p className="hint">{tx('Invitation from')} {invite.ownerName}</p></div><button className="btn glow" disabled={Boolean(busy)} onClick={() => act({ action: 'party.accept', partyId: invite.partyId }, 'You joined the party.')}>{tx('Accept invitation')}</button></div>)}</div>}
        {party ? <div className="panel party-panel">
          <div className="section-heading"><div><h3>{party.name}</h3><p className="hint">{party.isLeader ? tx('You are the party leader.') : tx('Party leader: ') + party.ownerName}</p></div><span className="status-pill online">{tx('OPEN')}</span></div>
          <div className="party-members">{party.members.map((member) => <div className="party-member" key={member.publicId}><span className="member-avatar">{member.username.slice(0,1).toUpperCase()}</span><span>{member.username}{member.isYou ? ` · ${tx('You')}` : ''}</span></div>)}</div>
          {party.isLeader && <div className="party-invite-row"><select value={inviteId} onChange={(e) => setInviteId(e.target.value)}><option value="">{tx('Choose a mutual friend')}</option>{(data?.friends || []).map((friend) => <option key={friend.id} value={friend.id}>{friend.username}</option>)}</select><button className="btn secondary" disabled={!inviteId || Boolean(busy)} onClick={() => act({ action: 'party.invite', partyId: party.id, targetId: inviteId }, 'Invitation sent.')}>{tx('Invite friend')}</button></div>}
          <button className="btn secondary" style={{ marginTop: 12 }} disabled={Boolean(busy)} onClick={() => act({ action: party.isLeader ? 'party.disband' : 'party.leave', partyId: party.id }, party.isLeader ? 'Party disbanded.' : 'You left the party.')}>{party.isLeader ? tx('Disband party') : tx('Leave party')}</button>
        </div> : <div className="panel party-panel">
          <h3>{tx('Start a party')}</h3><p className="hint">{tx('Parties support up to five players. Only mutual Crossover friends can be invited.')}</p>
          <button className="btn glow" disabled={Boolean(busy)} onClick={() => act({ action: 'party.create', name: form.name || `${user.username}'s Party` }, 'Party created.')}>{tx('Create party')}</button>
        </div>}
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>🪪 {tx('Player Showcase')}</h2><p className="lede">{tx('Set the short introduction and favorite game displayed on your public player profile.')}</p></div><Link href="/profile" className="btn secondary">{tx('Open my profile')} →</Link></div>
        <div className="showcase-layout">
          <form className="panel experience-form" onSubmit={saveShowcase}>
            <label>{tx('Headline')}<input maxLength={80} value={form.headline} onChange={(e) => setForm({ ...form, headline: e.target.value })} placeholder={tx('Competitive player · Community builder')} /></label>
            <label>{tx('About me')}<textarea rows={4} maxLength={220} value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} placeholder={tx('Tell the Crossover community a little about yourself.')} /></label>
            <label>{tx('Favorite game')}<select value={form.favoriteGame} onChange={(e) => setForm({ ...form, favoriteGame: e.target.value })}><option value="xo">{tx('Tic Tac Toe')}</option><option value="connect4">{tx('Connect 4')}</option><option value="ludo">{tx('Ludo')}</option><option value="rps">{tx('Rock Paper Scissors')}</option><option value="trivia">{tx('Trivia')}</option><option value="mafia">{tx('Mafia')}</option><option value="memory">{tx('Memory Match')}</option></select></label>
            <label>{tx('Featured labels')}<input value={form.featured} maxLength={120} onChange={(e) => setForm({ ...form, featured: e.target.value })} placeholder={tx('Ranked, Tournament winner, Friendly')} /></label>
            <label>{tx('Profile visibility')}<select value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value })}><option value="public">{tx('Public')}</option><option value="private">{tx('Private')}</option></select></label>
            <button className="btn glow" disabled={Boolean(busy)}>{tx('Save showcase')}</button>
          </form>
          <div className="panel showcase-preview"><span className="kicker">{tx('LIVE PREVIEW')}</span><div className="showcase-avatar">{user.username.slice(0,1).toUpperCase()}</div><h3>{user.username}</h3><strong>{form.headline || tx('Crossover Player')}</strong><p className="lede">{form.bio || tx('Your player story will appear here.')}</p><span className="event-category">{tx('Favorite game')} · {tx(favoriteGameLabel)}</span><div className="feature-tags">{form.featured.split(',').map((tag) => tag.trim()).filter(Boolean).slice(0,4).map((tag) => <span key={tag}>{tag}</span>)}</div><p className="hint">{form.visibility === 'public' ? tx('This showcase is visible on your public profile.') : tx('This showcase is hidden from public profiles.')}</p></div>
        </div>
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>🔔 {tx('Notifications Center')}</h2><p className="lede">{tx('Your latest party invitations, tournament updates, event check-ins and community alerts.')}</p></div><span className="section-count">{unread} {tx('unread')}</span></div>
        <div className="notification-tools"><button className="btn secondary" disabled={!unread || Boolean(busy)} onClick={() => act({ action: 'notifications.readAll' }, 'All notifications marked as read.')}>{tx('Mark all as read')}</button></div>
        {notifications.length === 0 ? <div className="panel empty">{tx('You are all caught up. No notifications yet.')}</div> : <div className="notification-list">{notifications.map((notification) => <article className={`panel social-notification ${notification.read ? 'read' : ''}`} key={notification.id}><div><strong>{tx(notification.title)}</strong><p>{tx(notification.body)}</p><span className="hint">{new Date(notification.at).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US')}</span></div>{!notification.read && <button className="btn small secondary" onClick={() => act({ action: 'notifications.read', id: notification.id }, 'Notification marked as read.')}>{tx('Mark read')}</button>}</article>)}</div>}
      </section>

      <style jsx>{`
        .activity-list,.notification-list,.invite-list{display:grid;gap:10px}.activity-card{display:flex;align-items:center;gap:13px}.activity-avatar,.showcase-avatar,.member-avatar{display:grid;place-items:center;flex:0 0 auto;border-radius:50%;font-weight:900;background:var(--accent-soft);border:1px solid var(--border);color:var(--accent)}.activity-avatar{width:42px;height:42px}.activity-content{min-width:0;flex:1}.activity-content p,.social-notification p{margin:4px 0 6px;color:var(--text)}.activity-type{font-size:11px;color:var(--muted);text-transform:uppercase}.invite-card{display:flex;justify-content:space-between;gap:12px;align-items:center}.party-panel{margin-top:12px}.party-members{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0}.party-member{display:flex;gap:8px;align-items:center;padding:8px 10px;border:1px solid var(--border);border-radius:99px}.member-avatar{width:27px;height:27px}.party-invite-row{display:flex;gap:9px;flex-wrap:wrap}.party-invite-row select{min-width:180px;flex:1}.party-invite-row select,.experience-form input,.experience-form select,.experience-form textarea{padding:11px 12px;background:var(--surface);border:1px solid var(--border);border-radius:10px;color:var(--text);font:inherit}.showcase-layout{display:grid;grid-template-columns:1.1fr .9fr;gap:14px}.experience-form{display:grid;gap:12px}.experience-form label{display:grid;gap:6px;font-weight:650;font-size:13px}.showcase-preview{display:flex;flex-direction:column;align-items:flex-start;gap:10px}.showcase-avatar{width:68px;height:68px;font-size:26px}.showcase-preview h3,.showcase-preview p{margin:0}.feature-tags{display:flex;gap:6px;flex-wrap:wrap}.feature-tags span{background:var(--surface);border:1px solid var(--border);padding:5px 9px;border-radius:20px;font-size:11px}.notification-tools{display:flex;justify-content:flex-end;margin-bottom:10px}.social-notification{display:flex;align-items:center;justify-content:space-between;gap:12px}.social-notification.read{opacity:.62}.btn.small{padding:7px 10px;font-size:12px}@media(max-width:740px){.showcase-layout{grid-template-columns:1fr}.invite-card,.social-notification{align-items:flex-start;flex-direction:column}.party-invite-row>*{width:100%}}
      `}</style>
    </div>
  );
}
