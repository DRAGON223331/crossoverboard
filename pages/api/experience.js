import { getSession } from '../../lib/session';
import { protectMutation, protectRead } from '../../lib/security';
import { isOwner } from '../../lib/owner';
import { getOwnerPanelSession } from '../../lib/ownerGate';
import { fetchMutualGuilds, fetchUserGuilds, getUserGuildAccess } from '../../lib/discord';
import { areBlocked, getFriendIds, getFriends, publicPlayerId, remoteGetJSON, getRedisDiagnostics } from '../../lib/redis';
import {
  KEYS as PLATFORM_KEYS, getPlatformSnapshot, recordTournamentResult,
} from '../../lib/platform';
import { classifyExperienceFailure } from '../../lib/experienceDiagnostics';
import {
  KEYS, getCoreSnapshot, getCoreAdminSnapshot, partyAction, saveShowcase,
  warAction, refereeAction, checkInEvent, pushNotification, markNotificationsRead,
  publishActivity, recordFraudSignal, getFraudRisk, createBackup, verifyBackup, restoreBackup, evaluateServerAchievements,
} from '../../lib/core';

function fail(res, status, message, code = null) {
  return res.status(status).json({ error: message, ...(code ? { code } : {}) });
}

function findMatch(tournament, matchId) {
  for (const round of (Array.isArray(tournament?.bracket) ? tournament.bracket : [])) {
    for (const match of (Array.isArray(round?.matches) ? round.matches : [])) {
      if (String(match.id) === String(matchId)) return match;
    }
  }
  return null;
}
function selectedWinner(tournament, publicId) {
  return (Array.isArray(tournament?.participants) ? tournament.participants : [])
    .find((participant) => publicPlayerId(participant.id) === String(publicId));
}
async function requireGuildManager(session, guildId, owner) {
  if (owner) return { inGuild: true, canManage: true, isServerOwner: true };
  const access = await getUserGuildAccess(session.accessToken, String(guildId || ''));
  if (!access.inGuild || (!access.canManage && !access.isServerOwner)) {
    const error = new Error('You must still belong to that Discord server and have Manage Server or Administrator permission.');
    error.status = 403;
    throw error;
  }
  return access;
}
async function assertRiskAllowed(userId, action) {
  const risk = await getFraudRisk(userId);
  if (risk.score >= 30) {
    const error = new Error('This action is temporarily restricted by Crossover anti-fraud protection.');
    error.status = 429;
    error.code = 'RISK_RESTRICTED';
    throw error;
  }
  return risk;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const session = await getSession(req);
  if (!session) return fail(res, 401, 'Not logged in.');
  const user = { id: String(session.user.id), username: String(session.user.username || 'Crossover Player') };
  const owner = isOwner(session) && Boolean(await getOwnerPanelSession(req));

  if (req.method === 'GET') {
    if (!(await protectRead(req, res, user.id, 'experience', { limit: 30, windowSeconds: 60 }))) return;

    let stage = 'redis-health';
    let redisHealth = null;
    try {
      redisHealth = await getRedisDiagnostics();
      if (!redisHealth?.configured || !redisHealth?.primary?.online) {
        const failure = classifyExperienceFailure(stage, new Error('Primary Redis health check failed.'), redisHealth);
        console.error('Experience snapshot unavailable:', failure.code, redisHealth?.primary?.error || 'Redis is not configured.');
        return fail(res, failure.status, failure.message, failure.code);
      }

      stage = 'discord-user';
      const userGuilds = await fetchUserGuilds(session.accessToken);

      stage = 'bot-heartbeat';
      // Check the heartbeat independently so a stale/offline bot is not
      // misreported as a generic Redis failure.
      const heartbeat = await remoteGetJSON('crossover:bot:heartbeat', null);
      const heartbeatAge = heartbeat?.at ? Date.now() - Number(heartbeat.at) : Infinity;
      if (!heartbeat || heartbeat.online !== true || !Number.isFinite(heartbeatAge) || heartbeatAge < 0 || heartbeatAge > 90_000) {
        const heartbeatError = new Error(!heartbeat ? 'Bot heartbeat is missing.' : 'Bot heartbeat is stale or offline.');
        const failure = classifyExperienceFailure(stage, heartbeatError, redisHealth);
        console.error('Experience snapshot unavailable:', failure.code, heartbeatError.message, `heartbeatAgeMs=${Number.isFinite(heartbeatAge) ? heartbeatAge : 'unknown'}`);
        return fail(res, failure.status, failure.message, failure.code);
      }
      if (!Array.isArray(heartbeat.guildList)) {
        const heartbeatError = new Error('Bot heartbeat guild list is missing.');
        const failure = classifyExperienceFailure(stage, heartbeatError, redisHealth);
        console.error('Experience snapshot unavailable:', failure.code, heartbeatError.message);
        return fail(res, failure.status, failure.message, failure.code);
      }
      // This also confirms that the bot's published guild roster can be
      // consumed by the same mutual-guild path used by server selectors.
      const mutualGuilds = await fetchMutualGuilds(session.accessToken);

      stage = 'platform-data';
      const [friends, friendIds] = await Promise.all([getFriends(user.id), getFriendIds(user.id)]);
      const platform = await getPlatformSnapshot(user.id, {
        includeAdmin: owner, isBotOwner: owner,
        manageableGuildIds: mutualGuilds.filter((guild) => guild.canManage).map((guild) => String(guild.id)),
        includeAllGuildTournaments: owner, includeAllGuildEvents: owner,
        visibleGuildIds: userGuilds.map((guild) => guild.id),
        cooldownGuildIds: mutualGuilds.map((guild) => guild.id),
        eventCooldownGuildIds: mutualGuilds.map((guild) => guild.id),
      });
      const core = await getCoreSnapshot(user.id, {
        includeAdmin: owner,
        visibleGuildIds: userGuilds.map((guild) => guild.id),
        guilds: mutualGuilds.map((guild) => ({ id: guild.id, name: guild.name })),
        manageableGuildIds: mutualGuilds.filter((guild) => guild.canManage).map((guild) => String(guild.id)),
        isBotOwner: owner,
      });
      const coreAdmin = owner ? await getCoreAdminSnapshot() : null;
      return res.status(200).json({
        platform, core, coreAdmin, owner,
        friends: friends.map((friend) => ({ id: friend.id, username: friend.username || 'Friend' })),
        friendIds: friendIds.map(String),
        guilds: mutualGuilds.map((guild) => ({ id: String(guild.id), name: String(guild.name), canManage: Boolean(guild.canManage || owner) })),
      });
    } catch (error) {
      const failure = classifyExperienceFailure(stage, error, redisHealth);
      console.error('Experience snapshot failed:', { stage, code: failure.code, message: error?.message || 'Unknown error', status: error?.status || null });
      return fail(res, failure.status, failure.message, failure.code);
    }
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).end();
  }
  if (!(await protectMutation(req, res, user.id, 'experience', { limit: 45, windowSeconds: 60 }))) return;

  const body = req.body || {};
  const action = String(body.action || '');
  try {
    if (['party.create', 'party.invite', 'war.create', 'war.accept', 'war.propose', 'referee.submit', 'referee.dispute', 'referee.resolve'].includes(action)) await assertRiskAllowed(user.id, action);

    if (action === 'party.create') {
      const result = await partyAction('create', user, { name: body.name });
      await publishActivity(user, 'party', 'created a new Crossover party', { partyId: result.party?.id });
      return res.status(201).json({ party: result.party });
    }
    if (action === 'party.invite') {
      const targetId = String(body.targetId || '');
      const friendIds = await getFriendIds(user.id);
      if (!friendIds.includes(targetId) || await areBlocked(user.id, targetId)) {
        await recordFraudSignal(user.id, 'invalid_party_invite', 'Tried to invite a user who is not a mutual friend.', 4);
        return fail(res, 403, 'Party invitations are limited to mutual Crossover friends.');
      }
      const friends = await getFriends(user.id);
      const target = friends.find((friend) => String(friend.id) === targetId);
      const parties = await remoteGetJSON(KEYS.parties, {});
      const members = await remoteGetJSON(KEYS.partyMembers, {});
      const partyId = String(body.partyId || members[user.id] || '');
      const party = parties[partyId];
      if (!party || String(party.ownerId) !== user.id) return fail(res, 403, 'Only your party leader can invite friends.');
      const result = await partyAction('invite', user, { partyId, targetId, targetName: target?.username || 'Friend' });
      return res.status(200).json({ party: result.party });
    }
    if (action === 'party.accept') {
      const parties = await remoteGetJSON(KEYS.parties, {});
      const party = parties[String(body.partyId || '')];
      if (!party || !party.invites?.[user.id]) return fail(res, 404, 'There is no invitation for this party.');
      const result = await partyAction('accept', user, { partyId: party.id, ownerId: party.ownerId });
      await publishActivity(user, 'party', `joined ${party.name || 'a Crossover party'}`, { partyId: party.id });
      return res.status(200).json({ party: result.party });
    }
    if (action === 'party.leave' || action === 'party.disband') {
      const result = await partyAction(action === 'party.leave' ? 'leave' : 'disband', user, { partyId: body.partyId });
      return res.status(200).json({ party: result.party || null });
    }
    if (action === 'showcase.save') {
      const showcase = await saveShowcase(user, body);
      return res.status(200).json({ showcase });
    }
    if (action === 'notifications.read' || action === 'notifications.readAll') {
      const result = await markNotificationsRead(user.id, action === 'notifications.read' ? String(body.id || '') : null);
      return res.status(200).json({ notifications: result.items || [] });
    }
    if (action === 'war.create') {
      const challengerGuildId = String(body.challengerGuildId || '');
      const opponentGuildId = String(body.opponentGuildId || '');
      if (challengerGuildId === opponentGuildId) return fail(res, 400, 'Choose two different Discord servers.');
      const mutualGuilds = await fetchMutualGuilds(session.accessToken);
      const challenger = mutualGuilds.find((guild) => String(guild.id) === challengerGuildId);
      const opponent = mutualGuilds.find((guild) => String(guild.id) === opponentGuildId);
      if (!challenger || !opponent) return fail(res, 403, 'Both servers must have Crossover installed and be available to your account.');
      await requireGuildManager(session, challengerGuildId, owner);
      const result = await warAction('create', user, challengerGuildId, {
        ...body, challengerGuildId, opponentGuildId,
        challengerName: challenger.name, opponentName: opponent.name,
      });
      await pushNotification(user.id, 'Server War created', `Your challenge to ${opponent.name} is waiting for acceptance.`, 'war', { warId: result.war?.id });
      await publishActivity(user, 'war', `challenged ${opponent.name} to a Server War`, { warId: result.war?.id });
      return res.status(201).json({ war: result.war });
    }
    if (action === 'war.accept') {
      const warId = String(body.id || '');
      const wars = await remoteGetJSON(KEYS.wars, {});
      const war = wars[warId];
      if (!war) return fail(res, 404, 'Server War not found.');
      const guildId = String(body.guildId || war.opponentGuildId || '');
      await requireGuildManager(session, guildId, owner);
      const result = await warAction('accept', user, guildId, { id: warId });
      await pushNotification(war.createdBy, 'Server War accepted', `${war.opponentName} accepted your challenge.`, 'war', { warId });
      return res.status(200).json({ war: result.war });
    }
    if (action === 'war.propose') {
      const warId = String(body.id || '');
      const wars = await remoteGetJSON(KEYS.wars, {});
      const war = wars[warId];
      if (!war) return fail(res, 404, 'Server War not found.');
      const guildId = String(body.guildId || '');
      await requireGuildManager(session, guildId, owner);
      const result = await warAction('propose', user, guildId, { id: warId, forScore: body.forScore, againstScore: body.againstScore });
      if (result.war?.status === 'completed') {
        await pushNotification(war.createdBy, 'Server War result verified', 'Both server managers submitted matching scores.', 'war', { warId });
      } else if (result.war?.status === 'disputed') {
        await recordFraudSignal(user.id, 'war_score_mismatch', 'Server War score proposals did not match.', 2);
      }
      return res.status(200).json({ war: result.war });
    }
    if (action === 'referee.submit' || action === 'referee.dispute') {
      const tournamentId = String(body.tournamentId || '');
      const matchId = String(body.matchId || '');
      const tournaments = await remoteGetJSON(PLATFORM_KEYS.tournaments, {});
      const tournament = tournaments[tournamentId];
      if (!tournament) return fail(res, 404, 'Tournament not found.');
      const match = findMatch(tournament, matchId);
      if (!match || match.status !== 'pending') return fail(res, 409, 'This tournament match is not waiting for a result.');
      if (![String(match.playerA), String(match.playerB)].includes(user.id)) {
        await recordFraudSignal(user.id, 'invalid_referee_action', 'Tried to report a tournament match without being a participant.', 5);
        return fail(res, 403, 'Only the two players in this match can report or confirm its result.');
      }
      if (action === 'referee.dispute') {
        const result = await refereeAction('dispute', tournamentId, matchId, user.id);
        await pushNotification(tournament.createdBy, 'Tournament result disputed', `A match result in ${tournament.name} needs organizer review.`, 'referee', { tournamentId, matchId });
        return res.status(200).json({ referee: result.referee });
      }
      const chosen = selectedWinner(tournament, body.winnerId);
      if (!chosen || ![String(match.playerA), String(match.playerB)].includes(String(chosen.id))) return fail(res, 400, 'Choose one of the two players in this match as the winner.');
      const result = await refereeAction('submit', tournamentId, matchId, user.id, String(chosen.id));
      if (result.referee?.status === 'verified') {
        try { await recordTournamentResult(tournamentId, matchId, String(chosen.id)); }
        catch (error) { if (error.code !== 'MATCH_RESOLVED') throw error; }
        await pushNotification(tournament.createdBy, 'Referee confirmed a result', `Both players confirmed a match in ${tournament.name}.`, 'referee', { tournamentId, matchId });
        await publishActivity(user, 'tournament', `confirmed a tournament result in ${tournament.name}`, { tournamentId });
      }
      if (result.referee?.status === 'disputed') {
        await pushNotification(tournament.createdBy, 'Tournament result disputed', `Players disagreed about a result in ${tournament.name}.`, 'referee', { tournamentId, matchId });
        await recordFraudSignal(user.id, 'referee_dispute', 'Players disputed a tournament result.', 1);
      }
      return res.status(200).json({ referee: result.referee });
    }
    if (action === 'referee.resolve') {
      if (!owner) {
        const tournaments = await remoteGetJSON(PLATFORM_KEYS.tournaments, {});
        const tournament = tournaments[String(body.tournamentId || '')];
        if (!tournament) return fail(res, 404, 'Tournament not found.');
        if (tournament.scope === 'guild') {
          // The tournament creator is already a trusted organizer; other users
          // must hold Manage Server / Administrator in the tournament's server.
          if (String(tournament.createdBy) !== String(user.id)) await requireGuildManager(session, tournament.guildId, owner);
        } else return fail(res, 403, 'Only the Crossover owner can resolve a global tournament dispute.');
      }
      const tournaments = await remoteGetJSON(PLATFORM_KEYS.tournaments, {});
      const tournament = tournaments[String(body.tournamentId || '')];
      if (!tournament) return fail(res, 404, 'Tournament not found.');
      const match = findMatch(tournament, String(body.matchId || ''));
      const chosen = selectedWinner(tournament, body.winnerId);
      const refereeRows = await remoteGetJSON(KEYS.referee, {});
      const referee = refereeRows[`${tournament.id}:${String(body.matchId || '')}`];
      if (!referee || referee.status !== 'disputed') return fail(res, 409, 'There is no disputed result to resolve.');
      if (!match || match.status !== 'pending' || !chosen || ![String(match.playerA), String(match.playerB)].includes(String(chosen.id))) return fail(res, 400, 'Choose a valid winner for the disputed match.');
      let result;
      try { result = await recordTournamentResult(tournament.id, match.id, String(chosen.id)); }
      catch (error) { if (error.code !== 'MATCH_RESOLVED') throw error; }
      await refereeAction('resolve', tournament.id, match.id, user.id, String(chosen.id));
      await pushNotification(tournament.createdBy, 'Dispute resolved', `The organizer resolved a disputed result in ${tournament.name}.`, 'referee');
      return res.status(200).json({ tournamentId: tournament.id, winnerId: String(chosen.id), resolved: true });
    }
    if (action === 'event.checkin') {
      const events = await remoteGetJSON(PLATFORM_KEYS.events, {});
      const event = events[String(body.eventId || '')];
      if (!event) return fail(res, 404, 'Event not found.');
      if (event.scope === 'guild') {
        const guilds = await fetchUserGuilds(session.accessToken);
        if (!guilds.some((guild) => String(guild.id) === String(event.guildId))) return fail(res, 403, 'Only members of the event server can check in.');
      }
      const result = await checkInEvent(String(body.eventId), user, body.occurrenceAt);
      return res.status(200).json({ checkedInAt: result.checkedInAt });
    }
    if (action === 'community.evaluate') {
      const guildId = String(body.guildId || '');
      await requireGuildManager(session, guildId, owner);
      const result = await evaluateServerAchievements(guildId);
      return res.status(200).json({ added: result.added || [] });
    }
    if (action === 'core.backup.create') {
      if (!owner) return fail(res, 403, 'Only the Crossover owner can create a platform backup.');
      const backup = await createBackup(user);
      return res.status(201).json({ backup });
    }
    if (action === 'core.backup.verify') {
      if (!owner) return fail(res, 403, 'Only the Crossover owner can verify a platform backup.');
      const result = await verifyBackup(String(body.backupId || ''));
      return res.status(200).json(result);
    }
    if (action === 'core.backup.restore') {
      if (!owner) return fail(res, 403, 'Only the Crossover owner can restore a platform backup.');
      if (body.confirm !== true) return fail(res, 400, 'Explicit confirmation is required before restoring a backup.');
      const result = await restoreBackup(String(body.backupId || ''), user);
      return res.status(200).json(result);
    }
    return fail(res, 400, 'Unknown Crossover experience action.');
  } catch (error) {
    if (error.code && ['INVALID_REFEREE_ACTION', 'ALREADY_REPORTED'].includes(error.code)) {
      await recordFraudSignal(user.id, 'repeated_invalid_action', action, 2).catch(() => {});
    }
    const status = Number(error.status) || ({
      ALREADY_IN_PARTY: 409, OWNER_MUST_DISBAND: 409, NOT_IN_PARTY: 409,
      NO_INVITE: 404, FULL: 409, TARGET_BUSY: 409, NOT_OWNER: 403,
      NOT_FOUND: 404, NOT_ACTIVE: 409, NOT_ALLOWED: 403, SAME_SERVER: 400,
      INVALID_SCORE: 400, SAME_PLAYER: 409, ALREADY_REPORTED: 409,
      CHECKIN_WINDOW: 409, NOT_REGISTERED: 403, ALREADY_CHECKED_IN: 409,
      BACKUP_TOO_LARGE: 413, BACKUP_NOT_FOUND: 404, BACKUP_INTEGRITY: 409,
      BACKUP_INCOMPLETE: 409, INVALID_OCCURRENCE: 400, RISK_RESTRICTED: 429,
    })[error.code] || 502;
    console.error(`Crossover experience action ${action} failed:`, error.message);
    return fail(res, status, error.message || 'The requested action failed.');
  }
}
