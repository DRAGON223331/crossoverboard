import { useLanguage } from '../lib/i18n';

// Compact status pill: only shows values that actually exist.
export default function BotStatusCard({ status }) {
  const { t, lang, tx } = useLanguage();
  const online = status?.online;
  const rawUptime = String(status?.uptime || '');
  const uptime = lang === 'ar'
    ? rawUptime
      .replace(/(\d+)d\b/g, '$1 يوم')
      .replace(/(\d+)h\b/g, '$1 ساعة')
      .replace(/(\d+)m\b/g, '$1 دقيقة')
    : rawUptime;
  return (
    <div className="bot-pill fade-in-up d1" role="status">
      <span className={`status-orb ${online ? 'online' : 'offline'}`} />
      <strong>{online ? t.botOnline : t.botOffline}</strong>
      {status?.ping != null && <span className="bot-pill-item">{status.ping}ms</span>}
      {uptime && <span className="bot-pill-item">{uptime}</span>}
      <span className="bot-pill-item">{status?.version || tx('Unknown')}</span>
    </div>
  );
}
