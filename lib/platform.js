const crypto = require('crypto');
const { remoteGetJSON, remotePipeline, publicPlayerId, getPlayersVisibility } = require('./redis');

const KEYS = {
  ratings: 'crossover:ranked:ratings',
  queue: 'crossover:ranked:queue',
  tournaments: 'crossover:platform:tournaments',
  clubs: 'crossover:platform:clubs',
  seasons: 'crossover:platform:seasons',
  reports: 'crossover:reports',
  heartbeat: 'crossover:bot:heartbeat',
  stats: 'crossover:stats',
  events: 'crossover:platform:events',
};
const PROGRESS_PREFIX = 'crossover:platform:progress:';
const { getItem } = require('./storeCatalog');
const GAMES = new Set(['xo', 'connect4']);

function parseReply(value) {
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return null; }
  }
  return value && typeof value === 'object' ? value : null;
}

async function runScript(script, keys, args = []) {
  const values = await remotePipeline([['EVAL', script, String(keys.length), ...keys, ...args.map(String)]]);
  const result = parseReply(values?.[0]);
  if (!result) throw new Error('Unexpected response from the shared data store.');
  if (result.ok === false) {
    const err = new Error(result.message || result.code || 'The requested operation was rejected.');
    err.code = result.code;
    if (Number.isFinite(Number(result.retryAt))) err.retryAt = Number(result.retryAt);
    throw err;
  }
  return result;
}

