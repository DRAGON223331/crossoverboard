import SiteHeader from '../components/SiteHeader';
import { useState } from 'react';
import { getSession } from '../lib/session';
import { getPersonalPremium } from '../lib/personalPremium';
import { useLanguage } from '../lib/i18n';

function fmtDate(ms, lang) {
  return new Date(ms).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}

const badgeIcons = { star: '⭐', crown: '👑', diamond: '💎', heart: '❤️', bolt: '⚡', shield: '🛡️' };

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  const overview = await getPersonalPremium(session.user.id);
  return { props: { user: session.user, overview } };
}

export default function PersonalPremium({ user, overview }) {
  const { lang, tx } = useLanguage();
  const [ov, setOv] = useState(overview);
  const [card, setCard] = useState(overview.card);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(null);

  const locked = ov.status !== 'active';
  const dirty = JSON.stringify(card) !== JSON.stringify(ov.card);

  async function call(action, payload = {}) {
    setBusy(action);
    setStatus(null);
    try {
      const res = await fetch('/api/premium/personal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(tx(data.error || 'Something went wrong.'));
      setOv(data.overview);
      setCard(data.overview.card);
      setStatus({ type: 'ok', text: tx('Premium settings saved.') });
    } catch (err) {
      setStatus({ type: 'error', text: tx(err.message) });
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    await call('save', {
      color: card.color,
      badge: card.badge,
      title: card.title,
      enabled: card.enabled,
    });
  }

  async function handleBackground(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatus({ type: 'error', text: tx('Please choose an image.') });
      return;
    }
    if (file.size > 350 * 1024) {
      setStatus({ type: 'error', text: tx('Background must be 350 KB or smaller.') });
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const result = String(reader.result || '');
      const b64 = result.includes(',') ? result.split(',')[1] : result;
      await call('save', {
        color: card.color, badge: card.badge, title: card.title,
        enabled: true, backgroundBase64: b64,
      });
    };
    reader.readAsDataURL(file);
  }

  return (
    <div className="shell">
      <SiteHeader user={user} active="premium" />

      <a href="/profile" className="back-link fade-in-up">← {tx('Profile')}</a>
      <h1 className="page-title fade-in-up d1">{tx('Personal Premium')}</h1>
      <p className="lede fade-in-up d1">{tx('Your personal Premium settings. These apply only to your account.')}</p>

      <div className="premium-layout fade-in-up d2">
        <aside className="premium-sidebar">
          <span className="tab active">💎 {tx('Personal Premium')}</span>
          <a className="tab" href="/profile">👤 {tx('Profile')}</a>
        </aside>

        <main className="premium-content">
          {status && <div className={`banner ${status.type} fade-in-up`}>{status.text}</div>}

          <div className="panel prem-status">
            <div>
              <div className="prem-kicker">💎 {tx('Personal Premium')}</div>
              <div className="prem-status-line">
                {ov.status === 'active' && (ov.until ? `${tx('Active — expires ')}${fmtDate(ov.until, lang)}` : tx('Active — permanent'))}
                {ov.status === 'expired' && `${tx('Your Premium expired ')}${fmtDate(ov.until, lang)}`}
                {ov.status === 'none' && tx('Personal Premium is not active on your account.')}
              </div>
            </div>
            <span className={`health-pill ${ov.status === 'active' ? 'healthy' : ov.status === 'expired' ? 'warning' : 'neutral'}`}>
              {ov.status === 'active' ? tx('ACTIVE') : ov.status === 'expired' ? tx('EXPIRED') : tx('LOCKED')}
            </span>
          </div>

          <div className={`prem-wrap ${locked ? 'locked' : ''}`}>
            {locked && (
              <div className="prem-lock" role="status">
                <div className="prem-lock-card">
                  <div className="prem-lock-icon">🔒</div>
                  <strong>{tx('Personal Premium required')}</strong>
                  <span>{tx('These settings unlock only when your own Premium is active.')}</span>
                  <a className="btn glow" href="/api/invite">{tx('Get Premium')}</a>
                </div>
              </div>
            )}

            <div className="prem-body" aria-disabled={locked}>
              <section className="panel prem-section personal-premium-card">
                <div className="personal-card-head">
                  <div>
                    <h2>🪪 {tx('Custom Profile Card')}</h2>
                    <p className="prem-hint">{tx('Customize the card used by your profile. Your design stays saved if Premium expires.')}</p>
                  </div>
                  <span className={`health-pill ${card.enabled ? 'healthy' : 'neutral'}`}>
                    {card.enabled ? tx('ON') : tx('OFF')}
                  </span>
                </div>

                <div className="personal-card-preview" style={{ '--pc-color': card.color }}>
                  <div className="personal-card-avatar">{user.username.slice(0, 1).toUpperCase()}</div>
                  <div className="personal-card-copy">
                    <strong>{user.username}</strong>
                    <span>{card.title || tx('Crossover Player')}</span>
                  </div>
                  <div className="personal-card-badge">{card.badge ? badgeIcons[card.badge] : '💎'}</div>
                </div>

                <div className="field">
                  <label>{tx('Card status')}</label>
                  <div className="toggle-row">
                    <div>
                      <strong>{tx('Use my custom card')}</strong>
                      <div className="hint no-top">{tx('Turn it off to use your normal/store profile card. Your design remains saved.')}</div>
                    </div>
                    <label className="switch">
                      <input type="checkbox" checked={Boolean(card.enabled)} onChange={(e) => setCard({ ...card, enabled: e.target.checked })} disabled={locked || !card.designed} />
                      <span className="track" />
                    </label>
                  </div>
                </div>

                <div className="field">
                  <label>{tx('Accent color')}</label>
                  <div className="personal-color-grid">
                    {Object.entries(ov.presets).map(([key, color]) => (
                      <button key={key} type="button" className={`personal-color-chip ${card.color === color ? 'active' : ''}`} style={{ '--chip-color': color }} onClick={() => setCard({ ...card, color })} disabled={locked}>
                        <span /> {tx(key)}
                      </button>
                    ))}
                    <label className={`personal-color-chip custom ${card.color && !Object.values(ov.presets).includes(card.color) ? 'active' : ''}`} style={{ '--chip-color': card.color }}>
                      <input type="color" value={card.color || '#3DFF8A'} onChange={(e) => setCard({ ...card, color: e.target.value.toUpperCase() })} disabled={locked} />
                      <span /> {tx('Custom')}
                    </label>
                  </div>
                </div>

                <div className="field">
                  <label>{tx('Badge')}</label>
                  <div className="personal-badge-grid">
                    <button type="button" className={`chip ${!card.badge ? 'active' : ''}`} onClick={() => setCard({ ...card, badge: null })} disabled={locked}>{tx('None')}</button>
                    {ov.badges.map((badge) => (
                      <button key={badge} type="button" className={`chip ${card.badge === badge ? 'active' : ''}`} onClick={() => setCard({ ...card, badge })} disabled={locked}>
                        {badgeIcons[badge]} {tx(badge)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="personal-title">{tx('Title')}</label>
                  <input id="personal-title" maxLength={24} value={card.title || ''} onChange={(e) => setCard({ ...card, title: e.target.value })} disabled={locked} placeholder={tx('e.g. Chess Nerd')} />
                  <div className="hint">{(card.title || '').length}/24 {tx('characters')}</div>
                </div>

                <div className="field">
                  <label htmlFor="personal-bg">{tx('Background image')}</label>
                  <input id="personal-bg" type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={locked || busy === 'save'} onChange={(e) => handleBackground(e.target.files?.[0])} />
                  <div className="hint">{tx('PNG, JPG, WEBP or GIF — maximum 350 KB.')}</div>
                </div>

                <div className="prem-actions">
                  <button className="btn glow" type="button" disabled={locked || !dirty || busy === 'save'} onClick={save}>
                    {busy === 'save' ? tx('Saving…') : tx('Save Premium settings')}
                  </button>
                  <button className="btn secondary" type="button" disabled={locked || busy === 'reset'} onClick={() => call('reset')}>
                    {tx('Reset custom card')}
                  </button>
                </div>
              </section>

              <section className="panel prem-section">
                <h2>📅 {tx('Daily Challenge')}</h2>
                <p className="prem-hint">{tx('Personal Premium automatically gives you ×1.5 daily challenge points and a Streak Freeze ❄️. There is nothing to configure here.')}</p>
                <div className="premium-perk-grid">
                  <div><span>×1.5</span><small>{tx('Daily points')}</small></div>
                  <div><span>❄️</span><small>{tx('Streak Freeze')}</small></div>
                </div>
              </section>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
