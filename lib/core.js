const crypto = require('crypto');
const {
  remoteGetJSON, remoteSetJSON, remotePipeline,
  publicPlayerId, getGuildStats, getRedisDiagnostics,
} = require('./redis');
const { KEYS: PLATFORM_KEYS } = require('./platform');
const backupManifest = require('../../../shared/backup-manifest.json');
const BACKUP_DATA_KEYS = Object.freeze(backupManifest.keys.slice());

const KEYS = Object.freeze({
  schema: 'crossover:core:schema',
  activity: 'crossover:social:activity',
  parties: 'crossover:social:parties',
  partyMembers: 'crossover:social:party-memberships',
  showcases: 'crossover:social:showcases',
  notifications: 'crossover:social:notifications',
  wars: 'crossover:arena:server-wars',
  referee: 'crossover:arena:referee',
  achievements: 'crossover:community:server-achievements',
  fraud: 'crossover:core:fraud',
  metrics: 'crossover:core:metrics',
  backups: 'crossover:core:backups:index',
  translationAudit: 'crossover:core:translation-audit',
  botMetrics: 'crossover:bot:metrics',
});

const DATA_KEYS = BACKUP_DATA_KEYS;
const MIGRATION_V1_DEFAULTS = Object.freeze({
  [KEYS.fraud]: {}, [KEYS.metrics]: {}, [KEYS.backups]: [],
});
const MIGRATION_V2_DEFAULTS = Object.freeze({
  [KEYS.activity]: [], [KEYS.parties]: {}, [KEYS.partyMembers]: {}, [KEYS.showcases]: {},
  [KEYS.notifications]: {}, [KEYS.wars]: {}, [KEYS.referee]: {}, [KEYS.achievements]: {},
});
const MIGRATION_V3_DEFAULTS = Object.freeze({ [KEYS.translationAudit]: { locale: 'ar', count: 0, totalOccurrences: 0, samples: [] } });
const MIGRATION_V4_DEFAULTS = Object.freeze({
  'crossover:bot:control:guilds': {},
  'crossover:bot:control:global': {},
  'crossover:bot:control:audit': [],
});

function obj(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
function arr(value) { return Array.isArray(value) ? value : []; }
function cleanText(value, max = 160) { return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max); }
function parseReply(value) {
  if (typeof value === 'string') { try { return JSON.parse(value); } catch { return null; } }
  return value && typeof value === 'object' ? value : null;
}

function getScheduledOccurrenceTimes(event) {
  const startAt = Number(event?.startsAt || 0);
  if (!Number.isFinite(startAt) || startAt <= 0) return [];
  const frequency = ['weekly', 'monthly'].includes(event?.recurrence?.frequency) ? event.recurrence.frequency : null;
  const count = frequency ? Math.max(2, Math.min(12, Number(event?.recurrence?.count || 2))) : 1;
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(startAt);
    if (frequency === 'weekly') date.setTime(date.getTime() + index * 7 * 24 * 60 * 60 * 1000);
    if (frequency === 'monthly' && index > 0) {
      const day = date.getUTCDate();
      date.setUTCDate(1);
      date.setUTCMonth(date.getUTCMonth() + index);
      const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
      date.setUTCDate(Math.min(day, lastDay));
    }
    return date.getTime();
  });
}
async function runScript(script, keys, args = []) {
  const reply = await remotePipeline([['EVAL', script, String(keys.length), ...keys, ...args.map((x) => String(x))]]);
  const result = parseReply(reply?.[0]);
  if (!result) throw new Error('The shared data store returned an invalid response.');
  if (result.ok === false) {
    const error = new Error(result.message || result.code || 'The requested action was rejected.');
    error.code = result.code;
    throw error;
  }
  return result;
}

const MIGRATION_SCRIPT = `
local version=tonumber(redis.call('GET',KEYS[1]) or '0') or 0
local previous=version
local first=cjson.decode(ARGV[1]); local second=cjson.decode(ARGV[2]); local third=cjson.decode(ARGV[3]); local fourth=cjson.decode(ARGV[4]); local target=tonumber(ARGV[5])
local function initializeMissing(defaults)
  for key,value in pairs(defaults) do
    if redis.call('EXISTS',key)==0 then redis.call('SET',key,cjson.encode(value)) end
  end
end
if version<1 then
  initializeMissing(first); version=1; redis.call('SET',KEYS[1],'1')
end
if version<2 then
  initializeMissing(second); version=2; redis.call('SET',KEYS[1],'2')
end
if version<3 then initializeMissing(third); version=3; redis.call('SET',KEYS[1],'3') end
if version<4 then initializeMissing(fourth); version=4; redis.call('SET',KEYS[1],'4') end
if version<target then redis.call('SET',KEYS[1],tostring(target)); version=target end
return cjson.encode({ok=true,previous=previous,current=version,changed=(previous<target)})
`;

async function ensureCoreMigrations() {
  return runScript(MIGRATION_SCRIPT, [KEYS.schema], [JSON.stringify(MIGRATION_V1_DEFAULTS), JSON.stringify(MIGRATION_V2_DEFAULTS), JSON.stringify(MIGRATION_V3_DEFAULTS), JSON.stringify(MIGRATION_V4_DEFAULTS), 4]);
}
async function getSchemaVersion() {
  const values = await remotePipeline([['GET', KEYS.schema]]);
  return Math.max(0, Number(values?.[0] || 0) || 0);
}

