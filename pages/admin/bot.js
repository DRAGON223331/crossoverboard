import { useState } from 'react';
import { getOwnerPanelSession } from '../../lib/ownerGate';
import { getSession } from '../../lib/session';
import { isOwner } from '../../lib/owner';
import { getBotControlGlobal, getBotControlAudit, getBotControlSnapshots, remoteGetJSON } from '../../lib/redis';
import SiteHeader from '../../components/SiteHeader';
import { useLanguage } from '../../lib/i18n';
import botControlSchema from '../../shared/botControl';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  if (!isOwner(session)) return { redirect: { destination: '/home', permanent: false } };
  if (!(await getOwnerPanelSession(req))) return { redirect: { destination: '/owner-login', permanent: false } };
  try {
    const [control, audit, snapshots, heartbeat] = await Promise.all([getBotControlGlobal(), getBotControlAudit(15), getBotControlSnapshots(12), remoteGetJSON('crossover:bot:heartbeat', null)]);
    const bot = heartbeat ? { online: Boolean(heartbeat.online && Date.now() - Number(heartbeat.at || 0) <= 60_000), version: String(heartbeat.version || 'unknown'), guilds: Number(heartbeat.guilds || 0), activeMatches: Number(heartbeat.activeMatches || 0), activeThreads: Number(heartbeat.activeThreads || 0), ping: Number.isFinite(Number(heartbeat.ping)) ? Number(heartbeat.ping) : null, operations: heartbeat.operations || {} } : null;
    const redis = heartbeat?.redis ? { primary: { configured: Boolean(heartbeat.redis.primary?.configured), online: Boolean(heartbeat.redis.primary?.online) }, backup: { configured: Boolean(heartbeat.redis.backup?.configured), online: Boolean(heartbeat.redis.backup?.online) } } : null;
    return { props: { user: session.user, initialControl: control, audit, snapshots, bot, redis, commands: botControlSchema.MANAGEABLE_COMMAND_ENTRIES.map((entry) => ({ id: entry.id, command: entry.command, category: entry.category, title: entry.title, description: entry.description })) } };
  } catch {
    return { props: { user: session.user, initialControl: null, audit: [], snapshots: [], bot: null, redis: null, commands: botControlSchema.MANAGEABLE_COMMAND_ENTRIES.map((entry) => ({ id: entry.id, command: entry.command, category: entry.category, title: entry.title, description: entry.description })), loadError: true } };
  }
}

const DEFAULT_CONTROL = {
  version: 1,
  defaultPrefix: '!', disabledCommands: [],
  maintenance: { enabled: false, message: {
    ar: 'البوت في وضع الصيانة حاليًا. جرّب مرة أخرى بعد قليل.',
    en: 'The bot is currently in maintenance mode. Please try again shortly.',
  } },
  features: { games: true, ranked: true, crossServerGames: true, economy: true },
  presence: { enabled: true, rotate: true, text: 'Crossover Games Bot', activityType: 'Playing' },
  alerts: { enabled: false, channelId: null, primaryRedisOffline: true, backupRedisOffline: false, errorThreshold: 10 },
};

