import Link from 'next/link';
import { getOwnerPanelSession } from '../lib/ownerGate';
import { getSession } from '../lib/session';
import { isOwner } from '../lib/owner';
import { remoteGetJSON } from '../lib/redis';
import SiteHeader from '../components/SiteHeader';
import { useLanguage } from '../lib/i18n';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  // The hidden entry point is not an authorization mechanism. Every owner
  // route and API independently checks both the Discord owner identity and
  // the encrypted website-password session on the server.
  if (!isOwner(session)) return { redirect: { destination: '/servers', permanent: false } };
  if (!(await getOwnerPanelSession(req))) return { redirect: { destination: '/owner-login', permanent: false } };

  let heartbeat = null;
  try { heartbeat = await remoteGetJSON('crossover:bot:heartbeat', null); } catch { /* the panel remains usable without telemetry */ }
  const heartbeatFresh = Boolean(heartbeat?.online && Date.now() - Number(heartbeat.at || 0) <= 60_000);
  return {
    props: {
      user: session.user,
      status: {
        online: heartbeatFresh,
        version: String(heartbeat?.version || '—'),
        guilds: Number(heartbeat?.guilds || 0),
        activeMatches: Number(heartbeat?.activeMatches || 0),
        activeThreads: Number(heartbeat?.activeThreads || 0),
        ping: Number.isFinite(Number(heartbeat?.ping)) ? Number(heartbeat.ping) : null,
        primaryRedis: Boolean(heartbeat?.redis?.primary?.online),
        backupRedis: Boolean(heartbeat?.redis?.backup?.online),
        redisReported: Boolean(heartbeat?.redis),
      },
    },
  };
}

const MODULES = [
  {
    group: 'Operations',
    title: 'Live Operations',
    description: 'Monitor bot uptime, Gateway activity, Redis health, interactions, queues and runtime errors.',
    icon: '📡',
    href: '/admin/live',
    tone: 'green',
  },
  {
    group: 'Operations',
    title: 'Complete Bot Control',
    description: 'Manage global features, maintenance mode, command availability, presence and operational alerts.',
    icon: '🎛️',
    href: '/admin/bot',
    tone: 'green',
  },
  {
    group: 'Operations',
    title: 'Crossover Core & Recovery',
    description: 'Inspect database migrations, Core diagnostics, backups, integrity checks and recovery tools.',
    icon: '🧱',
    href: '/admin/core',
    tone: 'blue',
  },
  {
    group: 'Platform & Safety',
    title: 'Platform Analytics',
    description: 'Review aggregate activity and usage trends across the Crossover platform.',
    icon: '📊',
    href: '/admin/analytics',
    tone: 'blue',
  },
  {
    group: 'Platform & Safety',
    title: 'Moderation Center',
    description: 'Review player reports and record moderation decisions with an audit trail.',
    icon: '🛡️',
    href: '/admin/moderation',
    tone: 'amber',
  },
  {
    group: 'Platform & Safety',
    title: 'Ranked Anti-Abuse',
    description: 'Review Ranked integrity signals, restrictions and held match results.',
    icon: '⚖️',
    href: '/admin/anti-abuse',
    tone: 'amber',
  },
  {
    group: 'Player Management',
    title: 'Global Blocklist',
    description: 'Manage platform-wide player restrictions and review blocklist entries.',
    icon: '🚫',
    href: '/owner/blocklist',
    tone: 'red',
  },
  {
    group: 'Player Management',
    title: 'Player Inventory',
    description: 'Inspect player inventory and make owner-authorized balance or item adjustments.',
    icon: '🎒',
    href: '/owner/inventory',
    tone: 'purple',
  },
];