const APPEND_JSON_ARRAY_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '[]'
local ok,data=pcall(cjson.decode,raw)
if not ok or type(data)~='table' then data={} end
local item=cjson.decode(ARGV[1])
table.insert(data,1,item)
local cap=tonumber(ARGV[2]) or 100
while #data>cap do table.remove(data) end
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,count=#data})
`;

async function appendArray(key, item, cap = 100) {
  return runScript(APPEND_JSON_ARRAY_SCRIPT, [key], [JSON.stringify(item), cap]);
}

const METRIC_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw); if not ok or type(data)~='table' then data={} end
local name=ARGV[1]; local now=tonumber(ARGV[2])
if type(data[name])~='table' then data[name]={count=0,lastAt=0} end
data[name].count=tonumber(data[name].count or 0)+1; data[name].lastAt=now
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,count=data[name].count})
`;
async function recordCoreMetric(name) {
  return runScript(METRIC_SCRIPT, [KEYS.metrics], [cleanText(name, 40) || 'other', Date.now()]);
}

async function publishActivity(actor, type, text, meta = {}) {
  const item = {
    id: `act-${crypto.randomBytes(6).toString('hex')}`,
    type: cleanText(type, 32) || 'update',
    actorId: String(actor?.id || ''),
    actorName: cleanText(actor?.username || 'Crossover Player', 80),
    text: cleanText(text, 180),
    meta: obj(meta), at: Date.now(),
  };
  await appendArray(KEYS.activity, item, 100);
  await recordCoreMetric(`activity.${item.type}`).catch(() => {});
  return item;
}

const NOTIFICATION_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,all=pcall(cjson.decode,raw)
if not ok or type(all)~='table' then all={} end
local action=ARGV[1]; local userId=ARGV[2]
if userId=='' then return cjson.encode({ok=false,code='INVALID_USER'}) end
local data=all[userId]; if type(data)~='table' then data={} end
if action=='push' then
  local item=cjson.decode(ARGV[3]); table.insert(data,1,item)
  while #data>50 do table.remove(data) end
elseif action=='read' or action=='readAll' then
  local target=ARGV[3]; local now=tonumber(ARGV[4])
  for _,item in ipairs(data) do
    if action=='readAll' or tostring(item.id)==target then item.readAt=now end
  end
else return cjson.encode({ok=false,code='BAD_ACTION'}) end
all[userId]=data
redis.call('SET',KEYS[1],cjson.encode(all))
return cjson.encode({ok=true,items=data})
`;

async function pushNotification(userId, title, body, type = 'update', meta = {}) {
  const actor = String(userId || '');
  if (!/^\d{17,20}$/.test(actor)) return false;
  const notification = {
    id: `ntf-${crypto.randomBytes(6).toString('hex')}`,
    title: cleanText(title, 90), body: cleanText(body, 220), type: cleanText(type, 24),
    meta: obj(meta), at: Date.now(), readAt: null,
  };
  await runScript(NOTIFICATION_SCRIPT, [KEYS.notifications], ['push', actor, JSON.stringify(notification)]);
  await recordCoreMetric('notifications.created').catch(() => {});
  return true;
}
async function markNotificationsRead(userId, id = null) {
  return runScript(NOTIFICATION_SCRIPT, [KEYS.notifications], [id ? 'read' : 'readAll', String(userId), id || '', Date.now()]);
}

const PARTY_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,parties=pcall(cjson.decode,raw); if not ok or type(parties)~='table' then parties={} end
local rawM=redis.call('GET',KEYS[2]) or '{}'
local okM,memberships=pcall(cjson.decode,rawM); if not okM or type(memberships)~='table' then memberships={} end
local action=ARGV[1]; local actor=ARGV[2]; local payload=cjson.decode(ARGV[3]); local now=tonumber(ARGV[4])
local function fail(code,message) return cjson.encode({ok=false,code=code,message=message}) end
local function pushNotice(userId,title,body,kind)
  if userId and userId~='' then
    local nr=redis.call('GET',KEYS[3]) or '{}'; local nok,all=pcall(cjson.decode,nr); if not nok or type(all)~='table' then all={} end
    local ns=all[userId]; if type(ns)~='table' then ns={} end
    table.insert(ns,1,{id='ntf-'..tostring(now)..'-'..actor,title=title,body=body,type=kind,at=now,readAt=cjson.null})
    while #ns>50 do table.remove(ns) end
    all[userId]=ns; redis.call('SET',KEYS[3],cjson.encode(all))
  end
end
if action=='create' then
  if memberships[actor] then return fail('ALREADY_IN_PARTY','You are already in a party.') end
  local p=payload.party
  if type(parties[p.id])=='table' then return fail('ID_EXISTS','Party already exists.') end
  p.members={{id=actor,username=tostring(payload.username or 'Player'),joinedAt=now}}
  p.invites={}; p.createdAt=now; p.status='open'
  parties[p.id]=p; memberships[actor]=p.id
elseif action=='invite' then
  local p=parties[payload.partyId]
  if type(p)~='table' then return fail('NOT_FOUND','Party not found.') end
  if tostring(p.ownerId)~=actor then return fail('NOT_OWNER','Only the party leader can invite friends.') end
  local target=tostring(payload.targetId or '')
  if target=='' or target==actor then return fail('INVALID_TARGET','Choose a valid friend.') end
  if memberships[target] then return fail('TARGET_BUSY','That player is already in a party.') end
  if #p.members>=tonumber(p.maxMembers or 5) then return fail('FULL','Party is full.') end
  if type(p.invites)~='table' then p.invites={} end
  p.invites[target]={id=target,username=tostring(payload.targetName or 'Friend'),by=actor,at=now}
  pushNotice(target,'Party invitation',tostring(payload.actorName or 'A friend')..' invited you to a Crossover party.','party')
  parties[p.id]=p
elseif action=='accept' then
  local p=parties[payload.partyId]
  if type(p)~='table' or type(p.invites)~='table' or type(p.invites[actor])~='table' then return fail('NO_INVITE','There is no invitation for this party.') end
  if memberships[actor] then return fail('ALREADY_IN_PARTY','Leave your current party first.') end
  if #p.members>=tonumber(p.maxMembers or 5) then return fail('FULL','Party is full.') end
  table.insert(p.members,{id=actor,username=tostring(payload.username or 'Player'),joinedAt=now})
  p.invites[actor]=nil; memberships[actor]=p.id; parties[p.id]=p
  pushNotice(tostring(p.ownerId),'Party joined',tostring(payload.username or 'A player')..' joined your party.','party')
elseif action=='leave' then
  local partyId=memberships[actor]; local p=partyId and parties[partyId]
  if type(p)~='table' then return fail('NOT_IN_PARTY','You are not in a party.') end
  if tostring(p.ownerId)==actor then return fail('OWNER_MUST_DISBAND','The party leader must disband the party.') end
  local nextMembers={}
  for _,m in ipairs(p.members or {}) do if tostring(m.id)~=actor then table.insert(nextMembers,m) end end
  p.members=nextMembers; memberships[actor]=nil; parties[partyId]=p
elseif action=='disband' then
  local partyId=memberships[actor]; local p=partyId and parties[partyId]
  if type(p)~='table' or tostring(p.ownerId)~=actor then return fail('NOT_OWNER','Only the party leader can disband it.') end
  for _,m in ipairs(p.members or {}) do memberships[tostring(m.id)]=nil end
  parties[partyId]=nil
else return fail('BAD_ACTION','Unknown party action.') end
redis.call('SET',KEYS[1],cjson.encode(parties)); redis.call('SET',KEYS[2],cjson.encode(memberships))
return cjson.encode({ok=true,party=(action=='leave' and cjson.null or parties[payload.partyId or (memberships[actor] or '')])})
`;