export default function BotControlCenter({ user, initialControl, audit: initialAudit, snapshots: initialSnapshots = [], bot: initialBot, redis: initialRedis, commands = [], loadError }) {
  const { lang } = useLanguage();
  const ar = lang === 'ar';
  const label = (en, arabic) => ar ? arabic : en;
  const [control, setControl] = useState(initialControl || DEFAULT_CONTROL);
  const [audit, setAudit] = useState(initialAudit || []);
  const [snapshots, setSnapshots] = useState(initialSnapshots || []);
  const [preflight, setPreflight] = useState(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState(false);
  const [bot, setBot] = useState(initialBot || null);
  const [redis, setRedis] = useState(initialRedis || null);
  const [ready, setReady] = useState(Boolean(initialControl));

  function patch(path, value) {
    setControl((current) => {
      const next = structuredClone(current);
      let target = next;
      for (const key of path.slice(0, -1)) target = target[key];
      target[path[path.length - 1]] = value;
      return next;
    });
  }

  async function refresh() {
    const response = await fetch('/api/owner/bot-control');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load bot control settings.');
    setControl(data.control);
    setAudit(data.audit || []);
    setSnapshots(data.snapshots || []);
    setPreflight(data.preflight || null);
    setBot(data.bot || null);
    setRedis(data.redis || null);
    setReady(true);
  }

  async function save(e) {
    e.preventDefault();
    if (control.maintenance.enabled && !initialControl?.maintenance?.enabled) {
      const confirmed = window.confirm(label('Enable maintenance mode? Most player commands will be paused globally.', 'تفعيل وضع الصيانة؟ سيتم إيقاف معظم أوامر اللاعبين على مستوى البوت كله.'));
      if (!confirmed) return;
    }
    setSaving(true); setStatus(''); setError(false);
    try {
      const response = await fetch('/api/owner/bot-control', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ control }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save global bot settings.');
      setControl(data.control);
      await refresh();
      setStatus(data.auditSaved === false
        ? label('Settings saved, but the audit log could not be written.', 'تم حفظ الإعدادات، لكن تعذر تسجيل التغيير في سجل المراجعة.')
        : label('Global bot settings saved. The running bot picks them up in about 15 seconds.', 'تم حفظ إعدادات البوت العامة. سيستقبل البوت التغييرات خلال 15 ثانية تقريبًا.'));
    } catch (err) { setStatus(err.message); setError(true); }
    finally { setSaving(false); }
  }

  async function rollback(snapshot) {
    const confirmed = window.confirm(label(`Restore global settings from ${new Date(snapshot.at).toLocaleString()}? A snapshot of the current settings will be saved first.`, `هل تريد استعادة إعدادات البوت من ${new Date(snapshot.at).toLocaleString('ar-EG')}؟ سيتم حفظ نسخة من الإعدادات الحالية أولًا.`));
    if (!confirmed) return;
    setSaving(true); setStatus(''); setError(false);
    try {
      const response = await fetch('/api/owner/bot-control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'rollback', snapshotId: snapshot.id }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not restore this snapshot.');
      await refresh();
      setStatus(label('Global configuration restored. The bot will apply it shortly.', 'تمت استعادة الإعدادات العامة. سيطبق البوت التغييرات قريبًا.'));
    } catch (err) { setStatus(err.message); setError(true); }
    finally { setSaving(false); }
  }

  const commandGroups = commands.reduce((groups, command) => { (groups[command.category] ||= []).push(command); return groups; }, {});
  const categoryNames = { games: ['Games', 'الألعاب'], competitive: ['Competitive', 'التنافس'], general: ['General', 'عام'], premium: ['Premium', 'بريميوم'], server_admin: ['Server administration', 'إدارة السيرفر'] };

  const featureRows = [
    ['games', 'Games', 'الألعاب', 'Allow players to start new game challenges.', 'السماح للاعبين ببدء تحديات الألعاب.'],
    ['ranked', 'Ranked matchmaking', 'المطابقة التنافسية Ranked', 'Allow Ranked queues and new Ranked matches.', 'السماح بقوائم الانتظار ومباريات Ranked الجديدة.'],
    ['crossServerGames', 'Cross-server games', 'الألعاب بين السيرفرات', 'Broadcast new challenges to other opted-in servers.', 'إرسال التحديات الجديدة إلى السيرفرات الأخرى المشتركة.'],
    ['economy', 'Economy & rewards', 'الاقتصاد والمكافآت', 'Allow daily rewards, store and inventory actions.', 'السماح بالمكافآت اليومية والمتجر وإدارة المقتنيات.'],
  ];

  return (
    <div className="shell">
      <SiteHeader user={user} active="home" />
      <p className="kicker">{label('OWNER CONSOLE', 'لوحة تحكم المالك')}</p>
      <h1 className="page-title">🎛️ {label('Complete Bot Control', 'التحكم الكامل بالبوت')}</h1>
      <p className="lede">{label('Manage global behavior, maintenance, features and bot presence. Per-server settings remain in each server control page.', 'إدارة السلوك العام ووضع الصيانة والمميزات وحالة البوت. إعدادات كل سيرفر موجودة في صفحة التحكم الخاصة به.')}</p>

      {loadError && <div className="banner error">{label('Some settings could not be loaded from Redis. Check the shared database connection before saving.', 'تعذر تحميل بعض الإعدادات من Redis. تحقق من اتصال قاعدة البيانات قبل الحفظ.')}</div>}
      {status && <div className={`banner ${error ? 'error' : 'info'}`} role="status">{status}</div>}

      <section className="panel bot-control-status">
        <div><span className="kicker">{label('BOT CONNECTION', 'اتصال البوت')}</span><h2>{bot ? (bot.online ? label('Connected', 'متصل') : label('Not responding', 'لا يستجيب')) : label('Waiting for bot heartbeat', 'في انتظار نبضة البوت')}</h2><p className="hint">{bot ? `${label('Version', 'الإصدار')} ${bot.version} · ${bot.guilds} ${label('servers', 'سيرفرات')} · ${bot.ping ?? '—'} ms` : label('The bot publishes status through the shared Redis heartbeat.', 'ينشر البوت حالته من خلال نبضات Redis المشتركة.')}</p></div>
        <button type="button" className="btn secondary" onClick={() => refresh().catch((err) => { setStatus(err.message); setError(true); })}>{label('Refresh', 'تحديث')}</button>
      </section>
      <div className="bot-metric-grid">
        {[
          [label('Active matches', 'المباريات النشطة'), bot?.activeMatches ?? '—'],
          [label('Active game threads', 'غرف المباريات النشطة'), bot?.activeThreads ?? '—'],
          [label('Runtime errors', 'أخطاء التشغيل'), bot?.operations?.errors ?? '—'],
          [label('Unknown interactions', 'تفاعلات منتهية 10062'), bot?.operations?.unknownInteractions ?? '—'],
        ].map(([title, value]) => <div className="panel bot-metric" key={title}><strong>{value}</strong><span>{title}</span></div>)}
      </div>
      <section className="panel redis-health"><div><strong>{label('Primary Redis', 'قاعدة Redis الرئيسية')}</strong><span className={`status-pill ${redis?.primary?.online ? 'online' : 'offline'}`}>{redis?.primary ? (redis.primary.online ? label('Connected', 'متصلة') : label('Offline', 'غير متصلة')) : label('Unknown', 'غير معروف')}</span></div><div><strong>{label('Backup Redis', 'قاعدة النسخ الاحتياطي')}</strong><span className={`status-pill ${redis?.backup?.online ? 'online' : 'offline'}`}>{redis?.backup?.configured ? (redis.backup.online ? label('Connected', 'متصلة') : label('Offline', 'غير متصلة')) : label('Not configured', 'غير مهيأة')}</span></div></section>

      <form onSubmit={save}>
        <section className="home-section">
          <div className="section-heading"><div><h2>⌨️ {label('Global command defaults', 'الإعدادات الافتراضية للأوامر')}</h2><p className="lede">{label('The default prefix applies to servers that have not set their own custom prefix.', 'تُطبق البادئة الافتراضية على السيرفرات التي لم تعيّن بادئة خاصة بها.')}</p></div></div>
          <div className="panel"><div className="field"><label>{label('Default command prefix', 'بادئة الأوامر الافتراضية')}</label><input maxLength={5} value={control.defaultPrefix || '!'} onChange={(e) => patch(['defaultPrefix'], e.target.value)} /><p className="hint">{label('1–5 visible characters. Server-specific prefixes remain unchanged.', 'من حرف إلى 5 أحرف ظاهرة. البادئات المخصصة للسيرفرات لن تتغير.')}</p></div></div>
        </section>

        <section className="home-section">
          <div className="section-heading"><div><h2>🧯 {label('Global maintenance', 'الصيانة العامة')}</h2><p className="lede">{label('Pauses new player commands globally. Existing game buttons and active matches are not force-closed.', 'يوقف أوامر اللاعبين الجديدة على مستوى البوت. لا يتم إغلاق أزرار المباريات الحالية أو إنهاء المباريات النشطة بالقوة.')}</p></div><span className={`status-pill ${control.maintenance.enabled ? 'offline' : 'online'}`}>{control.maintenance.enabled ? label('MAINTENANCE ON', 'الصيانة مفعّلة') : label('NORMAL', 'يعمل طبيعيًا')}</span></div>
          <div className="panel">
            <div className="toggle-row"><div><strong>{label('Enable maintenance mode', 'تفعيل وضع الصيانة')}</strong><p className="hint">{label('Only the bot owner and safe status/help commands bypass this mode.', 'مالك البوت وبعض أوامر المساعدة والحالة الآمنة فقط تتجاوز وضع الصيانة.')}</p></div><label className="switch"><input type="checkbox" checked={control.maintenance.enabled} onChange={(e) => patch(['maintenance', 'enabled'], e.target.checked)} /><span className="track" /></label></div>
            <div className="field"><label>{label('Arabic maintenance message', 'رسالة الصيانة بالعربية')}</label><textarea rows={2} maxLength={240} value={control.maintenance.message.ar} onChange={(e) => patch(['maintenance', 'message', 'ar'], e.target.value)} /></div>
            <div className="field"><label>{label('English maintenance message', 'رسالة الصيانة بالإنجليزية')}</label><textarea rows={2} maxLength={240} value={control.maintenance.message.en} onChange={(e) => patch(['maintenance', 'message', 'en'], e.target.value)} /></div>
          </div>
        </section>

        <section className="home-section">
          <div className="section-heading"><div><h2>🎮 {label('Global feature switches', 'مفاتيح تشغيل المميزات')}</h2><p className="lede">{label('Emergency switches apply across every server. A server administrator can still disable individual games only for their own server.', 'مفاتيح طوارئ تطبق على كل السيرفرات. ويمكن لمسؤول السيرفر إيقاف ألعاب محددة داخل سيرفره فقط.')}</p></div></div>
          <div className="panel">
            {featureRows.map(([key, title, titleAr, desc, descAr]) => <div className="toggle-row" key={key}><div><strong>{label(title, titleAr)}</strong><p className="hint">{label(desc, descAr)}</p></div><label className="switch"><input type="checkbox" checked={control.features[key]} onChange={(e) => patch(['features', key], e.target.checked)} /><span className="track" /></label></div>)}
          </div>
        </section>

        <section className="home-section">
          <div className="section-heading"><div><h2>🧩 {label('Global command access', 'التحكم في الأوامر العامة')}</h2><p className="lede">{label('Turn individual public commands off across all servers. Safety, help, prefix and server recovery commands are protected and cannot be disabled here.', 'أوقف أوامر عامة محددة على كل السيرفرات. أوامر الأمان والمساعدة والبادئة واستعادة إعدادات السيرفر محمية ولا يمكن إيقافها من هنا.')}</p></div></div>
          <div className="panel">
            {Object.entries(commandGroups).map(([category, rows]) => <div className="command-group" key={category}>
              <h3>{label(...(categoryNames[category] || [category, category]))}</h3>
              <div className="command-grid">{rows.map((command) => {
                const enabled = !(control.disabledCommands || []).includes(command.id);
                return <label className="command-item" key={command.id}>
                  <input type="checkbox" checked={enabled} onChange={(e) => patch(['disabledCommands'], e.target.checked ? (control.disabledCommands || []).filter((id) => id !== command.id) : [...(control.disabledCommands || []), command.id])} />
                  <span><strong>{command.title[lang] || command.title.en}</strong><small>!{command.command} · {command.description[lang] || command.description.en}</small></span>
                  <em>{enabled ? label('ON', 'مفعّل') : label('OFF', 'متوقف')}</em>
                </label>;
              })}</div>
            </div>)}
          </div>
        </section>

        <section className="home-section">
          <div className="section-heading"><div><h2>🤖 {label('Bot presence', 'حالة البوت')}</h2><p className="lede">{label('Customize the Discord activity shown under the bot name.', 'تخصيص النشاط الظاهر أسفل اسم البوت في Discord.')}</p></div></div>
          <div className="panel">
            <div className="toggle-row"><div><strong>{label('Show activity', 'إظهار النشاط')}</strong><p className="hint">{label('Turn off to clear the bot activity.', 'أوقفها لإخفاء نشاط البوت.')}</p></div><label className="switch"><input type="checkbox" checked={control.presence.enabled} onChange={(e) => patch(['presence', 'enabled'], e.target.checked)} /><span className="track" /></label></div>
            <div className="toggle-row"><div><strong>{label('Rotate default activities', 'تدوير الأنشطة الافتراضية')}</strong><p className="hint">{label('Cycle through the built-in game and help statuses.', 'التبديل بين حالات الألعاب والمساعدة الافتراضية.')}</p></div><label className="switch"><input type="checkbox" checked={control.presence.rotate} onChange={(e) => patch(['presence', 'rotate'], e.target.checked)} /><span className="track" /></label></div>
            {!control.presence.rotate && <><div className="field"><label>{label('Activity text', 'نص النشاط')}</label><input maxLength={80} value={control.presence.text} onChange={(e) => patch(['presence', 'text'], e.target.value)} /></div><div className="field"><label>{label('Activity type', 'نوع النشاط')}</label><select value={control.presence.activityType} onChange={(e) => patch(['presence', 'activityType'], e.target.value)}><option value="Playing">Playing</option><option value="Watching">Watching</option><option value="Listening">Listening</option><option value="Competing">Competing</option></select></div></>}
          </div>
        </section>

        <section className="home-section">
          <div className="section-heading"><div><h2>🚨 {label('Operations alerts', 'تنبيهات التشغيل')}</h2><p className="lede">{label('Send transition alerts to a Discord text channel when the running bot detects Redis degradation or runtime errors. A stopped bot cannot send its own offline alert; use the dashboard heartbeat monitor for that case.', 'إرسال تنبيهات إلى قناة Discord عند اكتشاف تعطل Redis أو زيادة أخطاء التشغيل. لا يستطيع البوت إرسال تنبيه عن توقفه وهو متوقف؛ راقب آخر Heartbeat من الموقع لهذه الحالة.')}</p></div></div>
          <div className="panel">
            <div className="toggle-row"><div><strong>{label('Enable operations alerts', 'تفعيل تنبيهات التشغيل')}</strong><p className="hint">{label('Alerts are sent only when the detected issue state changes, plus one recovery notice.', 'يتم إرسال تنبيه عند تغير حالة المشكلة، ثم إشعار واحد عند عودة الخدمة.')}</p></div><label className="switch"><input type="checkbox" checked={Boolean(control.alerts?.enabled)} onChange={(e) => patch(['alerts', 'enabled'], e.target.checked)} /><span className="track" /></label></div>
            <div className="field"><label>{label('Discord alert channel ID', 'معرّف قناة تنبيهات Discord')}</label><input inputMode="numeric" maxLength={20} placeholder="123456789012345678" value={control.alerts?.channelId || ''} onChange={(e) => patch(['alerts', 'channelId'], e.target.value || null)} /><p className="hint">{label('The bot must be able to view and send messages in this text channel.', 'يجب أن يمتلك البوت صلاحية عرض القناة وإرسال الرسائل فيها.')}</p></div>
            <div className="toggle-row"><div><strong>{label('Alert when primary Redis fails', 'التنبيه عند تعطل Redis الرئيسي')}</strong></div><label className="switch"><input type="checkbox" checked={control.alerts?.primaryRedisOffline !== false} onChange={(e) => patch(['alerts', 'primaryRedisOffline'], e.target.checked)} /><span className="track" /></label></div>
            <div className="toggle-row"><div><strong>{label('Alert when backup Redis fails', 'التنبيه عند تعطل Redis الاحتياطي')}</strong></div><label className="switch"><input type="checkbox" checked={Boolean(control.alerts?.backupRedisOffline)} onChange={(e) => patch(['alerts', 'backupRedisOffline'], e.target.checked)} /><span className="track" /></label></div>
            <div className="field"><label>{label('Runtime error threshold', 'حد أخطاء التشغيل')}</label><input type="number" min="1" max="1000" value={control.alerts?.errorThreshold || 10} onChange={(e) => patch(['alerts', 'errorThreshold'], Math.max(1, Math.min(1000, Number(e.target.value) || 1)))} /></div>
          </div>
        </section>

        <div className="save-bar"><button className="btn glow" type="submit" disabled={saving || !ready}>{saving ? label('Saving…', 'جارٍ الحفظ…') : !ready ? label('Refresh settings before saving', 'حدّث الإعدادات قبل الحفظ') : label('Save global bot settings', 'حفظ إعدادات البوت العامة')}</button></div>
      </form>

      <section className="home-section">
        <div className="section-heading"><div><h2>🧪 {label('Deployment preflight', 'فحص جاهزية النشر')}</h2><p className="lede">{label('Presence checks only; secrets are never returned to the browser.', 'يعرض حالة وجود الإعدادات فقط ولا يكشف أي مفاتيح سرية للمتصفح.')}</p></div></div>
        <div className="panel preflight-grid">{Object.entries({ 'Session encryption secret': preflight?.sessionSecret, 'Discord OAuth credentials': preflight?.discordOAuth, 'Discord bot token': preflight?.botToken, 'Shared Redis credentials': preflight?.redisConfigured, 'Fresh bot heartbeat': preflight?.heartbeatFresh }).map(([name, ok]) => <div key={name}><strong>{label(name, ({'Session encryption secret':'سر تشفير الجلسات','Discord OAuth credentials':'بيانات Discord OAuth','Discord bot token':'توكن بوت Discord','Shared Redis credentials':'بيانات Redis المشتركة','Fresh bot heartbeat':'نبضة بوت حديثة'})[name])}</strong><span className={`status-pill ${ok ? 'online' : 'offline'}`}>{ok ? label('Ready', 'جاهز') : label('Needs attention', 'يحتاج مراجعة')}</span></div>)}</div>
      </section>

      <section className="home-section">
        <div className="section-heading"><div><h2>↩️ {label('Configuration snapshots & rollback', 'نسخ الإعدادات والاستعادة')}</h2><p className="lede">{label('A snapshot is created before each global save or rollback. Up to 20 snapshots are retained for 90 days.', 'يتم إنشاء نسخة قبل كل حفظ أو استعادة. يحتفظ النظام بآخر 20 نسخة لمدة 90 يومًا.')}</p></div></div>
        <div className="panel">{snapshots.length ? snapshots.map((snapshot) => <div className="audit-row" key={snapshot.id}><div><strong>{snapshot.label || label('Configuration snapshot', 'نسخة إعدادات')}</strong><p className="hint">{new Date(snapshot.at).toLocaleString(ar ? 'ar-EG' : 'en-US')} · {label('Actor', 'بواسطة')} {snapshot.actorId || '—'} · <code>{snapshot.id.slice(0, 8)}</code></p></div><button type="button" className="btn secondary" disabled={saving} onClick={() => rollback(snapshot)}>{label('Restore', 'استعادة')}</button></div>) : <p className="empty">{label('No snapshots yet. The next settings save will create one.', 'لا توجد نسخ محفوظة بعد. الحفظ القادم سينشئ أول نسخة.')}</p>}</div>
      </section>

      <section className="home-section"><div className="section-heading"><div><h2>🧾 {label('Control audit history', 'سجل تغييرات التحكم')}</h2><p className="lede">{label('Recent changes made from the website are recorded with the acting Discord account.', 'يتم تسجيل آخر التغييرات من الموقع مع حساب Discord الذي نفذها.')}</p></div></div><div className="panel">{audit.length ? audit.map((entry) => <div className="audit-row" key={entry.id}><div><strong>{entry.scope === 'global' ? label('Global bot settings', 'إعدادات البوت العامة') : `${label('Server', 'السيرفر')} ${entry.guildId}`}</strong><p className="hint">{(entry.changes || []).join(' · ')}</p></div><small>{new Date(entry.at).toLocaleString(ar ? 'ar-EG' : 'en-US')}</small></div>) : <p className="empty">{label('No control changes recorded yet.', 'لا توجد تغييرات مسجلة حتى الآن.')}</p>}</div></section>
      <style jsx>{`.bot-control-status{display:flex;align-items:center;justify-content:space-between;gap:14px;margin:20px 0}.bot-metric-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:12px 0}.bot-metric{display:flex;flex-direction:column;gap:5px}.bot-metric strong{font-size:26px}.bot-metric span{font-size:12px;color:var(--muted)}.redis-health{display:flex;gap:24px;flex-wrap:wrap;margin:12px 0}.redis-health>div{display:flex;align-items:center;gap:10px}.command-group{padding:12px 0;border-bottom:1px solid var(--border)}.command-group:last-child{border-bottom:0}.command-group h3{margin:0 0 10px}.command-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:9px}.command-item{display:flex;align-items:flex-start;gap:9px;padding:11px 12px;border:1px solid var(--border);border-radius:11px;background:var(--panel)}.command-item>span{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0}.command-item small{font-size:11px;color:var(--muted);font-weight:400}.command-item em{font-size:10px;font-style:normal;color:var(--muted);font-weight:800}.bot-control-status h2{margin:5px 0}.toggle-row{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:15px 0;border-bottom:1px solid var(--border)}.toggle-row:last-child{border-bottom:0}.toggle-row strong{display:block}.toggle-row .hint{margin:5px 0 0}.audit-row{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;padding:12px 0;border-bottom:1px solid var(--border)}.audit-row:last-child{border-bottom:0}.audit-row>div{min-width:0}.audit-row .hint{overflow-wrap:anywhere}.audit-row small{color:var(--muted);white-space:nowrap}.preflight-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.preflight-grid>div{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px;border:1px solid var(--border);border-radius:10px}@media(max-width:800px){.bot-metric-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:600px){.bot-control-status,.audit-row{align-items:flex-start;flex-direction:column}.bot-metric-grid{grid-template-columns:1fr}.command-grid{grid-template-columns:1fr}}`}</style>
    </div>
  );
}
