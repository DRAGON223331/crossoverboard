'use strict';

function httpStatus(error) {
  const direct = Number(error?.status || error?.statusCode || 0);
  if (direct) return direct;
  const match = String(error?.message || '').match(/HTTP\s+(\d{3})/i);
  return match ? Number(match[1]) : 0;
}

function classifyExperienceFailure(stage, error, redisHealth = null) {
  const status = httpStatus(error);
  const raw = String(error?.message || 'Unknown error');

  if (stage === 'redis-health') {
    if (!redisHealth?.configured) return {
      status: 503,
      code: 'REDIS_NOT_CONFIGURED',
      message: 'Shared Redis is not configured on Vercel. Add UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, then redeploy.',
    };
    return {
      status: 503,
      code: 'REDIS_UNAVAILABLE',
      message: 'Vercel cannot reach the primary Upstash database. Check the URL and token; they must point to the same database used by the Crossover bot on Pella.',
    };
  }

  if (stage === 'discord-user') {
    if (status === 401 || status === 403) return {
      status: 401,
      code: 'DISCORD_LOGIN_EXPIRED',
      message: 'Your Discord login expired or no longer has the required access. Sign out of Crossover and sign in with Discord again.',
    };
    if (status === 429) return {
      status: 503,
      code: 'DISCORD_RATE_LIMITED',
      message: 'Discord is temporarily rate-limiting the dashboard. Wait briefly and reload the page.',
    };
    return {
      status: 502,
      code: 'DISCORD_USER_GUILDS_UNAVAILABLE',
      message: 'Crossover could not read your Discord server list. Reconnect Discord and try again.',
    };
  }

  if (stage === 'bot-heartbeat') {
    if (/redis|upstash/i.test(raw)) return {
      status: 503,
      code: 'REDIS_HEARTBEAT_READ_FAILED',
      message: 'Redis responds, but the bot heartbeat could not be read. Confirm that Pella and Vercel use the exact same primary Upstash database and credentials.',
    };
    if (/guild list.*missing|has not published/i.test(raw)) return {
      status: 503,
      code: 'BOT_GUILD_LIST_MISSING',
      message: 'The bot is online but has not published its Discord server list. Update the bot to the latest Crossover release and restart it on Pella.',
    };
    return {
      status: 503,
      code: 'BOT_HEARTBEAT_UNAVAILABLE',
      message: 'The Crossover bot has not published a fresh online heartbeat. Set the same primary Upstash URL and token on Pella and Vercel, restart the bot, and make sure it stays online.',
    };
  }

  if (stage === 'platform-data') {
    if (/redis|upstash|command.*not allowed|permission/i.test(raw)) return {
      status: 503,
      code: 'REDIS_DATA_ACCESS_FAILED',
      message: 'Redis is reachable, but Crossover cannot read or update its shared data. Check the Upstash credentials and confirm that the bot and Vercel use the same database.',
    };
    return {
      status: 502,
      code: 'PLATFORM_DATA_UNAVAILABLE',
      message: 'Redis and Discord pre-checks passed, but Crossover platform records could not be read. Check the Vercel Function Logs for the failing data key.',
    };
  }

  return {
    status: 502,
    code: 'EXPERIENCE_LOAD_FAILED',
    message: 'Crossover could not load this page. Check the Vercel Function Logs and reload after the bot and Redis are online.',
  };
}

module.exports = { httpStatus, classifyExperienceFailure };