async function partyAction(action, actor, payload = {}) {
  const actorId = String(actor.id);
  const targetId = String(payload.targetId || '');
  const partyId = payload.partyId || `party-${crypto.randomBytes(5).toString('hex')}`;
  const party = action === 'create' ? {
    id: partyId, name: cleanText(payload.name || `${actor.username}'s Party`, 40),
    ownerId: actorId, ownerName: cleanText(actor.username, 80), maxMembers: 5,
  } : null;
  const data = { ...payload, partyId, ...(party ? { party } : {}) };
  const result = await runScript(PARTY_SCRIPT, [KEYS.parties, KEYS.partyMembers, KEYS.notifications], [action, actorId, JSON.stringify({ ...data, username: cleanText(actor.username, 80), actorName: cleanText(actor.username, 80) }), Date.now()]);
  const parties = await remoteGetJSON(KEYS.parties, {});
  const memberships = await remoteGetJSON(KEYS.partyMembers, {});
  const currentId = action === 'create' ? partyId : (data.partyId || memberships[actorId]);
  await recordCoreMetric(`party.${action}`).catch(() => {});
  return { ...result, party: parties[currentId] || result.party || null };
}

const SHOWCASE_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw); if not ok or type(data)~='table' then data={} end
local actor=ARGV[1]; local item=cjson.decode(ARGV[2]); item.updatedAt=tonumber(ARGV[3]); data[actor]=item
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,showcase=item})
`;
async function saveShowcase(user, input) {
  const showcase = {
    displayName: cleanText(user.username || 'Crossover Player', 80),
    headline: cleanText(input.headline, 80), bio: cleanText(input.bio, 220),
    favoriteGame: ['xo', 'connect4', 'rps', 'trivia', 'mafia', 'memory'].includes(input.favoriteGame) ? input.favoriteGame : 'xo',
    featured: arr(input.featured).map((x) => cleanText(x, 24)).filter(Boolean).slice(0, 4),
    visibility: input.visibility === 'private' ? 'private' : 'public',
  };
  const result = await runScript(SHOWCASE_SCRIPT, [KEYS.showcases], [String(user.id), JSON.stringify(showcase), Date.now()]);
  await publishActivity(user, 'showcase', 'updated their player showcase');
  await recordCoreMetric('showcase.saved').catch(() => {});
  return result.showcase;
}

const WAR_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw); if not ok or type(data)~='table' then data={} end
local action=ARGV[1]; local actor=ARGV[2]; local guild=ARGV[3]; local payload=cjson.decode(ARGV[4]); local now=tonumber(ARGV[5])
local function fail(code,message) return cjson.encode({ok=false,code=code,message=message}) end
if action=='create' then
  local war=payload.war
  if data[war.id] then return fail('ID_EXISTS','This server war already exists.') end
  if war.challengerGuildId==war.opponentGuildId then return fail('SAME_SERVER','Choose two different servers.') end
  data[war.id]=war
elseif action=='accept' then
  local w=data[payload.id]
  if type(w)~='table' then return fail('NOT_FOUND','Server war not found.') end
  if tostring(w.opponentGuildId)~=guild or w.status~='pending' then return fail('NOT_ALLOWED','Only the challenged server can accept this war.') end
  w.status='active'; w.acceptedBy=actor; w.acceptedAt=now; data[w.id]=w
elseif action=='propose' then
  local w=data[payload.id]
  if type(w)~='table' or (w.status~='active' and w.status~='disputed') then return fail('NOT_ACTIVE','This server war is not active.') end
  if guild~=tostring(w.challengerGuildId) and guild~=tostring(w.opponentGuildId) then return fail('NOT_ALLOWED','You do not manage a server in this war.') end
  local a=math.floor(tonumber(payload.forScore) or -1); local b=math.floor(tonumber(payload.againstScore) or -1)
  if a<0 or b<0 or a>999 or b>999 then return fail('INVALID_SCORE','Scores must be whole numbers from 0 to 999.') end
  if type(w.proposals)~='table' then w.proposals={} end
  w.proposals[guild]={forScore=a,againstScore=b,by=actor,at=now}
  local other=(guild==tostring(w.challengerGuildId)) and tostring(w.opponentGuildId) or tostring(w.challengerGuildId)
  local mine=w.proposals[guild]; local theirs=w.proposals[other]
  if type(theirs)=='table' then
    if mine.forScore==theirs.againstScore and mine.againstScore==theirs.forScore then
      w.status='completed'; w.completedAt=now
      if guild==tostring(w.challengerGuildId) then w.score={challenger=mine.forScore,opponent=mine.againstScore}
      else w.score={challenger=mine.againstScore,opponent=mine.forScore} end
    else w.status='disputed'; w.disputedAt=now end
  end
  data[w.id]=w
else return fail('BAD_ACTION','Unknown server war action.') end
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,war=data[payload.id or payload.war.id]})
`;