export default function OwnerPanel({ user, status }) {
  const { lang } = useLanguage();
  const ar = lang === 'ar';
  const label = (en, arabic) => ar ? arabic : en;
  const groups = [
    { key: 'Operations', title: label('Operations & Infrastructure', 'التشغيل والبنية التحتية'), subtitle: label('Bot runtime, global configuration and recovery.', 'تشغيل البوت والإعدادات العامة والاستعادة.') },
    { key: 'Platform & Safety', title: label('Platform & Safety', 'المنصة والحماية'), subtitle: label('Platform-wide insight, moderation and Ranked integrity.', 'إحصائيات المنصة والإشراف وسلامة Ranked.') },
    { key: 'Player Management', title: label('Player Management', 'إدارة اللاعبين'), subtitle: label('Global player tools and controlled account adjustments.', 'أدوات اللاعبين العامة وإدارة الحسابات.') },
  ];

  return (
    <div className="shell owner-panel-shell">
      <SiteHeader user={user} active="home" />

      <section className="owner-hero">
        <div className="owner-hero-grid" aria-hidden="true" />
        <div className="owner-hero-copy">
          <span className="owner-eyebrow"><span className="owner-eyebrow-dot" />{label('PRIVATE CONTROL CENTER', 'مركز التحكم الخاص')}</span>
          <h1>{label('Owner Panel', 'لوحة المالك')}</h1>
          <p>{label('One secure place for Crossover operations, platform safety, player management and server administration.', 'مكان واحد لإدارة تشغيل Crossover وحماية المنصة واللاعبين والسيرفرات.')}</p>
          <div className="owner-hero-actions">
            <Link href="/servers" className="btn secondary">🖥️ {label('Manage servers', 'إدارة السيرفرات')}</Link>
            <Link href="/setup" className="btn glow">🧭 {label('Setup wizard', 'معالج الإعداد')}</Link>
          </div>
        </div>
        <div className="owner-hero-mark" aria-hidden="true"><span>✦</span><strong>CTRL</strong><small>CROSSOVER</small></div>
      </section>

      <section className="owner-health-grid" aria-label={label('System status', 'حالة النظام')}>
        <div className="owner-health-card owner-health-main">
          <div className={`owner-health-orb ${status.online ? 'is-online' : 'is-offline'}`} />
          <div><span>{label('BOT STATUS', 'حالة البوت')}</span><strong>{status.online ? label('Operational', 'يعمل') : label('No recent heartbeat', 'لا توجد نبضة حديثة')}</strong><small>{label('Heartbeat freshness window: 60 seconds', 'مدة صلاحية النبضة: 60 ثانية')}</small></div>
        </div>
        <div className="owner-health-card"><span>{label('CONNECTED SERVERS', 'السيرفرات المتصلة')}</span><strong>{status.guilds}</strong><small>{label('Bot version', 'إصدار البوت')} · {status.version}</small></div>
        <div className="owner-health-card"><span>{label('ACTIVE MATCHES', 'المباريات النشطة')}</span><strong>{status.activeMatches}</strong><small>{status.activeThreads} {label('active threads', 'غرف نشطة')}</small></div>
        <div className="owner-health-card"><span>{label('GATEWAY PING', 'زمن استجابة البوابة')}</span><strong>{status.ping == null ? '—' : `${status.ping} ms`}</strong><small>{label('Latest reported latency', 'آخر زمن استجابة مُسجل')}</small></div>
        <div className="owner-health-card owner-redis-card"><span>{label('REDIS HEALTH', 'حالة Redis')}</span><div className="owner-redis-pills"><i className={status.primaryRedis ? 'ok' : 'bad'}>{label('Primary', 'الرئيسي')} · {status.redisReported ? (status.primaryRedis ? label('Online', 'متصل') : label('Offline', 'غير متصل')) : '—'}</i><i className={status.backupRedis ? 'ok' : 'bad'}>{label('Backup', 'الاحتياطي')} · {status.redisReported ? (status.backupRedis ? label('Online', 'متصل') : label('Offline', 'غير متصل')) : '—'}</i></div><small>{label('Reported by the bot heartbeat', 'وفق آخر نبضة من البوت')}</small></div>
      </section>

      {groups.map((group) => (
        <section className="owner-module-section" key={group.key}>
          <div className="owner-section-heading"><div><span>{group.key.toUpperCase()}</span><h2>{group.title}</h2><p>{group.subtitle}</p></div><b>{MODULES.filter((item) => item.group === group.key).length.toString().padStart(2, '0')}</b></div>
          <div className="owner-module-grid">
            {MODULES.filter((item) => item.group === group.key).map((item) => (
              <Link href={item.href} className={`owner-module-card tone-${item.tone}`} key={item.href}>
                <div className="owner-module-top"><span className="owner-module-icon">{item.icon}</span><span className="owner-module-arrow">↗</span></div>
                <h3>{label(item.title, ({ 'Live Operations': 'المراقبة المباشرة', 'Complete Bot Control': 'التحكم الكامل بالبوت', 'Crossover Core & Recovery': 'النظام الأساسي والاستعادة', 'Platform Analytics': 'تحليلات المنصة', 'Moderation Center': 'مركز الإشراف', 'Ranked Anti-Abuse': 'حماية Ranked', 'Global Blocklist': 'قائمة الحظر العامة', 'Player Inventory': 'مقتنيات اللاعبين' })[item.title] || item.title)}</h3>
                <p>{label(item.description, ({ 'Monitor bot uptime, Gateway activity, Redis health, interactions, queues and runtime errors.': 'راقب تشغيل البوت ونشاط Gateway وحالة Redis والتفاعلات وقوائم الانتظار وأخطاء التشغيل.', 'Manage global features, maintenance mode, command availability, presence and operational alerts.': 'تحكم في المميزات العامة ووضع الصيانة والأوامر والحالة والتنبيهات.', 'Inspect database migrations, Core diagnostics, backups, integrity checks and recovery tools.': 'افحص تحديثات قاعدة البيانات وتشخيص Core والنسخ الاحتياطية وفحص السلامة والاستعادة.', 'Review aggregate activity and usage trends across the Crossover platform.': 'راجع نشاط المنصة واتجاهات الاستخدام بشكل إجمالي.', 'Review player reports and record moderation decisions with an audit trail.': 'راجع بلاغات اللاعبين وسجل قرارات الإشراف.', 'Review Ranked integrity signals, restrictions and held match results.': 'راجع إشارات نزاهة Ranked والقيود والنتائج المعلقة.', 'Manage platform-wide player restrictions and review blocklist entries.': 'أدر قيود اللاعبين العامة وراجع قائمة الحظر.', 'Inspect player inventory and make owner-authorized balance or item adjustments.': 'افحص مقتنيات اللاعبين وعدّل الرصيد أو العناصر بصلاحية المالك.' })[item.description] || item.description)}</p>
                <span className="owner-module-open">{label('Open module', 'فتح القسم')} <b>→</b></span>
              </Link>
            ))}
          </div>
        </section>
      ))}

      <section className="owner-admin-shortcut">
        <div className="owner-admin-shortcut-icon">🖥️</div>
        <div><h2>{label('Server administration', 'إدارة السيرفرات')}</h2><p>{label('Server owners and managers can configure their own server, channels, roles, games, Ranked and setup options from the server dashboard.', 'يقدر مالك السيرفر والمديرون ضبط إعدادات السيرفر والقنوات والرتب والألعاب وRanked من لوحة السيرفر.')}</p></div>
        <Link href="/servers" className="btn secondary">{label('Open servers', 'عرض السيرفرات')} ↗</Link>
      </section>

      <p className="owner-panel-footnote">{label('Restricted owner tools. Access is checked on the server for every page and API request.', 'أدوات المالك محمية، ويتم التحقق من الصلاحيات على الخادم في كل صفحة وطلب API.')}</p>

      <style jsx>{`
        .owner-panel-shell{max-width:min(1480px,96vw)}
        .owner-hero{position:relative;isolation:isolate;overflow:hidden;display:flex;align-items:center;justify-content:space-between;gap:26px;min-height:250px;padding:32px 36px;margin:10px 0 20px;border:1px solid var(--border-hover);border-radius:24px;background:radial-gradient(600px 260px at 0% 0%,rgba(63,241,126,.16),transparent 70%),linear-gradient(125deg,var(--panel),rgba(20,24,33,.72));box-shadow:var(--shadow-card)}
        .owner-hero-grid{position:absolute;inset:0;z-index:-1;opacity:.27;background-image:linear-gradient(var(--border) 1px,transparent 1px),linear-gradient(90deg,var(--border) 1px,transparent 1px);background-size:28px 28px;mask-image:linear-gradient(90deg,black,transparent 80%)}
        .owner-hero-copy{max-width:760px}.owner-eyebrow{display:inline-flex;align-items:center;gap:8px;padding:6px 11px;border:1px solid var(--border-hover);border-radius:999px;background:var(--accent-soft);color:var(--accent);font-size:10px;font-weight:900;letter-spacing:.12em}.owner-eyebrow-dot{width:7px;height:7px;border-radius:50%;background:var(--accent);box-shadow:0 0 12px var(--accent)}
        .owner-hero h1{font-size:clamp(32px,5vw,48px);letter-spacing:-.045em;margin:15px 0 8px}.owner-hero p{max-width:64ch;color:var(--muted);margin:0;font-size:14px}.owner-hero-actions{display:flex;flex-wrap:wrap;gap:9px;margin-top:20px}.owner-hero-actions .btn{font-size:13px;padding:10px 15px}
        .owner-hero-mark{width:160px;height:160px;flex:0 0 160px;display:flex;flex-direction:column;align-items:center;justify-content:center;border:1px solid rgba(63,241,126,.25);border-radius:42px;background:linear-gradient(145deg,rgba(63,241,126,.12),rgba(63,241,126,.015));box-shadow:inset 0 0 40px rgba(63,241,126,.05),0 0 55px rgba(63,241,126,.07);transform:rotate(4deg)}.owner-hero-mark span{font-size:36px;color:var(--accent);line-height:1}.owner-hero-mark strong{font-size:23px;letter-spacing:.16em;margin-top:7px}.owner-hero-mark small{font-size:8px;color:var(--muted);letter-spacing:.25em;margin-top:3px}
        .owner-health-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:0 0 34px}.owner-health-card{min-width:0;padding:15px 17px;border:1px solid var(--border);border-radius:15px;background:linear-gradient(145deg,var(--panel),rgba(255,255,255,.012));box-shadow:0 7px 20px rgba(0,0,0,.08)}.owner-health-card>span,.owner-health-main span{display:block;color:var(--muted);font-size:9px;font-weight:900;letter-spacing:.11em}.owner-health-card>strong{display:block;font-size:26px;line-height:1.3;margin:5px 0 1px;font-variant-numeric:tabular-nums}.owner-health-card small,.owner-health-main small{display:block;color:var(--muted);font-size:10px}.owner-health-main{display:flex;align-items:center;gap:12px}.owner-health-main strong{display:block;font-size:15px;margin:3px 0}.owner-health-orb{width:11px;height:11px;flex:0 0 11px;border-radius:50%}.owner-health-orb.is-online{background:#22c55e;box-shadow:0 0 0 5px rgba(34,197,94,.12),0 0 16px rgba(34,197,94,.5)}.owner-health-orb.is-offline{background:#f87171;box-shadow:0 0 0 5px rgba(248,113,113,.11)}.owner-redis-card{grid-column:span 2}.owner-redis-pills{display:flex;flex-wrap:wrap;gap:7px;margin:7px 0}.owner-redis-pills i{font-style:normal;font-size:10px;padding:5px 8px;border:1px solid var(--border);border-radius:999px;color:var(--muted)}.owner-redis-pills i.ok{color:#22c55e;border-color:rgba(34,197,94,.3);background:rgba(34,197,94,.06)}.owner-redis-pills i.bad{color:#f87171;border-color:rgba(248,113,113,.25)}
        .owner-module-section{margin:32px 0}.owner-section-heading{display:flex;justify-content:space-between;align-items:center;gap:14px;margin-bottom:14px}.owner-section-heading>div>span{font-size:9px;font-weight:900;letter-spacing:.16em;color:var(--accent)}.owner-section-heading h2{font-size:21px;margin:3px 0}.owner-section-heading p{font-size:12px;color:var(--muted);margin:0}.owner-section-heading>b{display:grid;place-items:center;width:37px;height:37px;border:1px solid var(--border);border-radius:12px;color:var(--muted);font:700 11px 'JetBrains Mono',monospace}
        .owner-module-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:13px}.owner-module-card{position:relative;display:flex;flex-direction:column;min-height:216px;padding:18px;border:1px solid var(--border);border-radius:17px;background:linear-gradient(145deg,var(--panel),rgba(255,255,255,.014));color:var(--ink);text-decoration:none;transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease}.owner-module-card:hover{transform:translateY(-4px);border-color:var(--border-hover);box-shadow:var(--shadow-card);text-decoration:none}.owner-module-top{display:flex;justify-content:space-between;align-items:center}.owner-module-icon{display:grid;place-items:center;width:43px;height:43px;border:1px solid var(--border);border-radius:13px;background:var(--panel-hover);font-size:21px}.owner-module-arrow{color:var(--muted);font-size:18px;transition:transform .18s ease}.owner-module-card:hover .owner-module-arrow{transform:translate(2px,-2px);color:var(--accent)}.owner-module-card h3{font-size:16px;margin:16px 0 5px}.owner-module-card p{font-size:11.5px;color:var(--muted);line-height:1.55;margin:0 0 15px}.owner-module-open{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:auto;padding-top:11px;border-top:1px solid var(--border);font-size:10px;font-weight:800;color:var(--accent)}.owner-module-open b{font-size:15px}.tone-amber .owner-module-icon{background:rgba(245,158,11,.08);border-color:rgba(245,158,11,.18)}.tone-blue .owner-module-icon{background:rgba(59,130,246,.08);border-color:rgba(59,130,246,.18)}.tone-red .owner-module-icon{background:rgba(248,113,113,.08);border-color:rgba(248,113,113,.18)}.tone-purple .owner-module-icon{background:rgba(168,85,247,.08);border-color:rgba(168,85,247,.18)}
        .owner-admin-shortcut{display:flex;align-items:center;gap:15px;padding:18px 20px;margin-top:35px;border:1px solid var(--border);border-radius:17px;background:var(--panel)}.owner-admin-shortcut-icon{display:grid;place-items:center;width:46px;height:46px;flex:0 0 46px;border-radius:13px;background:var(--accent-soft);font-size:22px}.owner-admin-shortcut>div:nth-child(2){flex:1;min-width:0}.owner-admin-shortcut h2{margin:0 0 3px}.owner-admin-shortcut p{margin:0;color:var(--muted);font-size:11.5px}.owner-admin-shortcut .btn{white-space:nowrap;padding:9px 13px;font-size:12px}.owner-panel-footnote{text-align:center;color:var(--muted);font-size:10px;margin:22px 0 0}
        @media(max-width:1000px){.owner-module-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.owner-health-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.owner-redis-card{grid-column:span 2}}
        @media(max-width:620px){.owner-hero{min-height:0;padding:24px 20px}.owner-hero-mark{display:none}.owner-hero h1{font-size:34px}.owner-module-grid{grid-template-columns:1fr}.owner-module-card{min-height:190px}.owner-health-grid{gap:8px}.owner-health-card{padding:12px}.owner-health-card>strong{font-size:21px}.owner-redis-card{grid-column:span 2}.owner-admin-shortcut{align-items:flex-start;flex-wrap:wrap}.owner-admin-shortcut>div:nth-child(2){flex-basis:calc(100% - 65px)}.owner-admin-shortcut .btn{width:100%;justify-content:center}}
      `}</style>
    </div>
  );
}