function asObject(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
function asArray(value) { return Array.isArray(value) ? value : []; }

function tierFor(rating) {
  const n = Number(rating) || 1000;
  if (n >= 2200) return 'Challenger';
  if (n >= 1900) return 'Diamond';
  if (n >= 1600) return 'Platinum';
  if (n >= 1300) return 'Gold';
  if (n >= 1100) return 'Silver';
  return 'Bronze';
}

function leaderboardRows(ratings, game) {
  return Object.entries(asObject(ratings)).map(([userId, games]) => {
    const record = asObject(games)[game] || {};
    return {
      userId,
      rating: Number(record.rating || 1000),
      peak: Number(record.peak || record.rating || 1000),
      wins: Number(record.wins || 0),
      losses: Number(record.losses || 0),
      draws: Number(record.draws || 0),
      games: Number(record.games || 0),
      tier: tierFor(record.rating),
    };
  }).filter((row) => row.games > 0)
    .sort((a, b) => b.rating - a.rating || b.wins - a.wins)
    .slice(0, 100);
}

function tournamentRows(data, viewerId = null, options = {}) {
  const visibleGuildIds = options.visibleGuildIds == null ? null : new Set(options.visibleGuildIds.map(String));
  const manageableGuildIds = new Set((options.manageableGuildIds || []).map(String));
  return Object.values(asObject(data)).filter((entry) => {
    if (!entry || typeof entry !== 'object' || !entry.id) return false; // ignore reserved metadata such as cooldowns
    if (entry.scope !== 'guild' || options.includeAllGuildTournaments === true) return true;
    return visibleGuildIds?.has(String(entry.guildId || '')) === true;
  }).map((entry) => {
    const participants = asArray(entry.participants);
    const idMap = new Map(participants.filter((player) => player?.id).map((player) => [String(player.id), publicPlayerId(player.id)]));
    const safeBracket = asArray(entry.bracket).map((round) => ({
      number: round.number, name: round.name,
      matches: asArray(round.matches).map((match) => ({
        id: match.id, round: match.round, index: match.index, status: match.status,
        playerA: idMap.get(String(match.playerA || '')) || null,
        playerB: idMap.get(String(match.playerB || '')) || null,
        winnerId: idMap.get(String(match.winnerId || '')) || null,
        completedAt: match.completedAt || null,
      })),
    }));
    return {
      id: String(entry.id), name: String(entry.name || 'Tournament'), game: entry.game,
      scope: entry.scope === 'guild' ? 'guild' : 'global',
      guildId: entry.scope === 'guild' ? String(entry.guildId || '') : null,
      guildName: entry.scope === 'guild' ? String(entry.guildName || 'Discord server').slice(0, 100) : null,
      format: entry.format, status: entry.status, maxPlayers: Number(entry.maxPlayers || 0),
      participants: participants.map((player) => ({
        publicId: publicPlayerId(player.id), username: String(player.username || 'Player'),
        joinedAt: Number(player.joinedAt || 0), isYou: String(player.id) === String(viewerId),
      })),
      participantCount: participants.length,
      createdByName: String(entry.createdByName || 'Host'), isCreator: String(entry.createdBy) === String(viewerId),
      canManage: options.isBotOwner === true || String(entry.createdBy) === String(viewerId) || (entry.scope === 'guild' && manageableGuildIds.has(String(entry.guildId || ''))),
      prize: entry.prize || '', createdAt: Number(entry.createdAt || 0), startedAt: entry.startedAt || null,
      completedAt: entry.completedAt || null, winnerId: idMap.get(String(entry.winnerId || '')) || null,
      bracket: safeBracket,
    };
  }).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

function clubRows(data, viewerId = null) {
  return Object.values(asObject(data)).map((entry) => {
    const members = asArray(entry.members);
    return {
      id: String(entry.id), name: String(entry.name || 'Club'), tag: String(entry.tag || ''),
      description: String(entry.description || ''),
      ownerName: String(entry.ownerName || 'Owner'), isOwner: String(entry.ownerId) === String(viewerId),
      isMember: members.some((member) => String(member.id) === String(viewerId)),
      members: members.map((member) => ({
        publicId: publicPlayerId(member.id), username: String(member.username || 'Player'),
        role: String(member.role || 'member'), isYou: String(member.id) === String(viewerId),
      })),
      memberCount: members.length, maxMembers: Number(entry.maxMembers || 50),
      rating: Number(entry.rating || 1000), createdAt: Number(entry.createdAt || 0),
    };
  }).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

function eventRows(data, now = Date.now(), viewerId = null, options = {}) {
  const visibleGuildIds = options.visibleGuildIds == null ? null : new Set(options.visibleGuildIds.map(String));
  const manageableGuildIds = new Set((options.manageableGuildIds || []).map(String));
  return Object.values(asObject(data)).filter((entry) => {
    if (!entry || typeof entry !== 'object' || !entry.id) return false;
    if (entry.scope !== 'guild' || options.includeAllGuildEvents === true) return true;
    return visibleGuildIds?.has(String(entry.guildId || '')) === true;
  }).map((entry) => {
    const rawAttendees = Object.entries(asObject(entry.attendees)).map(([attendeeId, attendee]) => ({
      ...asObject(attendee), id: asObject(attendee).id || attendeeId,
    }));
    const frequency = ['weekly', 'monthly'].includes(entry.recurrence?.frequency) ? entry.recurrence.frequency : null;
    const occurrenceCount = frequency ? Math.max(2, Math.min(12, Number(entry.recurrence?.count || 2))) : 1;
    const occurrences = Array.from({ length: occurrenceCount }, (_, index) => {
      const date = new Date(Number(entry.startsAt || 0));
      if (frequency === 'weekly') date.setTime(date.getTime() + index * 7 * 24 * 60 * 60 * 1000);
      if (frequency === 'monthly' && index > 0) {
        const day = date.getUTCDate();
        date.setUTCDate(1);
        date.setUTCMonth(date.getUTCMonth() + index);
        const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
        date.setUTCDate(Math.min(day, lastDay));
      }
      const at = date.getTime();
      const checkedIn = asObject(asObject(entry.checkedIn)[String(at)]);
      return { at, checkedInCount: Object.keys(checkedIn).length, checkedInByYou: Boolean(checkedIn[String(viewerId)]) };
    });
    const status = entry.status === 'upcoming' && (occurrences[occurrences.length - 1]?.at || Number(entry.startsAt || 0)) <= now ? 'completed' : entry.status;
    const activeOccurrence = occurrences.find((occurrence) => occurrence.at + 4 * 60 * 60 * 1000 >= now) || occurrences[occurrences.length - 1];
    const nextOccurrenceAt = Number(activeOccurrence?.at || entry.startsAt || 0);
    return {
      id: String(entry.id), name: String(entry.name || 'Event'), description: String(entry.description || ''),
      category: entry.category, scope: entry.scope === 'guild' ? 'guild' : 'global',
      guildId: entry.scope === 'guild' ? String(entry.guildId || '') : null,
      guildName: entry.scope === 'guild' ? String(entry.guildName || 'Discord server').slice(0, 100) : null,
      startsAt: nextOccurrenceAt, firstOccurrenceAt: Number(entry.startsAt || 0), nextOccurrenceAt, maxAttendees: Number(entry.maxAttendees || 0),
      attendees: rawAttendees.map((attendee) => ({
        publicId: publicPlayerId(attendee.id), username: String(attendee.username || 'Player'),
        at: Number(attendee.at || 0), isYou: String(attendee.id) === String(viewerId),
      })),
      attendeeCount: rawAttendees.length, status, isHost: String(entry.createdBy) === String(viewerId),
      checkedInCount: Object.values(asObject(entry.checkedIn)).reduce((sum, session) => sum + Object.keys(asObject(session)).length, 0),
      checkedInByYou: Object.values(asObject(entry.checkedIn)).some((session) => Boolean(asObject(session)[String(viewerId)])),
      recurrence: frequency ? { frequency, count: occurrenceCount } : null,
      occurrences,
      canManage: options.isBotOwner === true || String(entry.createdBy) === String(viewerId) || (entry.scope === 'guild' && manageableGuildIds.has(String(entry.guildId || ''))),
      createdByName: String(entry.createdByName || 'Host'), location: String(entry.location || 'Crossover Discord'),
      createdAt: Number(entry.createdAt || 0), cancelledAt: entry.cancelledAt || null, completedAt: entry.completedAt || null,
    };
  }).sort((a, b) => Number(a.startsAt || 0) - Number(b.startsAt || 0));
}

function buildBracket(participants) {
  const shuffled = [...participants];
  const size = Math.max(2, 2 ** Math.ceil(Math.log2(shuffled.length)));
  while (shuffled.length < size) shuffled.push(null);
  const matches = [];
  for (let index = 0; index < size / 2; index++) {
    const a = shuffled[index * 2] || null;
    const b = shuffled[index * 2 + 1] || null;
    matches.push({
      id: `r1-m${index + 1}`,
      round: 1,
      index: index + 1,
      playerA: a?.id || null,
      playerB: b?.id || null,
      winnerId: a && !b ? a.id : (!a && b ? b.id : null),
      status: a && b ? 'pending' : 'bye',
    });
  }
  return [{ number: 1, name: 'Round 1', matches }];
}

const CREATE_TOURNAMENT_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw)
if not ok or type(data)~='table' then data={} end
local entry=cjson.decode(ARGV[2])
local now=tonumber(ARGV[3])
if data[ARGV[1]] then return cjson.encode({ok=false,code='ID_EXISTS'}) end
if entry.scope=='guild' then
  local guildId=tostring(entry.guildId or '')
  if guildId=='' then return cjson.encode({ok=false,code='GUILD_REQUIRED',message='Choose a Discord server for this local tournament.'}) end
  if type(data._guildCooldowns)~='table' then data._guildCooldowns={} end
  local last=tonumber(data._guildCooldowns[guildId] or 0)
  local retryAt=last+604800000
  if last>0 and now<retryAt then
    return cjson.encode({ok=false,code='GUILD_COOLDOWN',retryAt=retryAt,message='This server has already created a tournament in the last 7 days.'})
  end
  data._guildCooldowns[guildId]=now
end
-- Global tournaments are deliberately exempt from per-server cooldowns.
data[ARGV[1]]=entry
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,tournament=entry})
`;

const JOIN_TOURNAMENT_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw)
if not ok or type(data)~='table' or type(data[ARGV[1]])~='table' then return cjson.encode({ok=false,code='NOT_FOUND',message='Tournament not found.'}) end
local t=data[ARGV[1]]
if t.status~='registration' then return cjson.encode({ok=false,code='CLOSED',message='Registration is closed.'}) end
if tostring(t.createdBy or '')==ARGV[2] then return cjson.encode({ok=false,code='HOST_CANNOT_JOIN',message='The tournament organizer cannot enter their own tournament.'}) end
if type(t.participants)~='table' then t.participants={} end
for _,p in ipairs(t.participants) do if tostring(p.id)==ARGV[2] then return cjson.encode({ok=false,code='ALREADY_JOINED',message='You are already registered.'}) end end
if #t.participants >= tonumber(t.maxPlayers or 64) then return cjson.encode({ok=false,code='FULL',message='This tournament is full.'}) end
local p=cjson.decode(ARGV[3]); table.insert(t.participants,p)
data[ARGV[1]]=t
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,tournament=t})
`;