async function warAction(action, actor, guildId, payload = {}) {
  const warId = payload.id || `war-${crypto.randomBytes(5).toString('hex')}`;
  const war = action === 'create' ? {
    id: warId, name: cleanText(payload.name || 'Server War', 60),
    game: ['xo', 'connect4', 'rps', 'trivia'].includes(payload.game) ? payload.game : 'xo',
    challengerGuildId: String(payload.challengerGuildId), opponentGuildId: String(payload.opponentGuildId),
    challengerName: cleanText(payload.challengerName || 'Challenger Server', 100),
    opponentName: cleanText(payload.opponentName || 'Opponent Server', 100),
    createdBy: String(actor.id), createdAt: Date.now(), status: 'pending', proposals: {},
    scheduledAt: Math.max(0, Number(payload.scheduledAt) || 0),
  } : null;
  const result = await runScript(WAR_SCRIPT, [KEYS.wars], [action, String(actor.id), String(guildId || ''), JSON.stringify({ ...payload, id: warId, ...(war ? { war } : {}) }), Date.now()]);
  const wars = await remoteGetJSON(KEYS.wars, {});
  await recordCoreMetric(`war.${action}`).catch(() => {});
  return { ...result, war: wars[warId] || result.war };
}

const REFEREE_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw); if not ok or type(data)~='table' then data={} end
local action=ARGV[1]; local key=ARGV[2]; local actor=ARGV[3]; local payload=cjson.decode(ARGV[4]); local now=tonumber(ARGV[5])
local current=data[key]
local function fail(code,message) return cjson.encode({ok=false,code=code,message=message}) end
if action=='submit' then
  if type(current)~='table' then
    data[key]={tournamentId=payload.tournamentId,matchId=payload.matchId,winnerId=payload.winnerId,submittedBy=actor,submittedAt=now,status='awaiting_confirmation'}
  elseif current.status=='awaiting_confirmation' then
    if tostring(current.submittedBy)==actor then return fail('SAME_PLAYER','The other player must confirm the result.') end
    if tostring(current.winnerId)~=tostring(payload.winnerId) then current.status='disputed'; current.disputedAt=now; current.disputedBy=actor; current.disputedWinnerId=payload.winnerId; data[key]=current
    else current.status='verified'; current.confirmedBy=actor; current.confirmedAt=now; data[key]=current end
  else return fail('ALREADY_REPORTED','This match already has a referee decision.') end
elseif action=='dispute' then
  if type(current)~='table' or current.status~='awaiting_confirmation' then return fail('NOT_PENDING','There is no result waiting for confirmation.') end
  if tostring(current.submittedBy)==actor then return fail('SAME_PLAYER','The player who submitted the result cannot dispute it.') end
  current.status='disputed'; current.disputedAt=now; current.disputedBy=actor; data[key]=current
elseif action=='resolve' then
  if type(current)~='table' or current.status~='disputed' then return fail('NOT_PENDING','There is no disputed result to resolve.') end
  current.status='resolved'; current.winnerId=payload.winnerId; current.resolvedBy=actor; current.resolvedAt=now; data[key]=current
