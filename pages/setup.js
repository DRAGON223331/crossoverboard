import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { getSession } from '../lib/session';
import { fetchManageableMutualGuilds, guildIconUrl } from '../lib/discord';
import { useLanguage } from '../lib/i18n';
import SiteHeader from '../components/SiteHeader';
import botControlSchema from '../shared/botControl';

export async function getServerSideProps({ req }) {
  const session = await getSession(req);
  if (!session) return { redirect: { destination: '/', permanent: false } };
  try {
    const guilds = await fetchManageableMutualGuilds(session.accessToken);
    return { props: { user: session.user, guilds: guilds.map((g) => ({ id: g.id, name: g.name, icon: guildIconUrl(g) })), games: botControlSchema.GAME_ENTRIES.map((game) => ({ id: game.id, title: game.title, description: game.description })) } };
  } catch (error) {
    return { props: { user: session.user, guilds: [], games: [], loadError: error.message || 'Could not load manageable servers.' } };
  }
}

const DEFAULT_GAMES = ['xo', 'connect4', 'ships', 'memory', 'chess', 'rps', 'fast', 'flag', 'trivia', 'word', 'math', 'mafia', 'chairs'];

export default function ServerSetupWizard({ user, guilds = [], games = [], loadError }) {
  const { lang, tx } = useLanguage();
  const ar = lang === 'ar';
  const t = (en, arabic) => ar ? arabic : en;
  const [guildId, setGuildId] = useState(guilds[0]?.id || '');
  const [guildData, setGuildData] = useState(null);
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState(false);
  const [result, setResult] = useState(null);
  const [language, setLanguage] = useState(ar ? 'ar' : 'en');
  const [prefix, setPrefix] = useState('!');
  const [gameRoomChoice, setGameRoomChoice] = useState('create');
  const [gameRoomName, setGameRoomName] = useState('crossgames');
  const [rankedRoomChoice, setRankedRoomChoice] = useState('create');
  const [rankedRoomName, setRankedRoomName] = useState('cross-ranked');
  const [logRoomChoice, setLogRoomChoice] = useState('none');
  const [logRoomName, setLogRoomName] = useState('cross-logs');
  const [rankedEnabled, setRankedEnabled] = useState(true);
  const [crossServerEnabled, setCrossServerEnabled] = useState(true);
  const [enabledGames, setEnabledGames] = useState(DEFAULT_GAMES);
  const [staffRoleIds, setStaffRoleIds] = useState([]);

  const selectedGuild = guilds.find((g) => g.id === guildId);
  const channels = guildData?.channels || [];
  const roles = guildData?.roles || [];
  const selectedGamesCount = enabledGames.length;

  async function loadGuild(id) {
    if (!id) return;
    setLoading(true); setStatus(''); setError(false); setResult(null); setGuildData(null);
    try {
      const response = await fetch(`/api/setup/${id}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load this server.');
      setGuildData(data);
      setLanguage(data.settings?.language || 'en');
      setPrefix(data.settings?.prefix || '!');
      setGameRoomChoice(data.settings?.room?.channelId || 'create');
      setGameRoomName(data.settings?.room?.name || 'crossgames');
      setRankedRoomChoice(data.settings?.rankedRoom?.channelId || 'create');
      setRankedRoomName(data.settings?.rankedRoom?.name || 'cross-ranked');
      setRankedEnabled(data.control?.rankedEnabled !== false);
      setCrossServerEnabled(data.settings?.onlineEnabled !== false);
      setEnabledGames((data.control?.disabledGames?.length ? DEFAULT_GAMES.filter((id) => !data.control.disabledGames.includes(id)) : DEFAULT_GAMES).filter((id) => games.some((game) => game.id === id)));
      setStaffRoleIds(data.control?.staffRoleIds || []);
      setLogRoomChoice(data.control?.modLogChannelId || 'none');
    } catch (err) { setStatus(tx(err.message)); setError(true); }
    finally { setLoading(false); }
  }

  useEffect(() => { if (guildId) loadGuild(guildId); }, [guildId]);

  function toggleGame(id, enabled) {
    setEnabledGames((current) => enabled ? [...new Set([...current, id])] : current.filter((item) => item !== id));
  }

  async function submit(e) {
    e.preventDefault();
    if (step < 3) { setStep(step + 1); setStatus(''); return; }
    if (!guildId) return;
    setSaving(true); setStatus(''); setError(false); setResult(null);
    try {
      const response = await fetch(`/api/setup/${guildId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        language, prefix, gameRoomChoice, gameRoomName, rankedRoomChoice, rankedRoomName,
        logRoomChoice, logRoomName, rankedEnabled, crossServerEnabled, enabledGames, staffRoleIds,
      }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not complete the setup.');
      setResult(data);
      setStatus(t('Server setup completed successfully.', 'تم إعداد السيرفر بنجاح.'));
    } catch (err) { setStatus(tx(err.message)); setError(true); }
    finally { setSaving(false); }
  }

  const choiceOptions = (includeCreate = true, includeNone = false) => <>
    {includeNone && <option value="none">{t('No channel', 'بدون قناة')}</option>}
    {includeCreate && <option value="create">{t('Create or reuse default channel', 'إنشاء قناة أو استخدام الافتراضية')}</option>}
    {channels.map((channel) => <option key={channel.id} value={channel.id}>#{channel.name}</option>)}
  </>;

  return <div className="shell">
    <SiteHeader user={user} active="servers" />
    <Link href="/servers" className="back-link">← {t('All servers', 'كل السيرفرات')}</Link>
    <p className="kicker">{t('SERVER ONBOARDING', 'إعداد السيرفر')}</p>
    <h1 className="page-title">🧭 {t('Crossover Setup Wizard', 'معالج إعداد Crossover')}</h1>
    <p className="lede">{t('Configure language, game rooms, Ranked, staff roles and cross-server play in one guided flow. Existing channels can be reused; the wizard does not delete or rename your channels.', 'اضبط اللغة وغرف الألعاب وRanked ورتب المشرفين واللعب بين السيرفرات في خطوات واحدة. يمكنك استخدام قنواتك الحالية، والمعالج لا يحذف أو يعيد تسمية أي قناة.')}</p>
    {loadError && <div className="banner error">{loadError}</div>}
    {!guilds.length && <div className="panel empty">{t('No manageable server with Crossover installed was found. Invite the bot or grant Manage Server permissions first.', 'لم يتم العثور على سيرفر تديره ومثبت فيه Crossover. أضف البوت أو امنح حسابك صلاحية إدارة السيرفر أولًا.')}</div>}
    {!!guilds.length && <>
      <div className="wizard-steps">{[t('Server & language', 'السيرفر واللغة'), t('Channels', 'القنوات'), t('Features & review', 'المميزات والمراجعة')].map((name, index) => <button key={name} type="button" className={`wizard-step ${step === index + 1 ? 'active' : step > index + 1 ? 'complete' : ''}`} onClick={() => setStep(index + 1)}><span>{index + 1}</span>{name}</button>)}</div>
      {status && <div className={`banner ${error ? 'error' : 'info'}`} role="status">{status}</div>}
      {loading && <div className="panel empty">{t('Loading Discord settings…', 'جارٍ تحميل إعدادات Discord…')}</div>}
      {result && <div className="panel setup-result"><h2>✅ {t('Setup complete', 'اكتمل الإعداد')}</h2><p>#{result.gameRoom?.name} · {result.rankedRoom ? `#${result.rankedRoom.name}` : t('Ranked disabled', 'Ranked متوقف')} · {result.logRoom ? `#${result.logRoom.name}` : t('No log channel', 'بدون قناة سجلات')}</p><Link href={`/servers/${guildId}`} className="btn glow">{t('Open server settings', 'فتح إعدادات السيرفر')}</Link></div>}
      <form className="panel wizard-panel" onSubmit={submit}>
        {step === 1 && <>
          <h2>1. {t('Choose server and language', 'اختيار السيرفر واللغة')}</h2>
          <div className="field"><label>{t('Discord server', 'سيرفر Discord')}</label><select value={guildId} onChange={(e) => setGuildId(e.target.value)}>{guilds.map((guild) => <option key={guild.id} value={guild.id}>{guild.name}</option>)}</select></div>
          <div className="field"><label>{t('Bot language', 'لغة البوت')}</label><select value={language} onChange={(e) => setLanguage(e.target.value)}><option value="ar">العربية</option><option value="en">English</option></select><p className="hint">{t('All server-facing bot messages follow this setting.', 'رسائل البوت الموجهة للسيرفر ستتبع هذا الاختيار.')}</p></div>
          <div className="field"><label>{t('Command prefix', 'بادئة الأوامر')}</label><input maxLength={5} value={prefix} onChange={(e) => setPrefix(e.target.value)} /><p className="hint">{t('Use 1–5 visible characters, without spaces.', 'استخدم من حرف إلى خمسة أحرف ظاهرة بدون مسافات.')}</p></div>
        </>}
        {step === 2 && <>
          <h2>2. {t('Choose game and log channels', 'اختيار قنوات الألعاب والسجلات')}</h2>
          <div className="field"><label>{t('Game room', 'غرفة الألعاب')}</label><select value={gameRoomChoice} onChange={(e) => setGameRoomChoice(e.target.value)}>{choiceOptions(true, false)}</select>{gameRoomChoice === 'create' && <input className="channel-name" value={gameRoomName} onChange={(e) => setGameRoomName(e.target.value)} placeholder="crossgames" />}</div>
          <div className="field"><label>{t('Ranked room', 'غرفة Ranked')}</label><select value={rankedRoomChoice} onChange={(e) => setRankedRoomChoice(e.target.value)}>{choiceOptions(true, false)}</select>{rankedRoomChoice === 'create' && <input className="channel-name" value={rankedRoomName} onChange={(e) => setRankedRoomName(e.target.value)} placeholder="cross-ranked" />}</div>
          <div className="field"><label>{t('Moderation log channel (optional)', 'قناة سجلات الإشراف (اختيارية)')}</label><select value={logRoomChoice} onChange={(e) => setLogRoomChoice(e.target.value)}>{choiceOptions(true, true)}</select>{logRoomChoice === 'create' && <input className="channel-name" value={logRoomName} onChange={(e) => setLogRoomName(e.target.value)} placeholder="cross-logs" />}</div>
          <p className="hint">{t('The bot needs View Channel and Send Messages access to each selected channel.', 'يحتاج البوت إلى صلاحية عرض القناة وإرسال الرسائل في كل قناة تختارها.')}</p>
        </>}
        {step === 3 && <>
          <h2>3. {t('Enable features and review', 'تفعيل المميزات والمراجعة')}</h2>
          <div className="toggle-row"><div><strong>{t('Ranked matchmaking', 'المطابقة التنافسية Ranked')}</strong><p className="hint">{t('Enable new Ranked queues for this server.', 'السماح بطوابير ومباريات Ranked الجديدة في هذا السيرفر.')}</p></div><label className="switch"><input type="checkbox" checked={rankedEnabled} onChange={(e) => setRankedEnabled(e.target.checked)} /><span className="track" /></label></div>
          <div className="toggle-row"><div><strong>{t('Cross-server play', 'اللعب بين السيرفرات')}</strong><p className="hint">{t('Allow players to challenge users in other opted-in servers.', 'السماح للاعبين بتحدي مستخدمين من سيرفرات أخرى مشتركة.')}</p></div><label className="switch"><input type="checkbox" checked={crossServerEnabled} onChange={(e) => setCrossServerEnabled(e.target.checked)} /><span className="track" /></label></div>
          <div className="field"><label>{t('Enabled games', 'الألعاب المفعّلة')}</label><div className="game-options">{games.map((game) => <label key={game.id}><input type="checkbox" checked={enabledGames.includes(game.id)} onChange={(e) => toggleGame(game.id, e.target.checked)} /><span>{game.title?.[lang] || game.title?.en || game.id}</span></label>)}</div><p className="hint">{selectedGamesCount} / {games.length} {t('games enabled', 'لعبة مفعّلة')}</p></div>
          <div className="field"><label>{t('Trusted staff roles', 'رتب المشرفين الموثوقة')}</label><select multiple size={Math.min(8, Math.max(3, roles.length))} value={staffRoleIds} onChange={(e) => setStaffRoleIds(Array.from(e.target.selectedOptions).map((option) => option.value))}>{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select><p className="hint">{t('These roles are saved for server moderation checks; no Discord role permissions are changed.', 'تُحفظ هذه الرتب لاستخدامها في فحوص الإشراف، ولا يتم تغيير صلاحيات Discord نفسها.')}</p></div>
          <div className="review-box"><strong>{t('Setup summary', 'ملخص الإعداد')}</strong><span>{selectedGuild?.name} · {language === 'ar' ? 'العربية' : 'English'} · {t('Prefix', 'البادئة')}: <code>{prefix}</code></span><span>{t('Games', 'الألعاب')}: {selectedGamesCount} · Ranked: {rankedEnabled ? 'ON' : 'OFF'} · Cross-server: {crossServerEnabled ? 'ON' : 'OFF'}</span></div>
        </>}
        <div className="wizard-actions">{step > 1 && <button type="button" className="btn secondary" disabled={saving} onClick={() => setStep(step - 1)}>{t('Back', 'رجوع')}</button>}<span />{step < 3 ? <button type="submit" className="btn glow" disabled={loading}>{t('Continue', 'متابعة')}</button> : <button type="submit" className="btn glow" disabled={saving || loading || !guildData}>{saving ? t('Applying…', 'جارٍ التطبيق…') : t('Apply server setup', 'تطبيق إعداد السيرفر')}</button>}</div>
      </form>
    </>}
    <style jsx>{`.wizard-steps{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:24px 0}.wizard-step{display:flex;align-items:center;gap:9px;padding:12px;border:1px solid var(--border);border-radius:12px;background:var(--panel);color:var(--muted);font:inherit;text-align:left}.wizard-step span{display:grid;place-items:center;width:25px;height:25px;border:1px solid var(--border);border-radius:50%;font-size:12px}.wizard-step.active{border-color:var(--accent);color:var(--text)}.wizard-step.complete{color:#22c55e}.wizard-panel{display:grid;gap:18px}.wizard-panel h2{margin:0}.wizard-panel .field{display:grid;gap:8px}.wizard-panel select,.wizard-panel input:not([type=checkbox]){width:100%;min-height:42px;border:1px solid var(--border);border-radius:9px;background:var(--surface);color:var(--text);padding:9px 11px;font:inherit}.wizard-panel select[multiple]{height:auto}.channel-name{margin-top:7px}.game-options{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px}.game-options label{display:flex;align-items:center;gap:9px;padding:9px;border:1px solid var(--border);border-radius:9px}.review-box{display:grid;gap:8px;padding:14px;border:1px solid var(--border);border-radius:10px;background:var(--surface)}.wizard-actions{display:flex;justify-content:space-between;align-items:center;gap:10px}.setup-result{margin:16px 0}.setup-result p{margin:5px 0 14px;color:var(--muted)}@media(max-width:650px){.wizard-steps{grid-template-columns:1fr}.wizard-step{padding:9px}.wizard-actions{flex-wrap:wrap}}`}</style>
  </div>;
}