const START_TOURNAMENT_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw)
if not ok or type(data)~='table' or type(data[ARGV[1]])~='table' then return cjson.encode({ok=false,code='NOT_FOUND',message='Tournament not found.'}) end
local t=data[ARGV[1]]
if t.status~='registration' then return cjson.encode({ok=false,code='BAD_STATUS',message='Tournament is not accepting registrations.'}) end
if type(t.participants)~='table' or #t.participants<2 then return cjson.encode({ok=false,code='NOT_ENOUGH_PLAYERS',message='At least two players are required.'}) end
-- Build the first round inside the same Lua transaction that closes
-- registration. A player joining at the same time can never be omitted from
-- the bracket due to a GET -> compute -> SET race in the application layer.
local participants={}
for _,p in ipairs(t.participants) do
  if type(p)=='table' and p.id then table.insert(participants,tostring(p.id)) end
end
if #participants<2 then return cjson.encode({ok=false,code='NOT_ENOUGH_PLAYERS',message='At least two valid players are required.'}) end
local size=2
while size<#participants do size=size*2 end
local matches={}
for i=1,size,2 do
  local a=participants[i]
  local b=participants[i+1]
  local isBye=(b==nil)
  table.insert(matches,{
    id='r1-m'..tostring(math.floor((i+1)/2)),
    round=1,index=math.floor((i+1)/2),
    playerA=a or cjson.null, playerB=b or cjson.null,
    winnerId=isBye and a or cjson.null,
    status=isBye and 'bye' or 'pending'
  })
end
t.bracket={{number=1,name='Round 1',matches=matches}}
t.status='active'; t.startedAt=tonumber(ARGV[2]); data[ARGV[1]]=t
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,tournament=t})
`;

const UPDATE_TOURNAMENT_BRACKET_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw)
if not ok or type(data)~='table' or type(data[ARGV[1]])~='table' then return cjson.encode({ok=false,code='NOT_FOUND'}) end
local t=data[ARGV[1]]
if t.status~='active' then return cjson.encode({ok=false,code='BAD_STATUS'}) end
t.bracket=cjson.decode(ARGV[2]); data[ARGV[1]]=t
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,tournament=t})
`;

const CREATE_CLUB_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw)
if not ok or type(data)~='table' then data={} end
local club=cjson.decode(ARGV[2])
local tag=string.lower(tostring(club.tag or ''))
for _,entry in pairs(data) do if string.lower(tostring(entry.tag or ''))==tag then return cjson.encode({ok=false,code='TAG_TAKEN',message='That club tag is already in use.'}) end end
data[ARGV[1]]=club
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,club=club})
`;

const CLUB_MEMBERSHIP_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw)
if not ok or type(data)~='table' or type(data[ARGV[1]])~='table' then return cjson.encode({ok=false,code='NOT_FOUND',message='Club not found.'}) end
local club=data[ARGV[1]]
if type(club.members)~='table' then club.members={} end
local exists=false
for i,p in ipairs(club.members) do if tostring(p.id)==ARGV[2] then exists=true; if ARGV[3]=='leave' then table.remove(club.members,i) end; break end end
if ARGV[3]=='join' then
 if exists then return cjson.encode({ok=false,code='ALREADY_MEMBER',message='You are already a member.'}) end
 if #club.members >= tonumber(club.maxMembers or 50) then return cjson.encode({ok=false,code='FULL',message='This club is full.'}) end
 table.insert(club.members,cjson.decode(ARGV[4]))
elseif ARGV[3]=='leave' then
 if tostring(club.ownerId)==ARGV[2] then return cjson.encode({ok=false,code='OWNER_CANNOT_LEAVE',message='The club owner must transfer ownership before leaving.'}) end
 if not exists then return cjson.encode({ok=false,code='NOT_MEMBER',message='You are not a member.'}) end
else return cjson.encode({ok=false,code='BAD_ACTION'}) end
data[ARGV[1]]=club
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,club=club})
`;

