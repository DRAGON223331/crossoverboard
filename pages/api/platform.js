import { getSession } from '../../lib/session';
import { protectMutation } from '../../lib/security';
import { isOwner } from '../../lib/owner';
import { remoteGetJSON, publicPlayerId } from '../../lib/redis';
import {
  KEYS, getPlatformSnapshot, createTournament, joinTournament, startTournament,
  createClub, changeClubMembership, createSeason, recordTournamentResult,
  createEvent, respondToEvent, cancelEvent, claimSeasonReward, updateReport,
  tournamentRows, clubRows, eventRows,
} from '../../lib/platform';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Not logged in.' });

  if (req.method === 'GET') {
    try {
      const snapshot = await getPlatformSnapshot(session.user.id, { includeAdmin: isOwner(session) });
      return res.status(200).json(snapshot);
    } catch (err) {
      console.error('Platform snapshot failed:', err.message);
      return res.status(502).json({ error: 'Could not load Crossover platform data.' });
    }
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).end();
  }
  if (!(await protectMutation(req, res, session.user.id, 'platform', { limit: 30, windowSeconds: 60 }))) return;

  const body = req.body || {};
  const action = String(body.action || '');
  const user = { id: session.user.id, username: session.user.username };
  try {
    if (action === 'tournament.create') {
      const result = await createTournament(body, user);
      return res.status(201).json({ tournament: tournamentRows({ [result.tournament.id]: result.tournament }, session.user.id)[0] });
    }
    if (action === 'tournament.join') {
      const result = await joinTournament(String(body.id || ''), user);
      return res.status(200).json({ tournament: tournamentRows({ [result.tournament.id]: result.tournament }, session.user.id)[0] });
    }
    if (action === 'tournament.start') {
      const id = String(body.id || '');
      const tournaments = await remoteGetJSON(KEYS.tournaments, {});
      const current = tournaments[id];
      if (!current) return res.status(404).json({ error: 'Tournament not found.' });
      if (!isOwner(session) && current.createdBy !== session.user.id) return res.status(403).json({ error: 'Only the tournament host or Crossover owner can start it.' });
      const result = await startTournament(id);
      return res.status(200).json({ tournament: tournamentRows({ [result.tournament.id]: result.tournament }, session.user.id)[0] });
    }
    if (action === 'tournament.result') {
      const id = String(body.id || '');
      const tournaments = await remoteGetJSON(KEYS.tournaments, {});
      const current = tournaments[id];
      if (!current) return res.status(404).json({ error: 'Tournament not found.' });
      if (!isOwner(session) && current.createdBy !== session.user.id) return res.status(403).json({ error: 'Only the tournament host or Crossover owner can submit results.' });
      const selectedPublicId = String(body.winnerId || '');
      const selected = (current.participants || []).find((participant) => publicPlayerId(participant.id) === selectedPublicId);
      if (!selected) return res.status(400).json({ error: 'Winner must be a registered tournament participant.' });
      const result = await recordTournamentResult(id, String(body.matchId || ''), String(selected.id));
      return res.status(200).json({ tournament: tournamentRows({ [result.tournament.id]: result.tournament }, session.user.id)[0] });
    }
    if (action === 'club.create') {
      const result = await createClub(body, user);
      return res.status(201).json({ club: clubRows({ [result.club.id]: result.club }, session.user.id)[0] });
    }
    if (action === 'club.join' || action === 'club.leave') {
      const result = await changeClubMembership(String(body.id || ''), user, action === 'club.join' ? 'join' : 'leave');
      return res.status(200).json({ club: clubRows({ [result.club.id]: result.club }, session.user.id)[0] });
    }
    if (action === 'event.create') {
      const result = await createEvent(body, user);
      return res.status(201).json({ event: eventRows({ [result.event.id]: result.event }, Date.now(), session.user.id)[0] });
    }
    if (action === 'event.rsvp') {
      const result = await respondToEvent(String(body.id || ''), user, String(body.mode || 'join'));
      return res.status(200).json({ event: eventRows({ [result.event.id]: result.event }, Date.now(), session.user.id)[0] });
    }
    if (action === 'event.cancel') {
      const id = String(body.id || '');
      const events = await remoteGetJSON(KEYS.events, {});
      const current = events[id];
      if (!current) return res.status(404).json({ error: 'Event not found.' });
      if (!isOwner(session) && current.createdBy !== session.user.id) return res.status(403).json({ error: 'Only the event host or Crossover owner can cancel it.' });
      const result = await cancelEvent(id, session.user.id);
      return res.status(200).json({ event: eventRows({ [result.event.id]: result.event }, Date.now(), session.user.id)[0] });
    }
    if (action === 'season.create') {
      if (!isOwner(session)) return res.status(403).json({ error: 'Only the Crossover owner can publish a season.' });
      const result = await createSeason(body, user);
      const season = result.season || {};
      return res.status(201).json({ season: {
        id: String(season.id || ''), name: String(season.name || 'Season'), status: String(season.status || 'active'),
        startsAt: Number(season.startsAt || 0), endsAt: Number(season.endsAt || 0), createdAt: Number(season.createdAt || 0),
        missions: Array.isArray(season.missions) ? season.missions.map((mission) => ({
          id: String(mission.id || ''), name: String(mission.name || 'Mission'), type: String(mission.type || ''),
          game: mission.game ? String(mission.game) : null, target: Number(mission.target || 0), rewardXP: Number(mission.rewardXP || 0),
        })) : [],
        rewards: Array.isArray(season.rewards) ? season.rewards.map((reward) => ({
          level: Number(reward.level || 0), track: String(reward.track || 'free'), type: String(reward.type || 'points'),
          points: Number(reward.points || 0), itemId: reward.itemId ? String(reward.itemId) : null,
          duplicatePoints: Number(reward.duplicatePoints || 0), label: String(reward.label || 'Reward'),
        })) : [],
      } });
    }
    if (action === 'season.claim') {
      const result = await claimSeasonReward(session.user.id, body.level, body.track);
      return res.status(200).json({ reward: result });
    }
    if (action === 'report.update') {
      if (!isOwner(session)) return res.status(403).json({ error: 'Only the Crossover owner can review reports.' });
      const result = await updateReport(String(body.id || ''), String(body.status || ''), session.user.id, String(body.notes || ''));
      return res.status(200).json({ report: result.report });
    }
    return res.status(400).json({ error: 'Unknown platform action.' });
  } catch (err) {
    const status = ({ ALREADY_JOINED: 409, FULL: 409, CLOSED: 409, NOT_FOUND: 404, BAD_STATUS: 409, NOT_ENOUGH_PLAYERS: 409, MATCH_RESOLVED: 409, INVALID_WINNER: 400, MATCH_NOT_FOUND: 404, NO_BRACKET: 409, ALREADY_MEMBER: 409, OWNER_CANNOT_LEAVE: 409, NOT_MEMBER: 409, TAG_TAKEN: 409, EVENT_CLOSED: 409, EVENT_FULL: 409, ALREADY_REGISTERED: 409, NOT_REGISTERED: 409, CREATOR_EVENT_LIMIT: 429, EVENT_CAPACITY: 503, NO_SEASON: 409, SEASON_CHANGED: 409, REWARD_NOT_FOUND: 404, REWARD_NOT_EARNED: 409, ALREADY_CLAIMED: 409, PREMIUM_REQUIRED: 403 })[err.code] || (err.message?.includes('must contain') || err.message?.includes('Choose') || err.message?.includes('event time') ? 400 : 502);
    return res.status(status).json({ error: err.message || 'The operation failed.' });
  }
}