else return fail('BAD_ACTION','Unknown referee action.') end
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,referee=data[key]})
`;

async function refereeAction(action, tournamentId, matchId, actorId, winnerId = '') {
  const key = `${tournamentId}:${matchId}`;
  const result = await runScript(REFEREE_SCRIPT, [KEYS.referee], [action, key, actorId, JSON.stringify({ tournamentId, matchId, winnerId }), Date.now()]);
  await recordCoreMetric(`referee.${action}`).catch(() => {});
  return result;
}

const EVENT_CHECKIN_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw); if not ok or type(data)~='table' or type(data[ARGV[1]])~='table' then return cjson.encode({ok=false,code='NOT_FOUND',message='Event not found.'}) end
local event=data[ARGV[1]]; local userId=ARGV[2]; local now=tonumber(ARGV[3]); local occurrence=ARGV[4]
if type(event.attendees)~='table' or type(event.attendees[userId])~='table' then return cjson.encode({ok=false,code='NOT_REGISTERED',message='RSVP to this event before checking in.'}) end
local startAt=tonumber(occurrence) or tonumber(event.startsAt or 0)
if now<startAt-3600000 or now>startAt+14400000 then return cjson.encode({ok=false,code='CHECKIN_WINDOW',message='Check-in is available from one hour before until four hours after the event starts.'}) end
if type(event.checkedIn)~='table' then event.checkedIn={} end
if type(event.checkedIn[occurrence])~='table' then event.checkedIn[occurrence]={} end
if event.checkedIn[occurrence][userId] then return cjson.encode({ok=false,code='ALREADY_CHECKED_IN',message='You have already checked in for this session.'}) end
event.checkedIn[occurrence][userId]={username=event.attendees[userId].username or 'Player',at=now}
data[ARGV[1]]=event; redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,event=event,checkedInAt=now})
`;

async function checkInEvent(eventId, user, occurrenceAt) {
  const events = await remoteGetJSON(PLATFORM_KEYS.events, {});
  const event = events[String(eventId)];
  if (!event?.id) { const e = new Error('Event not found.'); e.code = 'NOT_FOUND'; throw e; }
  const at = Number(occurrenceAt == null ? event.startsAt : occurrenceAt);
  if (!getScheduledOccurrenceTimes(event).includes(at)) { const e = new Error('This is not a scheduled session for this event.'); e.code = 'INVALID_OCCURRENCE'; throw e; }
  const result = await runScript(EVENT_CHECKIN_SCRIPT, [PLATFORM_KEYS.events], [eventId, user.id, Date.now(), at]);
  await publishActivity(user, 'event_checkin', `checked in to ${cleanText(event.name, 70)}`, { eventId });
  await recordCoreMetric('events.checkin').catch(() => {});
  if (event.scope === 'guild' && event.guildId) await evaluateServerAchievements(event.guildId);
  return result;
}

const ACHIEVEMENT_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw); if not ok or type(data)~='table' then data={} end
local guild=ARGV[1]; local items=cjson.decode(ARGV[2]); local now=tonumber(ARGV[3])
if type(data[guild])~='table' then data[guild]={unlocked={}} end
local current=data[guild]
if type(current.unlocked)~='table' then current.unlocked={} end
local added={}
for _,item in ipairs(items) do
  if current.unlocked[item.id]==nil then
    current.unlocked[item.id]={title=item.title,description=item.description,at=now}
    table.insert(added,item.id)
  end