const CREATE_SEASON_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw)
if not ok or type(data)~='table' then data={} end
if type(data.items)~='table' then data.items={} end
if data.currentId and data.items[data.currentId] and data.items[data.currentId].status=='active' then data.items[data.currentId].status='completed' end
local season=cjson.decode(ARGV[2])
data.items[ARGV[1]]=season; data.currentId=ARGV[1]
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,season=season})
`;


const RECORD_TOURNAMENT_RESULT_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw)
if not ok or type(data)~='table' or type(data[ARGV[1]])~='table' then return cjson.encode({ok=false,code='NOT_FOUND',message='Tournament not found.'}) end
local t=data[ARGV[1]]
if t.status~='active' then return cjson.encode({ok=false,code='BAD_STATUS',message='Tournament is not active.'}) end
if type(t.bracket)~='table' then return cjson.encode({ok=false,code='NO_BRACKET',message='No bracket exists.'}) end
local match=nil
for _,round in ipairs(t.bracket) do
  if type(round.matches)=='table' then
    for _,m in ipairs(round.matches) do if tostring(m.id)==ARGV[2] then match=m end end
  end
end
if not match then return cjson.encode({ok=false,code='MATCH_NOT_FOUND',message='Match not found.'}) end
if match.status~='pending' then return cjson.encode({ok=false,code='MATCH_RESOLVED',message='This match has already been resolved.'}) end
local winner=ARGV[3]
if winner~=tostring(match.playerA or '') and winner~=tostring(match.playerB or '') then return cjson.encode({ok=false,code='INVALID_WINNER',message='Winner must be one of the two players.'}) end
match.winnerId=winner; match.status='completed'; match.completedAt=tonumber(ARGV[4])
local currentRound=match.round
local roundData=nil
for _,round in ipairs(t.bracket) do if tonumber(round.number)==tonumber(currentRound) then roundData=round end end
local allDone=true
for _,m in ipairs(roundData.matches) do if m.status=='pending' then allDone=false end end
if allDone then
  local winners={}
  for _,m in ipairs(roundData.matches) do if m.winnerId then table.insert(winners,tostring(m.winnerId)) end end
  if #winners==1 then
    t.status='completed'; t.winnerId=winners[1]; t.completedAt=tonumber(ARGV[4])
  elseif #winners>1 then
    local nextMatches={}
    for i=1,#winners,2 do
      local a=winners[i]; local b=winners[i+1]
      local m={id='r'..tostring(currentRound+1)..'-m'..tostring(math.floor((i+1)/2)),round=currentRound+1,index=math.floor((i+1)/2),playerA=a,playerB=b,winnerId=(b==nil and a or nil),status=(b==nil and 'bye' or 'pending')}
      table.insert(nextMatches,m)
    end
    table.insert(t.bracket,{number=currentRound+1,name='Round '..tostring(currentRound+1),matches=nextMatches})
    if #nextMatches==1 and nextMatches[1].status=='bye' then t.status='completed'; t.winnerId=nextMatches[1].winnerId; t.completedAt=tonumber(ARGV[4]) end
  end
end
-- Award exactly 10 Crossover Points to the champion once, only after
-- the final match is recorded. The organizer is prohibited from joining.
if t.status=='completed' and t.winnerId and not t.prizeAwardedAt then
  local scoreRaw=redis.call('GET',KEYS[2]) or '{"users":{}}'
  local scoreOk,scores=pcall(cjson.decode,scoreRaw)
  if not scoreOk or type(scores)~='table' then return cjson.encode({ok=false,code='INVALID_SCORE_STORE',message='Could not award the tournament prize because the score database is invalid.'}) end
  if type(scores.users)~='table' then scores.users={} end
  local championId=tostring(t.winnerId)
  local champion=scores.users[championId]
  if type(champion)~='table' then champion={points=0} end
  champion.points=math.max(0,tonumber(champion.points or 0))+10
  scores.users[championId]=champion
  redis.call('SET',KEYS[2],cjson.encode(scores))
  local tx={id='tournament:'..tostring(t.id)..':champion',type='tournament_reward',at=tonumber(ARGV[4]),amount=10,itemName='Tournament Champion Reward',game=t.game}
  redis.call('LPUSH',KEYS[3],cjson.encode(tx)); redis.call('LTRIM',KEYS[3],0,99)
  redis.call('SET',KEYS[4],'1','EX',31536000)
  t.prizeAwardedAt=tonumber(ARGV[4]); t.prizePoints=10
end
data[ARGV[1]]=t
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,tournament=t})
`;

const CREATE_EVENT_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw)
if not ok or type(data)~='table' then data={} end
local event=cjson.decode(ARGV[2])
local now=tonumber(ARGV[3])
if data[ARGV[1]] then return cjson.encode({ok=false,code='ID_EXISTS'}) end
if event.scope=='guild' then
  local guildId=tostring(event.guildId or '')
  if guildId=='' then return cjson.encode({ok=false,code='GUILD_REQUIRED',message='Choose a Discord server for this local event.'}) end
  if type(data._guildCooldowns)~='table' then data._guildCooldowns={} end
  local last=tonumber(data._guildCooldowns[guildId] or 0)
  local retryAt=last+604800000
  if last>0 and now<retryAt then
    return cjson.encode({ok=false,code='GUILD_COOLDOWN',retryAt=retryAt,message='This server has already created an event in the last 7 days.'})
  end
  data._guildCooldowns[guildId]=now
end
-- Global events are bot-owner-only and have no per-server cooldown or
-- per-creator upcoming-event quota. Local events are limited by guild.
-- Keep the archive bounded by pruning the oldest terminal events only;
-- upcoming/active events are never removed to make room for a new event.
local count=0
for id,entry in pairs(data) do
  if type(entry)=='table' and entry.id then count=count+1 end
end
while count>=300 do
  local oldestId=nil; local oldestAt=nil
  for id,entry in pairs(data) do
    if type(entry)=='table' and entry.id and (entry.status=='completed' or entry.status=='cancelled') then
      local at=tonumber(entry.completedAt or entry.cancelledAt or entry.startsAt or entry.createdAt or 0)
      if not oldestAt or at<oldestAt then oldestId=id; oldestAt=at end
    end
  end
  if not oldestId then break end
  data[oldestId]=nil; count=count-1
end
data[ARGV[1]]=event
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,event=event})
`;

const RSVP_EVENT_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw)
if not ok or type(data)~='table' or type(data[ARGV[1]])~='table' then return cjson.encode({ok=false,code='NOT_FOUND',message='Event not found.'}) end
local event=data[ARGV[1]]
if event.status~='upcoming' then return cjson.encode({ok=false,code='EVENT_CLOSED',message='This event is no longer accepting RSVPs.'}) end
if tonumber(event.startsAt or 0)<=tonumber(ARGV[5]) then
  event.status='completed'; event.completedAt=tonumber(ARGV[5]); data[ARGV[1]]=event
  redis.call('SET',KEYS[1],cjson.encode(data))
  return cjson.encode({ok=false,code='EVENT_CLOSED',message='This event has already started.'})
end
if type(event.attendees)~='table' then event.attendees={} end
local userId=ARGV[2]
if ARGV[3]=='leave' then
  if event.attendees[userId]==nil then return cjson.encode({ok=false,code='NOT_REGISTERED',message='You are not registered for this event.'}) end
  event.attendees[userId]=nil
elseif ARGV[3]=='join' then
  if event.attendees[userId]~=nil then return cjson.encode({ok=false,code='ALREADY_REGISTERED',message='You are already registered.'}) end
  local count=0; for _ in pairs(event.attendees) do count=count+1 end
  if count>=tonumber(event.maxAttendees or 100) then return cjson.encode({ok=false,code='EVENT_FULL',message='This event is full.'}) end
  event.attendees[userId]=cjson.decode(ARGV[4])
else return cjson.encode({ok=false,code='BAD_ACTION'}) end
data[ARGV[1]]=event
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,event=event})
`;

