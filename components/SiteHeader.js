import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useLanguage } from '../lib/i18n';
import Notifications from './Notifications';
import ChatBadge from './ChatBadge';
import AccountMenu from './AccountMenu';

// One unified header: brand + primary navigation (5 sections instead of 10 tabs)
// + quick actions. On phones the navigation becomes a bottom bar.
export default function SiteHeader({ user, active }) {
  const { t, lang, setLang, tx } = useLanguage();
  const router = useRouter();
  const [openKey, setOpenKey] = useState(null);
  const navRef = useRef(null);

  const items = [
    { key: 'home', href: '/home', icon: '🏠', label: t.navHome },
    {
      key: 'play', icon: '🎮', label: t.navPlay,
      children: [
        { key: 'games', href: '/games', icon: '🎮', label: t.navGames },
        { key: 'ranked', href: '/ranked', icon: '🏅', label: tx('Ranked') },
        { key: 'tournaments', href: '/tournaments', icon: '🏆', label: tx('Tournaments') },
        { key: 'arena', href: '/arena', icon: '⚔️', label: tx('Crossover Arena') },
        { key: 'servers', href: '/servers', icon: '🖥️', label: t.navServers },
      ],
    },
    {
      key: 'community', icon: '👥', label: t.navCommunity,
      children: [
        { key: 'social', href: '/social', icon: '💬', label: tx('Crossover Social') },
        { key: 'community-hub', href: '/community', icon: '🌐', label: tx('Crossover Community') },
        { key: 'players', href: '/players', icon: '🏆', label: t.navPlayers },
        { key: 'friends', href: '/friends', icon: '🤝', label: t.navFriends },
        { key: 'transactions', href: '/transactions', icon: '🧾', label: tx('Transactions') },
        { key: 'chat', href: '/chat', icon: '💬', label: t.navChat },
        { key: 'clubs', href: '/clubs', icon: '🛡️', label: tx('Clubs') },
        { key: 'events', href: '/events', icon: '📅', label: tx('Events') },
        { key: 'seasons', href: '/seasons', icon: '🌟', label: tx('Seasons') },
      ],
    },
    { key: 'store', href: '/store', icon: '🛍️', label: t.navStore },
    { key: 'commands', href: '/commands', icon: '⌨️', label: t.navCommands },
  ];

  useEffect(() => {
    const onDown = (e) => { if (navRef.current && !navRef.current.contains(e.target)) setOpenKey(null); };
    const onKey = (e) => { if (e.key === 'Escape') setOpenKey(null); };
    const onRoute = () => setOpenKey(null);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    document.addEventListener('keydown', onKey);
    router.events.on('routeChangeStart', onRoute);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
      router.events.off('routeChangeStart', onRoute);
    };
  }, [router.events]);

  return (
    <header className="site-header fade-in-down">
      <Link href={user ? '/home' : '/'} className="brand">
        <img src="/crossover-logo.png" alt="" className="brand-logo" />
        Crossover <span className="brand-suffix">{t.brandSuffix}</span>
      </Link>

      <nav className="main-nav" ref={navRef} aria-label={tx('Primary navigation')}>
        {items.map((item) => {
          if (!item.children) {
            return (
              <Link
                key={item.key}
                href={item.href}
                prefetch
                className={`nav-item${active === item.key ? ' active' : ''}`}
                aria-current={active === item.key ? 'page' : undefined}
              >
                <span className="nav-ico" aria-hidden="true">{item.icon}</span>
                <span className="nav-label">{item.label}</span>
              </Link>
            );
          }
          const groupActive = item.children.some((c) => c.key === active);
          const isOpen = openKey === item.key;
          return (
            <div key={item.key} className="nav-group">
              <button
                type="button"
                className={`nav-item${groupActive ? ' active' : ''}${isOpen ? ' open' : ''}`}
                aria-haspopup="menu"
                aria-expanded={isOpen}
                onClick={() => setOpenKey(isOpen ? null : item.key)}
              >
                <span className="nav-ico" aria-hidden="true">{item.icon}</span>
                <span className="nav-label">{item.label}</span>
                <span className="nav-caret" aria-hidden="true">▾</span>
                {user && item.key === 'community' && active !== 'chat' && <ChatBadge />}
              </button>
              {isOpen && (
                <div className="nav-menu" role="menu">
                  {item.children.map((c) => (
                    <Link
                      key={c.key}
                      href={c.href}
                      prefetch
                      role="menuitem"
                      className={`nav-menu-item${active === c.key ? ' active' : ''}`}
                      onClick={() => setOpenKey(null)}
                    >
                      <span aria-hidden="true">{c.icon}</span>
                      <span>{c.label}</span>
                      {user && c.key === 'chat' && active !== 'chat' && <ChatBadge />}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className="header-actions">
        <a className="btn secondary top-invite" href="/api/invite" title={t.addCrossover}>
          <span className="invite-plus" aria-hidden="true">＋</span>
          <span className="invite-label">{t.addCrossover}</span>
        </a>
        <Link href="/premium" className={`premium-pill${active === 'premium' ? ' active' : ''}`} title={t.navPremium}>
          <span aria-hidden="true">💎</span><span className="premium-label">{t.navPremium}</span>
        </Link>
        {user && <Notifications />}
        <button
          type="button"
          className="icon-btn lang-btn"
          onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}
          aria-label={t.switchLanguage}
          title={t.switchLanguage}
        >
          {lang === 'en' ? 'عربي' : 'EN'}
        </button>
        {user ? (
          <AccountMenu user={user} />
        ) : (
          <a className="btn secondary" href="/api/auth/login">{t.signIn}</a>
        )}
      </div>
    </header>
  );
}