end
current.updatedAt=now; data[guild]=current; redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,added=added,record=current})
`;

async function evaluateServerAchievements(guildId) {
  const id = String(guildId);
  if (!/^\d{17,20}$/.test(id)) return { added: [] };
  const [stats, events, tournaments, stored] = await Promise.all([
    remoteGetJSON('crossover:stats', { days: {} }),
    remoteGetJSON(PLATFORM_KEYS.events, {}),
    remoteGetJSON(PLATFORM_KEYS.tournaments, {}),
    remoteGetJSON(KEYS.achievements, {}),
  ]);
  const dates = Object.entries(obj(stats.days)).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 30);
  const gameCount = dates.reduce((sum, [, day]) => sum + Number(day?.guilds?.[id] || 0), 0);
  const hostedEvents = Object.values(obj(events)).filter((event) => event?.id && event.scope === 'guild' && String(event.guildId) === id).length;
  const hostedTournaments = Object.values(obj(tournaments)).filter((event) => event?.id && event.scope === 'guild' && String(event.guildId) === id).length;
  const totalCheckins = Object.values(obj(events)).filter((event) => event?.scope === 'guild' && String(event.guildId) === id)
    .reduce((sum, event) => sum + Object.values(obj(event.checkedIn)).reduce((s, session) => s + Object.keys(obj(session)).length, 0), 0);
  const unlocked = obj(stored[id]?.unlocked);
  const candidates = [
    gameCount >= 1 && { id: 'first_match', title: 'First Match', description: 'Recorded your first Crossover game.' },
    gameCount >= 10 && { id: 'active_server', title: 'Active Server', description: 'Recorded 10 games in the last 30 days.' },
    hostedEvents >= 1 && { id: 'event_host', title: 'Community Host', description: 'Hosted your first Crossover event.' },
    totalCheckins >= 5 && { id: 'event_regulars', title: 'Community Regulars', description: 'Reached five event check-ins.' },
    hostedTournaments >= 1 && { id: 'tournament_host', title: 'Tournament Host', description: 'Hosted your first Crossover tournament.' },
  ].filter(Boolean).filter((item) => !unlocked[item.id]);
  if (!candidates.length) return { added: [], record: stored[id] || { unlocked: {} } };
  return runScript(ACHIEVEMENT_SCRIPT, [KEYS.achievements], [id, JSON.stringify(candidates), Date.now()]);
}

function calculateServerHealth({ online, gameCount, hostedEvents, checkins, redisOnline }) {
  // A transparent engagement/operations indicator, not Discord's own service uptime.
  const uptime = online ? 40 : 0;
  const activity = Math.min(30, Math.round(Math.log2(Math.max(0, Number(gameCount) || 0) + 1) * 7.5));
  const community = Math.min(20, (hostedEvents > 0 ? 8 : 0) + Math.min(12, Number(checkins) || 0));
  const data = redisOnline ? 10 : 0;
  const score = Math.max(0, Math.min(100, uptime + activity + community + data));
  return { score, label: score >= 80 ? 'Excellent' : score >= 60 ? 'Healthy' : score >= 35 ? 'Needs activity' : 'At risk', factors: { uptime, activity, community, data } };
}

const FRAUD_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw); if not ok or type(data)~='table' then data={} end
local actor=ARGV[1]; local event=cjson.decode(ARGV[2]); local score=tonumber(ARGV[3]) or 1; local now=tonumber(ARGV[4])
if type(data[actor])~='table' then data[actor]={score=0,events={}} end
local r=data[actor]; if type(r.events)~='table' then r.events={} end
local recent={}; local total=0
for _,old in ipairs(r.events) do
  if tonumber(old.at or 0)>=now-86400000 then table.insert(recent,old); total=total+tonumber(old.weight or 1) end
end
event.weight=score; table.insert(recent,1,event); while #recent>30 do table.remove(recent) end
r.events=recent; r.score=math.min(100,total+score); r.updatedAt=now; data[actor]=r
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,score=r.score})
`;
async function recordFraudSignal(actorId, type, detail, weight = 1) {
  const id = String(actorId || 'unknown');
  return runScript(FRAUD_SCRIPT, [KEYS.fraud], [id, JSON.stringify({ type: cleanText(type, 30), detail: cleanText(detail, 120), at: Date.now(), weight: Math.max(1, Math.min(20, Number(weight) || 1)) }), Math.max(1, Math.min(20, Number(weight) || 1)), Date.now()]);
}


async function getFraudRisk(actorId) {
  const data = await remoteGetJSON(KEYS.fraud, {});
  const record = obj(data[String(actorId)]);
  const recent = arr(record.events).filter((event) => Number(event.at || 0) >= Date.now() - 86400000);
  return { score: Math.min(100, recent.reduce((sum, event) => sum + Number(event.weight || 1), 0)), recentCount: recent.length };
}