const CANCEL_EVENT_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw)
if not ok or type(data)~='table' or type(data[ARGV[1]])~='table' then return cjson.encode({ok=false,code='NOT_FOUND',message='Event not found.'}) end
local event=data[ARGV[1]]
if event.status~='upcoming' then return cjson.encode({ok=false,code='EVENT_CLOSED',message='Only upcoming events can be cancelled.'}) end
event.status='cancelled'; event.cancelledAt=tonumber(ARGV[2]); event.cancelledBy=ARGV[3]
data[ARGV[1]]=event
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,event=event})
`;

const CLAIM_SEASON_REWARD_SCRIPT = `
local seasonRaw=redis.call('GET',KEYS[1]) or '{}'
local ok,seasons=pcall(cjson.decode,seasonRaw)
if not ok or type(seasons)~='table' then return cjson.encode({ok=false,code='NO_SEASON'}) end
local seasonId=tostring(seasons.currentId or '')
local season=seasons.items and seasons.items[seasonId]
if type(season)~='table' or season.status~='active' then return cjson.encode({ok=false,code='NO_SEASON'}) end
if seasonId~=tostring(ARGV[5]) then return cjson.encode({ok=false,code='SEASON_CHANGED'}) end
local level=tonumber(ARGV[1]); local track=tostring(ARGV[2]); local userId=tostring(ARGV[3])
local reward=nil
if type(season.rewards)~='table' or #season.rewards==0 then season.rewards=cjson.decode(ARGV[6]); seasons.items[seasonId]=season; redis.call('SET',KEYS[1],cjson.encode(seasons)) end
for _,entry in ipairs(season.rewards or {}) do
  if tonumber(entry.level)==level and tostring(entry.track)==track then reward=entry; break end
end
if not reward then return cjson.encode({ok=false,code='REWARD_NOT_FOUND'}) end
local progressRaw=redis.call('GET',KEYS[2]) or '{}'
local pOk,progress=pcall(cjson.decode,progressRaw)
if not pOk or type(progress)~='table' then progress={} end
local xp=tonumber(progress.xp or 0)
if xp < ((level-1)*100) then return cjson.encode({ok=false,code='REWARD_NOT_EARNED'}) end
if type(progress.claimedRewards)~='table' then progress.claimedRewards={} end
local claimId=tostring(level)..':'..track
if progress.claimedRewards[claimId] then return cjson.encode({ok=false,code='ALREADY_CLAIMED'}) end
if track=='premium' then
  local premRaw=redis.call('GET',KEYS[4]) or '{}'
  local premOk,premium=pcall(cjson.decode,premRaw)
  local entry=premOk and type(premium)=='table' and type(premium.users)=='table' and premium.users[userId] or nil
  if type(entry)~='table' or (entry['until'] and entry['until']~=cjson.null and tonumber(entry['until']) and tonumber(entry['until'])<=tonumber(ARGV[4])) then
    return cjson.encode({ok=false,code='PREMIUM_REQUIRED'})
  end
end
local scoreRaw=redis.call('GET',KEYS[3]) or '{"users":{}}'
local sOk,scores=pcall(cjson.decode,scoreRaw)
if not sOk or type(scores)~='table' then return cjson.encode({ok=false,code='INVALID_SCORE_STORE'}) end
if type(scores.users)~='table' then scores.users={} end
local record=scores.users[userId] or {}
local points=tonumber(reward.points or 0)
local itemId=tostring(reward.itemId or '')
local itemGranted=false
if itemId~='' then
  if type(record.items)~='table' then record.items={} end
  local owned=false
  for _,id in ipairs(record.items) do if tostring(id)==itemId then owned=true; break end end
  if not owned then table.insert(record.items,itemId); itemGranted=true
  else points=points+tonumber(reward.duplicatePoints or 0) end
end
record.points=tonumber(record.points or 0)+points
scores.users[userId]=record
progress.claimedRewards[claimId]=true
progress.updatedAt=tonumber(ARGV[4])
redis.call('SET',KEYS[2],cjson.encode(progress))
redis.call('SET',KEYS[3],cjson.encode(scores))
local tx={id='season:'..seasonId..':'..userId..':'..claimId,type='season_reward',at=tonumber(ARGV[4]),amount=points,itemId=(itemGranted and itemId or '')}
redis.call('LPUSH',KEYS[5],cjson.encode(tx)); redis.call('LTRIM',KEYS[5],0,99)
return cjson.encode({ok=true,level=level,track=track,points=points,itemId=(itemGranted and itemId or cjson.null),progress=progress})
`;

const UPDATE_REPORT_SCRIPT = `
local raw=redis.call('GET',KEYS[1]) or '{}'
local ok,data=pcall(cjson.decode,raw)
if not ok or type(data)~='table' or type(data[ARGV[1]])~='table' then return cjson.encode({ok=false,code='NOT_FOUND',message='Report not found.'}) end
local report=data[ARGV[1]]
report.status=ARGV[2]; report.reviewedAt=tonumber(ARGV[3]); report.reviewedBy=ARGV[4]
local notes=cjson.decode(ARGV[5]); report.moderatorNotes=notes
 data[ARGV[1]]=report
