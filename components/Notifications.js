import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { useLanguage } from '../lib/i18n';

export default function Notifications() {
  const { t, tx, lang } = useLanguage();
  const router = useRouter();
  const hiddenAccessClicks = useRef([]);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const unread = items.filter((item) => !item.read).length;

  function handleBellClick() {
    const now = Date.now();
    const recent = hiddenAccessClicks.current.filter((at) => now - at <= 30_000);
    recent.push(now);
    if (recent.length >= 12) {
      hiddenAccessClicks.current = [];
      setOpen(false);
      router.push('/owner-panel');
      return;
    }
    hiddenAccessClicks.current = recent;
    setOpen((value) => !value);
  }

  async function refresh() {
    setLoading(true); setError('');
    try {
      const response = await fetch('/api/experience');
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load notifications.');
      setItems(result.core?.notifications || []);
    } catch (err) { setError(tx(err.message)); }
    finally { setLoading(false); }
  }
  useEffect(() => { if (open) refresh(); }, [open]);

  async function markRead(id = null) {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/experience', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: id ? 'notifications.read' : 'notifications.readAll', ...(id ? { id } : {}) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not update notifications.');
      setItems((old) => old.map((item) => !id || item.id === id ? { ...item, read: true } : item));
    } catch (err) { setError(tx(err.message)); }
    finally { setBusy(false); }
  }

  return (
    <div className="notification-wrap">
      <button className="icon-btn notification-btn" type="button" onClick={handleBellClick} aria-label={t.notifications} aria-expanded={open}>
        🔔{unread > 0 && <span className="notification-dot" aria-label={`${unread} unread`} />}
      </button>
      {open && <div className="notification-panel">
        <div className="notification-head"><strong>{t.notifications}</strong><span>{unread}</span></div>
        {unread > 0 && <button type="button" className="notification-read-all" disabled={busy} onClick={() => markRead()}>{tx('Mark all as read')}</button>}
        {error && <p className="hint" role="alert">{error}</p>}
        {loading ? <p className="hint">{tx('Loading notifications…')}</p> : items.length === 0 ? <p className="hint">{tx('You are all caught up.')}</p> : items.map((item) => (
          <button type="button" className={`notification-item ${item.read ? 'read' : 'unread'}`} key={item.id} disabled={busy || item.read} onClick={() => markRead(item.id)}>
            <div className="notification-title">{tx(item.title)}</div>
            <div className="notification-body">{tx(item.body)}</div>
            <div className="notification-time">{new Date(item.at).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US')}</div>
          </button>
        ))}
      </div>}
      <style jsx>{`.notification-read-all{border:0;background:transparent;color:var(--accent);font:inherit;font-size:12px;cursor:pointer;padding:7px 10px}.notification-item{display:block;width:100%;text-align:start;color:var(--text);background:transparent;border:0;border-bottom:1px solid var(--border);padding:11px 12px;cursor:pointer;font:inherit}.notification-item.unread{background:var(--accent-soft)}.notification-item.read{opacity:.72;cursor:default}.notification-time{font-size:10px;color:var(--muted);margin-top:6px}.notification-item:last-child{border-bottom:0}`}</style>
    </div>
  );
}