async function getCoreSnapshot(userId, options = {}) {
  await ensureCoreMigrations();
  const visibleIds = new Set((options.visibleGuildIds || []).map(String));
  const [feed, parties, memberships, showcases, wars, referee, achievementData, notificationData, fraud] = await Promise.all([
    remoteGetJSON(KEYS.activity, []), remoteGetJSON(KEYS.parties, {}), remoteGetJSON(KEYS.partyMembers, {}),
    remoteGetJSON(KEYS.showcases, {}), remoteGetJSON(KEYS.wars, {}), remoteGetJSON(KEYS.referee, {}),
    remoteGetJSON(KEYS.achievements, {}), remoteGetJSON(KEYS.notifications, {}),
    options.includeAdmin ? remoteGetJSON(KEYS.fraud, {}) : Promise.resolve({}),
  ]);
  const partyId = memberships[String(userId)];
  const toParty = (party) => party ? ({
    id: String(party.id), name: String(party.name || 'Crossover Party'),
    ownerName: String(party.ownerName || 'Leader'), isLeader: String(party.ownerId) === String(userId),
    maxMembers: Number(party.maxMembers || 5), status: String(party.status || 'open'),
    members: arr(party.members).map((m) => ({ publicId: publicPlayerId(m.id), username: String(m.username || 'Player'), isYou: String(m.id) === String(userId) })),
    invites: obj(party.invites)[String(userId)] ? [{ partyId: party.id, byName: String(party.invites[String(userId)].username || 'Friend') }] : [],
  }) : null;
  const ownParty = toParty(parties[partyId]);
  const openParties = Object.values(obj(parties)).filter((p) => p?.id && p.status === 'open' && !obj(memberships)[String(userId)] && arr(p.members).length < Number(p.maxMembers || 5))
    .slice(0, 20).map((p) => ({ id: p.id, name: String(p.name || 'Crossover Party'), ownerName: String(p.ownerName || 'Leader'), memberCount: arr(p.members).length, maxMembers: Number(p.maxMembers || 5) }));
  const invites = Object.values(obj(parties)).filter((p) => p?.id && obj(p.invites)[String(userId)]).map((p) => ({ partyId: p.id, partyName: String(p.name || 'Crossover Party'), ownerName: String(p.ownerName || 'Leader') }));
  const manageableIds = new Set((options.manageableGuildIds || []).map(String));
  const visibleWars = Object.values(obj(wars)).filter((w) => w?.id && (visibleIds.has(String(w.challengerGuildId)) || visibleIds.has(String(w.opponentGuildId)) || options.includeAdmin))
    .map((w) => {
      const onChallengerSide = visibleIds.has(String(w.challengerGuildId));
      const challengerId = String(w.challengerGuildId); const opponentId = String(w.opponentGuildId);
      const canManageChallenger = options.isBotOwner === true || manageableIds.has(challengerId);
      const canManageOpponent = options.isBotOwner === true || manageableIds.has(opponentId);
      const actionGuildId = canManageChallenger ? challengerId : canManageOpponent ? opponentId : onChallengerSide ? challengerId : opponentId;
      const isChallenged = actionGuildId === opponentId;
      return { id: w.id, name: w.name, game: w.game, challengerName: w.challengerName, opponentName: w.opponentName, status: w.status, scheduledAt: w.scheduledAt || 0, score: w.score || null, createdAt: w.createdAt || 0, actionGuildId, canManage: canManageChallenger || canManageOpponent, isChallenged, canAccept: isChallenged && canManageOpponent && w.status === 'pending' };
    });
  const serverCommunity = [];
  const [heartbeat, stats, events, redisHealth] = await Promise.all([
    remoteGetJSON('crossover:bot:heartbeat', {}), remoteGetJSON('crossover:stats', { days: {} }),
    remoteGetJSON(PLATFORM_KEYS.events, {}), getRedisDiagnostics(),
  ]);
  for (const guild of (options.guilds || [])) {
    const id = String(guild.id);
    const recentDays = Object.entries(obj(stats.days)).sort((a,b) => b[0].localeCompare(a[0])).slice(0, 7);
    const gameCount = recentDays.reduce((sum, [, d]) => sum + Number(d?.guilds?.[id] || 0), 0);
    const guildEvents = Object.values(obj(events)).filter((e) => e?.id && e.scope === 'guild' && String(e.guildId) === id);
    const hostedEvents = guildEvents.length;
    const checkins = guildEvents.reduce((sum, e) => sum + Object.values(obj(e.checkedIn)).reduce((s, session) => s + Object.keys(obj(session)).length, 0), 0);
    const unlocked = obj(achievementData[id]?.unlocked);
    const health = calculateServerHealth({ online: Boolean(heartbeat.online) && Date.now() - Number(heartbeat.at || 0) <= 60000, gameCount, hostedEvents, checkins, redisOnline: Boolean(redisHealth.primary?.online) });
    serverCommunity.push({ id, name: cleanText(guild.name, 100), canManage: manageableIds.has(id), health, gameCount, hostedEvents, checkins, achievements: Object.entries(unlocked).map(([key, item]) => ({ id: key, title: item.title, description: item.description, at: item.at })) });
  }
  const ownShowcase = obj(showcases[String(userId)]);
  const ownNotifications = arr(obj(notificationData)[String(userId)]).map((n) => ({ id: String(n.id), title: String(n.title || ''), body: String(n.body || ''), type: String(n.type || 'update'), at: Number(n.at || 0), read: Boolean(n.readAt) })).slice(0, 30);
  const refereeRows = Object.values(obj(referee)).filter((r) => r?.tournamentId).map((r) => ({ tournamentId: r.tournamentId, matchId: r.matchId, status: r.status, submittedAt: r.submittedAt || 0, reportedWinnerPublicId: r.winnerId ? publicPlayerId(r.winnerId) : null, disputedWinnerPublicId: r.disputedWinnerId ? publicPlayerId(r.disputedWinnerId) : null, isSubmitter: String(r.submittedBy || '') === String(userId) }));
  const riskRows = options.includeAdmin ? Object.entries(obj(fraud)).map(([actorId, record]) => {
    const recent = arr(record.events).filter((event) => Number(event.at || 0) >= Date.now() - 86400000);
    return { publicId: publicPlayerId(actorId), score: Math.min(100, recent.reduce((sum, event) => sum + Number(event.weight || 1), 0)), events: recent.slice(0, 5) };
  }).filter((row) => row.score > 0).sort((a,b) => b.score-a.score).slice(0, 20) : [];
  return {
    activity: arr(feed).slice(0, 40).map((item) => ({ id: item.id, type: item.type, actorName: item.actorName, text: item.text, at: item.at })),
    party: ownParty, openParties, partyInvites: invites,
    showcase: { headline: cleanText(ownShowcase.headline, 80), bio: cleanText(ownShowcase.bio, 220), favoriteGame: ownShowcase.favoriteGame || 'xo', featured: arr(ownShowcase.featured), visibility: ownShowcase.visibility || 'public', updatedAt: Number(ownShowcase.updatedAt || 0) },
    notifications: ownNotifications, unreadNotifications: ownNotifications.filter((n) => !n.read).length,
    wars: visibleWars, referee: refereeRows,
    serverCommunity,
    core: options.includeAdmin ? { schemaVersion: (await getSchemaVersion()) || 2, fraud: riskRows } : null,
  };
}

