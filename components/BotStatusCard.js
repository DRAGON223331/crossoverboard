import { useLanguage } from '../lib/i18n';

// Compact status pill: only shows the values that actually exist.
export default function BotStatusCard({ status }) {
  const { t } = useLanguage();
  const online = status?.online;
  return (
    <div className="bot-pill fade-in-up d1" role="status">
      <span className={`status-orb ${online ? 'online' : 'offline'}`} />
      <strong>{online ? t.botOnline : t.botOffline}</strong>
      {status?.ping != null && <span className="bot-pill-item">{status.ping}ms</span>}
      {status?.uptime && <span className="bot-pill-item">{status.uptime}</span>}
      <span className="bot-pill-item">{status?.version || 'unknown'}</span>
    </div>
  );
}
