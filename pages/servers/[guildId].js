import { useState } from 'react';
import { getSession } from '../../lib/session';
import { userCanManageGuild, fetchGuildTextChannels, fetchUserGuilds } from '../../lib/discord';
import { getGuildSettings, getGuildStats, getGuildLeaderboard, getBotControlGuild } from '../../lib/redis';
import { fetchGuildRoles } from '../../lib/discord';
import botControlSchema from '../../../../shared/botControl';
import { useLanguage } from '../../lib/i18n';
import LanguageSwitcher from '../../components/LanguageSwitcher';

export async function getServerSideProps({ req, params }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };

  const { guildId } = params;
  const allowed = await userCanManageGuild(session.accessToken, guildId);
  if (!allowed) return { redirect: { destination: '/servers', permanent: false } };

  const [settings, channels, roles, control, userGuilds, stats, leaderboard] = await Promise.all([
    getGuildSettings(guildId),
    fetchGuildTextChannels(guildId),
    fetchGuildRoles(guildId),
    getBotControlGuild(guildId),
    fetchUserGuilds(session.accessToken),
    getGuildStats(guildId),
    getGuildLeaderboard(guildId),
  ]);
  const guild = userGuilds.find((g) => g.id === guildId);

  return {
    props: {
      user: session.user,
      guildId,
      guildName: guild?.name || 'This server',
      initialSettings: settings,
      initialControl: control,
      channels: channels.map((c) => ({ id: c.id, name: c.name })),
      roles: roles.filter((role) => role.id !== guildId && !role.managed).map((role) => ({ id: role.id, name: role.name, position: role.position })),
      games: botControlSchema.GAME_ENTRIES.map((entry) => ({ id: entry.id, title: { ar: entry.title.ar, en: entry.title.en } })),
      commands: botControlSchema.MANAGEABLE_COMMAND_ENTRIES.map((entry) => ({ id: entry.id, command: entry.command, category: entry.category, title: entry.title, description: entry.description })),
      stats,
      leaderboard,
    },
  };
}