async function createBackup(actor) {
  await ensureCoreMigrations();
  const snapshot = {};
  let totalBytes = 0;
  for (const key of DATA_KEYS) {
    const value = await remoteGetJSON(key, null);
    snapshot[key] = value;
    totalBytes += Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
  }
  if (totalBytes > 1_000_000) { const error = new Error('Backup exceeds the one-megabyte safety limit.'); error.code = 'BACKUP_TOO_LARGE'; throw error; }
  const id = `backup-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const digest = crypto.createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  const record = { id, createdAt: Date.now(), createdBy: String(actor.id), bytes: totalBytes, digest, snapshot };
  await remoteSetJSON(`crossover:core:backup:${id}`, record);
  const index = await remoteGetJSON(KEYS.backups, []);
  const previous = Array.isArray(index) ? index : [];
  const next = [{ id, createdAt: record.createdAt, createdBy: record.createdBy, bytes: totalBytes, digest }, ...previous].slice(0, 10);
  await remoteSetJSON(KEYS.backups, next);
  const retained = new Set(next.map((item) => item.id));
  const expired = previous.filter((item) => item?.id && !retained.has(item.id));
  if (expired.length) await remotePipeline(expired.map((item) => ['DEL', `crossover:core:backup:${item.id}`])).catch((error) => console.warn('Could not prune expired Crossover backup objects:', error.message));
  return { id, createdAt: record.createdAt, bytes: totalBytes, digest };
}

async function verifyBackup(id) {
  const record = await remoteGetJSON(`crossover:core:backup:${String(id)}`, null);
  if (!record?.snapshot || record.id !== String(id)) { const e = new Error('Backup snapshot was not found.'); e.code = 'BACKUP_NOT_FOUND'; throw e; }
  const digest = crypto.createHash('sha256').update(JSON.stringify(record.snapshot)).digest('hex');
  const complete = Object.keys(record.snapshot).length === DATA_KEYS.length && DATA_KEYS.every((key) => Object.prototype.hasOwnProperty.call(record.snapshot, key));
  return { id: record.id, valid: digest === record.digest && complete, digestValid: digest === record.digest, complete, keys: Object.keys(record.snapshot).length, expectedKeys: DATA_KEYS.length, createdAt: Number(record.createdAt || 0) };
}

const RESTORE_SCRIPT = `
local values=cjson.decode(ARGV[1])
for key,value in pairs(values) do redis.call('SET',key,cjson.encode(value)) end
return cjson.encode({ok=true,restored=values})
`;
async function restoreBackup(id, actor) {
  const record = await remoteGetJSON(`crossover:core:backup:${String(id)}`, null);
  if (!record?.snapshot || record.id !== id) { const e = new Error('Backup snapshot was not found.'); e.code = 'BACKUP_NOT_FOUND'; throw e; }
  const digest = crypto.createHash('sha256').update(JSON.stringify(record.snapshot)).digest('hex');
  if (digest !== record.digest) { const e = new Error('Backup integrity check failed. Restore was blocked.'); e.code = 'BACKUP_INTEGRITY'; throw e; }
  const allowed = new Set(DATA_KEYS);
  const snapshot = Object.fromEntries(Object.entries(record.snapshot).filter(([key]) => allowed.has(key)));
  if (Object.keys(snapshot).length !== DATA_KEYS.length) { const e = new Error('Backup does not contain the full supported dataset.'); e.code = 'BACKUP_INCOMPLETE'; throw e; }
  const safetyBackup = await createBackup(actor);
  await runScript(RESTORE_SCRIPT, [], [JSON.stringify(snapshot)]);
  return { restoredBackupId: id, safetyBackupId: safetyBackup.id, restoredKeys: Object.keys(snapshot).length };
}

async function getCoreAdminSnapshot() {
  await ensureCoreMigrations();
  const [backups, fraud, metrics, redis, botMetrics, translationAudit] = await Promise.all([
    remoteGetJSON(KEYS.backups, []), remoteGetJSON(KEYS.fraud, {}), remoteGetJSON(KEYS.metrics, {}), getRedisDiagnostics(),
    remoteGetJSON(KEYS.botMetrics, {}), remoteGetJSON(KEYS.translationAudit, { samples: [], totalOccurrences: 0 }),
  ]);
  const riskRows = Object.entries(obj(fraud)).map(([actorId, item]) => {
    const recent = arr(item.events).filter((event) => Number(event.at || 0) >= Date.now() - 86400000);
    return { publicId: publicPlayerId(actorId), score: Math.min(100, recent.reduce((sum, event) => sum + Number(event.weight || 1), 0)), events: recent.slice(0, 8) };
  }).filter((row) => row.score > 0).sort((a,b) => b.score-a.score).slice(0, 25);
  return {
    schemaVersion: (await getSchemaVersion()) || 4,
    migrations: [{ version: 1, name: 'Initialize Crossover Core data domains', applied: true }, { version: 2, name: 'Add social, arena and community records', applied: true }, { version: 3, name: 'Add translation audit and operational recovery metrics', applied: true }, { version: 4, name: 'Add centralized bot control settings and audit history', applied: true }],
    redis, backups: arr(backups).slice(0, 10), fraud: riskRows, botMetrics: obj(botMetrics),
    translationAudit: obj(translationAudit), backupManifest: { version: backupManifest.version, keys: DATA_KEYS.length },
    metricTotals: Object.values(obj(metrics)).reduce((sum, item) => sum + Number(item.count || 0), 0),
  };
}

module.exports = {
  KEYS, DATA_KEYS, ensureCoreMigrations, getScheduledOccurrenceTimes, calculateServerHealth, publishActivity, pushNotification, markNotificationsRead,
  partyAction, saveShowcase, warAction, refereeAction, checkInEvent, evaluateServerAchievements,
  recordFraudSignal, getFraudRisk, recordCoreMetric, getCoreSnapshot, createBackup, verifyBackup, restoreBackup, getCoreAdminSnapshot,
};