redis.call('SET',KEYS[1],cjson.encode(data))
return cjson.encode({ok=true,report=report})
`;

async function createTournament(input, creator) {
  const name = String(input.name || '').trim().slice(0, 60);
  const game = String(input.game || '').toLowerCase();
  const scope = input.scope === 'global' ? 'global' : 'guild';
  const maxLimit = scope === 'global' ? 250 : 64;
  const maxPlayers = Math.max(2, Math.min(maxLimit, Math.floor(Number(input.maxPlayers) || 16)));
  if (name.length < 3) throw new Error('Tournament name must contain at least 3 characters.');
  if (!GAMES.has(game)) throw new Error('Choose Tic Tac Toe or Connect 4 for the first tournament release.');
  const guildId = scope === 'guild' ? String(input.guildId || '') : '';
  if (scope === 'guild' && !/^\d{17,20}$/.test(guildId)) { const err = new Error('Choose a valid Discord server.'); err.code = 'GUILD_REQUIRED'; throw err; }
  const id = `cx-${crypto.randomBytes(5).toString('hex')}`;
  const tournament = {
    id, name, game, scope, guildId: scope === 'guild' ? guildId : null,
    guildName: scope === 'guild' ? String(input.guildName || 'Discord server').trim().slice(0, 100) : null,
    format: 'single_elimination', status: 'registration', maxPlayers,
    participants: [], createdBy: String(creator.id), createdByName: String(creator.username || 'Host').slice(0, 80),
    prize: '10 Crossover Points for first place', prizePoints: 10, createdAt: Date.now(),
  };
  return runScript(CREATE_TOURNAMENT_SCRIPT, [KEYS.tournaments], [id, JSON.stringify(tournament), Date.now()]);
}

async function joinTournament(id, user) {
  const participant = { id: String(user.id), username: String(user.username || 'Player').slice(0, 80), joinedAt: Date.now() };
  return runScript(JOIN_TOURNAMENT_SCRIPT, [KEYS.tournaments], [id, participant.id, JSON.stringify(participant)]);
}

async function startTournament(id) {
  // Registration close + bracket generation + status transition are one
  // server-side transaction, so a concurrent RSVP cannot be dropped.
  return runScript(START_TOURNAMENT_SCRIPT, [KEYS.tournaments], [id, Date.now()]);
}

async function createClub(input, owner) {
  const name = String(input.name || '').trim().slice(0, 40);
  const tag = String(input.tag || '').trim().replace(/[^a-z0-9]/gi, '').slice(0, 5).toUpperCase();
  if (name.length < 3 || tag.length < 2) throw new Error('Enter a club name (3+ characters) and a tag (2–5 letters/numbers).');
  const id = `club-${crypto.randomBytes(5).toString('hex')}`;
  const club = {
    id, name, tag, ownerId: String(owner.id), ownerName: String(owner.username || 'Owner').slice(0, 80),
    members: [{ id: String(owner.id), username: String(owner.username || 'Owner').slice(0, 80), joinedAt: Date.now(), role: 'owner' }],
    maxMembers: 50, createdAt: Date.now(), rating: 1000, description: String(input.description || '').trim().slice(0, 180),
  };
  return runScript(CREATE_CLUB_SCRIPT, [KEYS.clubs], [id, JSON.stringify(club)]);
}

async function changeClubMembership(id, user, action) {
  const member = { id: String(user.id), username: String(user.username || 'Player').slice(0, 80), joinedAt: Date.now(), role: 'member' };
  return runScript(CLUB_MEMBERSHIP_SCRIPT, [KEYS.clubs], [id, member.id, action, JSON.stringify(member)]);
}

function defaultSeasonRewards() {
  return [
    { level: 1, track: 'free', type: 'points', points: 50, label: '50 Crossover Points' },
    { level: 5, track: 'free', type: 'points', points: 100, label: '100 Crossover Points' },
    { level: 10, track: 'free', type: 'item', itemId: 'title_strategist', duplicatePoints: 40, label: 'Strategist Title' },
    { level: 15, track: 'premium', type: 'item', itemId: 'title_champion', duplicatePoints: 60, label: 'Champion Title' },
    { level: 20, track: 'free', type: 'points', points: 200, label: '200 Crossover Points' },
    { level: 25, track: 'premium', type: 'item', itemId: 'frame_fire', duplicatePoints: 100, label: 'Fire Avatar Frame' },
    { level: 30, track: 'free', type: 'points', points: 300, label: '300 Crossover Points' },
    { level: 35, track: 'premium', type: 'item', itemId: 'title_legend', duplicatePoints: 150, label: 'Legend Title' },
    { level: 40, track: 'free', type: 'points', points: 400, label: '400 Crossover Points' },
    { level: 45, track: 'premium', type: 'item', itemId: 'frame_crown', duplicatePoints: 200, label: 'Crown Avatar Frame' },
    { level: 50, track: 'free', type: 'points', points: 750, label: 'Season Champion Reward' },
  ];
}

async function claimSeasonReward(userId, level, track) {
  const n = Math.floor(Number(level));
  const lane = String(track || '').toLowerCase();
  if (!Number.isInteger(n) || n < 1 || n > 50 || !['free', 'premium'].includes(lane)) throw new Error('Invalid season reward selection.');
  const rewards = defaultSeasonRewards();
  const reward = rewards.find((entry) => entry.level === n && entry.track === lane);
  if (!reward) { const err = new Error('No reward exists at that level on this track.'); err.code = 'REWARD_NOT_FOUND'; throw err; }
  if (reward.itemId && !getItem(reward.itemId)) throw new Error('The configured season reward is not present in the item catalog.');
  const seasons = await remoteGetJSON(KEYS.seasons, { currentId: null, items: {} });
  const seasonId = seasons.currentId;
  if (!seasonId || !seasons.items?.[seasonId] || seasons.items[seasonId].status !== 'active') { const err = new Error('There is no active season.'); err.code = 'NO_SEASON'; throw err; }
  return runScript(CLAIM_SEASON_REWARD_SCRIPT,
    [KEYS.seasons, `${PROGRESS_PREFIX}${seasonId}:${userId}`, 'crossover:scores', 'crossover:premium', `crossover:transactions:user:${userId}`],
    [n, lane, String(userId), Date.now(), String(seasonId), JSON.stringify(rewards)]);
}

async function createSeason(input, creator) {
  const name = String(input.name || '').trim().slice(0, 60);
  if (name.length < 3) throw new Error('Season name must contain at least 3 characters.');
  const id = `season-${crypto.randomBytes(5).toString('hex')}`;
  const season = {
    id, name, status: 'active', createdAt: Date.now(), createdBy: String(creator.id),
    startsAt: Date.now(), endsAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
    missions: [
      { id: 'play-10', name: 'Play 10 matches', type: 'matches', target: 10, rewardXP: 100 },
      { id: 'win-5', name: 'Win 5 matches', type: 'wins', target: 5, rewardXP: 100 },
      { id: 'xo-5', name: 'Play 5 Tic Tac Toe matches', type: 'game_matches', game: 'xo', target: 5, rewardXP: 75 },
      { id: 'c4-3', name: 'Play 3 Connect 4 matches', type: 'game_matches', game: 'connect4', target: 3, rewardXP: 75 },
    ],
    rewards: defaultSeasonRewards(),
  };
  return runScript(CREATE_SEASON_SCRIPT, [KEYS.seasons], [id, JSON.stringify(season)]);
}

async function recordTournamentResult(id, matchId, winnerId) {
  const safeWinner = String(winnerId || '');
  if (!/^\d{17,20}$/.test(safeWinner)) throw new Error('Invalid tournament winner.');
  return runScript(RECORD_TOURNAMENT_RESULT_SCRIPT, [
    KEYS.tournaments, 'crossover:scores', `crossover:transactions:user:${safeWinner}`,
    `crossover:platform:tournament-award:${String(id)}`,
  ], [id, matchId, safeWinner, Date.now()]);
}

function getTournamentGuildCooldowns(data, guildIds = [], now = Date.now()) {
  const stored = asObject(asObject(data)._guildCooldowns);
  const result = {};
  for (const guildId of guildIds.map(String)) {
    const lastCreatedAt = Number(stored[guildId] || 0);
    result[guildId] = {
      lastCreatedAt,
      availableAt: lastCreatedAt > 0 ? lastCreatedAt + 7 * 24 * 60 * 60 * 1000 : 0,
      remainingMs: lastCreatedAt > 0 ? Math.max(0, lastCreatedAt + 7 * 24 * 60 * 60 * 1000 - now) : 0,
    };
  }
  return result;
}

async function createEvent(input, creator) {
  const name = String(input.name || '').trim().slice(0, 70);
  const description = String(input.description || '').trim().slice(0, 400);
  const startsAt = Math.floor(Number(input.startsAt));
  const scope = input.scope === 'global' ? 'global' : 'guild';
  const maxAttendees = Math.max(2, Math.min(scope === 'global' ? 1000 : 250, Math.floor(Number(input.maxAttendees) || 50)));
  const category = ['gaming', 'community', 'tournament'].includes(String(input.category || 'gaming')) ? String(input.category || 'gaming') : 'gaming';
  const repeatFrequency = ['weekly', 'monthly'].includes(String(input.repeatFrequency || '')) ? String(input.repeatFrequency) : 'none';
  const repeatCount = Math.max(2, Math.min(12, Math.floor(Number(input.repeatCount) || 4)));
  if (name.length < 3) throw new Error('Event name must contain at least 3 characters.');
  if (!Number.isFinite(startsAt) || startsAt < Date.now() + 5 * 60 * 1000 || startsAt > Date.now() + 365 * 24 * 60 * 60 * 1000) throw new Error('Choose an event time from five minutes to one year in the future.');
  const guildId = scope === 'guild' ? String(input.guildId || '') : '';
  if (scope === 'guild' && !/^\d{17,20}$/.test(guildId)) { const err = new Error('Choose a valid Discord server.'); err.code = 'GUILD_REQUIRED'; throw err; }
  const id = `event-${crypto.randomBytes(5).toString('hex')}`;
  const event = {
    id, name, description, category, scope,
    guildId: scope === 'guild' ? guildId : null,
    guildName: scope === 'guild' ? String(input.guildName || 'Discord server').trim().slice(0, 100) : null,
    startsAt, maxAttendees, attendees: {}, status: 'upcoming', createdBy: String(creator.id),
    createdByName: String(creator.username || 'Host').slice(0, 80),
    location: String(input.location || 'Crossover Discord').trim().slice(0, 100),
    recurrence: repeatFrequency === 'none' ? null : { frequency: repeatFrequency, count: repeatCount },
    createdAt: Date.now(),
  };
  return runScript(CREATE_EVENT_SCRIPT, [KEYS.events], [id, JSON.stringify(event), Date.now()]);
}

function getEventGuildCooldowns(data, guildIds = [], now = Date.now()) {
  const stored = asObject(asObject(data)._guildCooldowns);
  const result = {};
  for (const guildId of guildIds.map(String)) {
    const lastCreatedAt = Number(stored[guildId] || 0);
    const availableAt = lastCreatedAt > 0 ? lastCreatedAt + 7 * 24 * 60 * 60 * 1000 : 0;
    result[guildId] = { lastCreatedAt, availableAt, remainingMs: Math.max(0, availableAt - now) };
  }
  return result;
}

async function respondToEvent(id, user, action) {
  const attendee = { id: String(user.id), username: String(user.username || 'Player').slice(0, 80), at: Date.now() };
  if (!['join', 'leave'].includes(action)) throw new Error('Invalid event RSVP action.');
  return runScript(RSVP_EVENT_SCRIPT, [KEYS.events], [id, attendee.id, action, JSON.stringify(attendee), Date.now()]);
}

async function cancelEvent(id, actorId) {
  return runScript(CANCEL_EVENT_SCRIPT, [KEYS.events], [id, Date.now(), actorId]);
}

async function updateReport(id, status, reviewerId, notes = '') {
  if (!['open', 'reviewed', 'dismissed', 'actioned'].includes(status)) throw new Error('Invalid report status.');
  return runScript(UPDATE_REPORT_SCRIPT, [KEYS.reports], [id, status, Date.now(), reviewerId, JSON.stringify(String(notes).slice(0, 1000))]);
}

async function getPlatformSnapshot(userId, options = {}) {
  const includeAdmin = options.includeAdmin === true;
  const [ratings, queue, tournaments, clubs, seasons, reports, heartbeat, stats, events, scores, visibility] = await Promise.all([
    remoteGetJSON(KEYS.ratings, {}), remoteGetJSON(KEYS.queue, { games: {} }),
    remoteGetJSON(KEYS.tournaments, {}), remoteGetJSON(KEYS.clubs, {}),
    remoteGetJSON(KEYS.seasons, { currentId: null, items: {} }), remoteGetJSON(KEYS.reports, {}),
    remoteGetJSON(KEYS.heartbeat, {}), remoteGetJSON(KEYS.stats, { days: {}, guildNames: {} }),
    remoteGetJSON(KEYS.events, {}), remoteGetJSON('crossover:scores', { users: {} }), getPlayersVisibility(),
  ]);
  const activeSeason = seasons.currentId ? seasons.items?.[seasons.currentId] || null : null;
  const progress = activeSeason && userId
    ? await remoteGetJSON(`${PROGRESS_PREFIX}${activeSeason.id}:${userId}`, { xp: 0, matches: 0, wins: 0, missions: {} })
    : { xp: 0, matches: 0, wins: 0, missions: {} };
  const queueCounts = Object.fromEntries(Object.entries(asObject(queue.games)).map(([game, entries]) => [game, Object.keys(asObject(entries)).length]));
  // Reports contain private player-to-player transcripts. Never include them
  // in the general player snapshot or the public /api/platform response.
  const reportsList = includeAdmin
    ? Object.values(asObject(reports)).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)).slice(0, 100)
    : [];
  const now = Date.now();
  const days = Object.entries(asObject(stats.days)).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 7);
  const analytics = days.reduce((acc, [, day]) => {
    acc.matches += Number(day.total || 0);
    for (const [game, count] of Object.entries(asObject(day.games))) acc.games[game] = (acc.games[game] || 0) + Number(count || 0);
    return acc;
  }, { matches: 0, games: {} });
  const safeLeaderboard = (game) => leaderboardRows(ratings, game).map((row) => ({
    publicId: publicPlayerId(row.userId),
    name: String(scores.users?.[row.userId]?.name || 'Crossover Player').slice(0, 80),
    isYou: String(row.userId) === String(userId),
    ...(visibility.userId ? { discordId: row.userId } : {}),
    rating: row.rating, peak: row.peak, wins: row.wins, losses: row.losses,
    draws: row.draws, games: row.games, tier: row.tier,
  }));
  return {
    ranked: {
      xo: safeLeaderboard('xo'), connect4: safeLeaderboard('connect4'),
      mine: userId ? { xo: asObject(ratings[userId]).xo || null, connect4: asObject(ratings[userId]).connect4 || null } : {},
    },
    tournaments: tournamentRows(tournaments, userId, {
      visibleGuildIds: options.visibleGuildIds || [],
      manageableGuildIds: options.manageableGuildIds || [],
      isBotOwner: options.isBotOwner === true,
      includeAllGuildTournaments: options.includeAllGuildTournaments === true,
    }),
    tournamentCooldowns: getTournamentGuildCooldowns(tournaments, options.cooldownGuildIds || [], now),
    eventCooldowns: getEventGuildCooldowns(events, options.eventCooldownGuildIds || [], now),
    clubs: clubRows(clubs, userId), events: eventRows(events, now, userId, {
      visibleGuildIds: options.visibleGuildIds || [],
      manageableGuildIds: options.manageableGuildIds || [],
      isBotOwner: options.isBotOwner === true,
      includeAllGuildEvents: options.includeAllGuildEvents === true,
    }),
    activeSeason: activeSeason ? {
      id: String(activeSeason.id || ''), name: String(activeSeason.name || 'Season'), status: String(activeSeason.status || 'active'),
      startsAt: Number(activeSeason.startsAt || 0), endsAt: Number(activeSeason.endsAt || 0), createdAt: Number(activeSeason.createdAt || 0),
      missions: asArray(activeSeason.missions).map((mission) => ({
        id: String(mission.id || ''), name: String(mission.name || 'Mission'), type: String(mission.type || ''),
        game: mission.game ? String(mission.game) : null, target: Number(mission.target || 0), rewardXP: Number(mission.rewardXP || 0),
      })),
      rewards: (Array.isArray(activeSeason.rewards) ? activeSeason.rewards : defaultSeasonRewards()).map((reward) => ({
        level: Number(reward.level || 0), track: String(reward.track || 'free'), type: String(reward.type || 'points'),
        points: Number(reward.points || 0), itemId: reward.itemId ? String(reward.itemId) : null,
        duplicatePoints: Number(reward.duplicatePoints || 0), label: String(reward.label || 'Reward'),
      })),
    } : null, progress,
    operations: {
      online: Boolean(heartbeat.online) && now - Number(heartbeat.at || 0) <= 60_000,
      heartbeatAt: Number(heartbeat.at || 0), startedAt: Number(heartbeat.startedAt || 0),
      version: heartbeat.version || 'unknown', guilds: Number(heartbeat.guilds || 0),
      ping: heartbeat.ping == null ? null : Number(heartbeat.ping),
      activeMatches: Number(heartbeat.activeMatches || 0), activeThreads: Number(heartbeat.activeThreads || 0),
      errors: Number(heartbeat.operations?.errors || 0), interactions: Number(heartbeat.operations?.interactions || 0),
      interactionsSlow: Number(heartbeat.operations?.interactionsSlow || 0), interactionsUnacked: Number(heartbeat.operations?.interactionsUnacked || 0),
      unknownInteractions: Number(heartbeat.operations?.unknownInteractions || 0), duplicateInteractions: Number(heartbeat.operations?.duplicateInteractions || 0),
      recentErrors: Array.isArray(heartbeat.operations?.recentErrors) ? heartbeat.operations.recentErrors.slice(0, 10) : [],
      topCommands: heartbeat.operations?.commands || {}, recoveryCounts: heartbeat.operations?.recoveries || {},
      antiAbuseSignals: Number(heartbeat.operations?.antiAbuseSignals || 0), backupStats: heartbeat.operations?.backups || {},
      queueCounts,
      ...(includeAdmin ? { openReports: reportsList.filter((r) => r.status === 'open').length, analytics, redis: heartbeat.redis || null } : {}),
    },
    reports: reportsList,
  };
}

module.exports = {
  KEYS, tierFor, leaderboardRows, tournamentRows, clubRows, eventRows, buildBracket, getTournamentGuildCooldowns, getEventGuildCooldowns,
  createTournament, joinTournament, startTournament, createClub, changeClubMembership,
  createSeason, defaultSeasonRewards, claimSeasonReward, recordTournamentResult, createEvent, respondToEvent, cancelEvent, updateReport, getPlatformSnapshot,
};