export default function GuildSettings({ user, guildId, guildName, initialSettings, initialControl, channels, roles, games, commands, stats, leaderboard }) {
  const { t, lang } = useLanguage();
  const [prefix, setPrefix] = useState(initialSettings.prefix);
  const [prefixIsCustom, setPrefixIsCustom] = useState(Boolean(initialSettings.hasCustomPrefix));
  const [hasSavedCustomPrefix, setHasSavedCustomPrefix] = useState(Boolean(initialSettings.hasCustomPrefix));
  const [language, setLanguage] = useState(initialSettings.language);
  const [onlineEnabled, setOnlineEnabled] = useState(initialSettings.onlineEnabled);
  const [channelId, setChannelId] = useState(initialSettings.room.channelId || '');
  const [renameTo, setRenameTo] = useState(initialSettings.room.name);
  const [rankedChannelId, setRankedChannelId] = useState(initialSettings.rankedRoom?.channelId || '');
  const [rankedEnabled, setRankedEnabled] = useState(initialControl.rankedEnabled !== false);
  const [disabledGames, setDisabledGames] = useState(initialControl.disabledGames || []);
  const [disabledCommands, setDisabledCommands] = useState(initialControl.disabledCommands || []);
  const [modLogChannelId, setModLogChannelId] = useState(initialControl.modLogChannelId || '');
  const [staffRoleIds, setStaffRoleIds] = useState(initialControl.staffRoleIds || []);
  const [status, setStatus] = useState(null); // { type: 'ok' | 'error', text }
  const [saving, setSaving] = useState(false);
  const label = (en, ar) => lang === 'ar' ? ar : en;

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setStatus(null);
    try {
      const res = await fetch(`/api/settings/${guildId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: !prefixIsCustom && hasSavedCustomPrefix ? 'resetPrefix' : undefined, prefix: prefixIsCustom ? prefix : undefined, language, onlineEnabled, channelId: channelId || undefined, renameTo, rankedChannelId, control: { rankedEnabled, disabledGames, disabledCommands, modLogChannelId: modLogChannelId || null, staffRoleIds } }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t.saveFailed);
      setHasSavedCustomPrefix(prefixIsCustom);
      setStatus({ type: 'ok', text: t.savedOk });
    } catch (err) {
      setStatus({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="shell">
      <div className="topline fade-in-down">
        <div className="brand">
          Crossover <span>{t.brandSuffix}</span>
        </div>
        <div className="topline-right">
          <LanguageSwitcher />
          <div className="user-chip">
            {user.username}
            <form method="post" action="/api/auth/logout" style={{ display: 'inline' }}><button type="submit" className="account-signout-inline">{t.signOut}</button></form>
          </div>
        </div>
      </div>

      <a href="/servers" className="back-link fade-in-up">← {t.allServers}</a>
      <h1 className="page-title fade-in-up d1">{guildName}</h1>
      <p className="lede fade-in-up d1">{t.changesLive}</p>

      <div className="stats-row fade-in-up d2">
        <div className="stat-box">
          <div className="stat-num">{stats.today}</div>
          <div className="stat-label">{t.gamesToday}</div>
        </div>
        <div className="stat-box">
          <div className="stat-num">{stats.last7Days}</div>
          <div className="stat-label">{t.last7Days}</div>
        </div>
      </div>

      <div className="field fade-in-up d2">
        <label>{t.leaderboard}</label>
        {leaderboard.rows.length === 0 ? (
          <div className="empty">{t.noScores}</div>
        ) : (
          <table className="board">
            <tbody>
              {leaderboard.rows.map((row, i) => (
                <tr key={row.userId} className="stagger-in" style={{ animationDelay: `${Math.min(i, 10) * 0.04}s` }}>
                  <td className="rank">{i + 1}</td>
                  <td className="name">{row.name}</td>
                  <td className="pts">{row.points} pts</td>
                  <td className="wl">{row.w}W/{row.l}L</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {leaderboard.total > leaderboard.rows.length && (
          <div className="hint">{t.rankedTotal(leaderboard.total, leaderboard.rows.length)}</div>
        )}
      </div>

      {status && <div className={`banner ${status.type} fade-in-up`}>{status.text}</div>}

      <form onSubmit={handleSave} className="fade-in-up d3">
        <div className="field">
          <label htmlFor="prefix">{t.commandPrefix}</label>
          <input
            id="prefix"
            type="text"
            value={prefix}
            maxLength={5}
            onChange={(e) => { setPrefix(e.target.value); setPrefixIsCustom(true); }}
          />
          <div className="hint">{t.prefixExample(prefix || initialSettings.defaultPrefix || '!')} · {prefixIsCustom ? label('Custom for this server', 'مخصصة لهذا السيرفر') : `${label('Using global default', 'تستخدم الافتراضي العام')}: ${initialSettings.defaultPrefix || '!'}`}</div>
          {prefixIsCustom && <button type="button" className="btn secondary" onClick={() => { setPrefix(initialSettings.defaultPrefix || '!'); setPrefixIsCustom(false); }}>{label('Use global default prefix', 'استخدام البادئة الافتراضية العامة')}</button>}
        </div>

        <div className="field">
          <label htmlFor="language">{t.language}</label>
          <select id="language" value={language} onChange={(e) => setLanguage(e.target.value)}>
            <option value="en">{t.english}</option>
            <option value="ar">{t.arabic}</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="channel">{t.gameRoomChannel}</label>
          <select
            id="channel"
            value={channelId}
            onChange={(e) => {
              setChannelId(e.target.value);
              const chosen = channels.find((c) => c.id === e.target.value);
              if (chosen) setRenameTo(chosen.name);
            }}
          >
            <option value="">{t.unchanged}</option>
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                #{c.name}
              </option>
            ))}
          </select>
          <div className="hint">{t.channelHint}</div>
        </div>

        {channelId && (
          <div className="field fade-in-up">
            <label htmlFor="renameTo">{t.renameTo}</label>
            <input id="renameTo" type="text" value={renameTo} onChange={(e) => setRenameTo(e.target.value)} />
          </div>
        )}

        <div className="field">
          <label htmlFor="rankedChannel">{label('Ranked room channel', 'قناة الرانكد')}</label>
          <select id="rankedChannel" value={rankedChannelId} onChange={(e) => setRankedChannelId(e.target.value)}>
            <option value="">{label('Use or create #cross-ranked', 'استخدم أو أنشئ #cross-ranked')}</option>
            {channels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
          </select>
          <div className="hint">{label('Ranked challenge posts and match threads use this channel.', 'دعوات الرانكد ومحادثات المباريات تستخدم هذه القناة.')}</div>
        </div>

        <div className="toggle-row">
          <div>
            <h2>{t.crossServerPlay}</h2>
            <div className="hint no-top">{t.crossServerHint}</div>
          </div>
          <label className="switch">
            <input type="checkbox" checked={onlineEnabled} onChange={(e) => setOnlineEnabled(e.target.checked)} />
            <span className="track" />
          </label>
        </div>

        <section className="panel guild-control-panel">
          <div className="section-heading">
            <div>
              <h2>🎛️ {label('Bot Features & Permissions', 'مميزات البوت والصلاحيات')}</h2>
              <p className="hint">{label('Changes are saved centrally and picked up by the bot within about 15 seconds.', 'يتم حفظ التغييرات مركزيًا ويستقبلها البوت خلال 15 ثانية تقريبًا.')}</p>
            </div>
          </div>
          <div className="toggle-row">
            <div><h3>{label('Ranked matchmaking', 'المطابقة التنافسية Ranked')}</h3><div className="hint no-top">{label('Allow players in this server to join Ranked queues.', 'السماح للاعبين في هذا السيرفر بدخول قوائم Ranked.')}</div></div>
            <label className="switch"><input type="checkbox" checked={rankedEnabled} onChange={(e) => setRankedEnabled(e.target.checked)} /><span className="track" /></label>
          </div>
          <div className="field">
            <label>{label('Enabled games', 'الألعاب المفعّلة')}</label>
            <p className="hint">{label('Turn off only the games you do not want in this server. Unchecked games remain available.', 'أوقف الألعاب التي لا تريدها في هذا السيرفر فقط. الألعاب غير المحددة ستظل متاحة.')}</p>
            <div className="game-control-grid">
              {games.map((game) => {
                const enabled = !disabledGames.includes(game.id);
                return <label className="game-control-item" key={game.id}>
                  <input type="checkbox" checked={enabled} onChange={(e) => setDisabledGames((current) => e.target.checked ? current.filter((id) => id !== game.id) : [...current, game.id])} />
                  <span>{game.title[lang] || game.title.en}</span>
                  <small>{enabled ? label('ON', 'مفعلة') : label('OFF', 'متوقفة')}</small>
                </label>;
              })}
            </div>
          </div>
          <div className="field">
            <label>{label('Command access', 'التحكم في الأوامر')}</label>
            <p className="hint">{label('Disable individual public commands for this server. Help, safety and server-recovery commands stay available.', 'أوقف أوامر عامة محددة داخل هذا السيرفر. تظل أوامر المساعدة والأمان واستعادة إعدادات السيرفر متاحة.')}</p>
            <div className="command-control-grid">
              {commands.map((command) => {
                const enabled = !disabledCommands.includes(command.id);
                return <label className="command-control-item" key={command.id}>
                  <input type="checkbox" checked={enabled} onChange={(e) => setDisabledCommands((current) => e.target.checked ? current.filter((id) => id !== command.id) : [...current, command.id])} />
                  <span><strong>{command.title[lang] || command.title.en}</strong><small>{command.description[lang] || command.description.en}</small></span>
                  <em>{enabled ? label('ON', 'مفعّل') : label('OFF', 'متوقف')}</em>
                </label>;
              })}
            </div>
          </div>
          <div className="field">
            <label htmlFor="modLogChannel">{label('Moderation & error log channel', 'قناة سجلات الإشراف والأخطاء')}</label>
            <select id="modLogChannel" value={modLogChannelId} onChange={(e) => setModLogChannelId(e.target.value)}>
              <option value="">{label('Disabled', 'غير مفعّلة')}</option>
              {channels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
            </select>
            <div className="hint">{label('The bot posts command errors and control-policy blocks here. No message transcripts are copied.', 'يرسل البوت أخطاء تنفيذ الأوامر ومحاولات تجاوز إعدادات التحكم هنا. لا يتم نسخ محادثات اللاعبين.')}</div>
          </div>
          <div className="field">
            <label htmlFor="staffRoles">{label('Trusted staff roles', 'رتب فريق الإشراف الموثوقة')}</label>
            <select id="staffRoles" multiple value={staffRoleIds} onChange={(e) => setStaffRoleIds(Array.from(e.target.selectedOptions).map((option) => option.value))}>
              {roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
            </select>
            <div className="hint">{label('Members with these roles may open the bot settings panel. Discord Server Owner and Administrator remain authorized automatically.', 'أعضاء هذه الرتب يمكنهم فتح لوحة إعدادات البوت. يظل مالك السيرفر وكل من لديه Administrator مخولًا تلقائيًا.')}</div>
          </div>
        </section>

        <div className="save-bar">
          <button className="btn glow" type="submit" disabled={saving}>
            {saving ? t.saving : t.saveChanges}
          </button>
        </div>
      </form>
      <style jsx>{`.guild-control-panel{margin-top:24px;padding:22px}.guild-control-panel h3{margin:0 0 5px;font-size:15px}.game-control-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:9px}.game-control-item{display:flex;align-items:center;gap:9px;padding:11px 12px;border:1px solid var(--border);border-radius:11px;background:var(--panel)}.game-control-item span{flex:1}.game-control-item small{font-size:10px;color:var(--muted);font-weight:800}.guild-control-panel select[multiple]{min-height:145px}.command-control-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:9px}.command-control-item{display:flex;align-items:flex-start;gap:9px;padding:11px 12px;border:1px solid var(--border);border-radius:11px;background:var(--panel)}.command-control-item>span{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0}.command-control-item small{font-size:11px;color:var(--muted);font-weight:400}.command-control-item em{font-size:10px;font-style:normal;color:var(--muted);font-weight:800}.guild-control-panel .toggle-row{border-top:1px solid var(--border);padding:16px 0;margin-top:8px}@media(max-width:600px){.guild-control-panel{padding:15px}.game-control-grid,.command-control-grid{grid-template-columns:1fr}}`}</style>
    </div>
  );
}
