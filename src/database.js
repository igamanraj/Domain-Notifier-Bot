export async function getSession(env, userId) {
  const result = await env.DB.prepare(
    `
      SELECT *
      FROM user_sessions
      WHERE user_id = ?
    `,
  )
    .bind(String(userId))
    .first();

  return result || null;
}

export async function saveSession(
  env,
  { userId, username, step, domain = null, status = null },
) {
  const now = new Date().toISOString();

  await env.DB.prepare(
    `
      INSERT INTO user_sessions
        (user_id, username, step, domain, status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id)
      DO UPDATE SET
        username = excluded.username,
        step = excluded.step,
        domain = excluded.domain,
        status = excluded.status,
        updated_at = excluded.updated_at
    `,
  )
    .bind(String(userId), username || null, step, domain, status, now)
    .run();
}

export async function addWatchedDomain(
  env,
  {
    userId,
    username,
    domain,
    status = "registered",
    registrar = null,
    registeredAt = null,
    expiresAt = null,
    rdapStatus = null,
    lastCheckedAt = null,
  },
) {
  const now = new Date().toISOString();
  const checkedAt = lastCheckedAt || now;
  const serializedRdapStatus = Array.isArray(rdapStatus)
    ? rdapStatus.join(", ") || null
    : rdapStatus || null;

  await env.DB.prepare(
    `
      INSERT INTO watched_domains
        (
          user_id,
          username,
          domain,
          status,
          notified,
          paused,
          registrar,
          registered_at,
          expires_at,
          rdap_status,
          last_checked_at,
          last_error,
          created_at,
          updated_at
        )
      VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, NULL, ?, ?)
      ON CONFLICT(user_id, domain)
      DO UPDATE SET
        username = excluded.username,
        status = excluded.status,
        notified = 0,
        paused = 0,
        registrar = excluded.registrar,
        registered_at = excluded.registered_at,
        expires_at = excluded.expires_at,
        rdap_status = excluded.rdap_status,
        last_checked_at = excluded.last_checked_at,
        last_error = NULL,
        updated_at = excluded.updated_at
    `,
  )
    .bind(
      String(userId),
      username || null,
      domain,
      status,
      registrar || null,
      registeredAt || null,
      expiresAt || null,
      serializedRdapStatus,
      checkedAt,
      now,
      now,
    )
    .run();
}

export async function getAllWatchedDomains(env) {
  const result = await env.DB.prepare(
    `
      SELECT *
      FROM watched_domains
      ORDER BY id ASC
    `,
  ).all();

  return result.results || [];
}

export async function getActiveWatchedDomains(env) {
  const result = await env.DB.prepare(
    `
      SELECT *
      FROM watched_domains
      WHERE paused = 0
      ORDER BY id ASC
    `,
  ).all();

  return result.results || [];
}

export async function getWatchedDomainsByUser(env, userId) {
  const result = await env.DB.prepare(
    `
      SELECT
        id,
        domain,
        status,
        notified,
        paused,
        registrar,
        registered_at,
        expires_at,
        rdap_status,
        last_checked_at,
        last_error,
        created_at,
        updated_at
      FROM watched_domains
      WHERE user_id = ?
      ORDER BY domain ASC
    `,
  )
    .bind(String(userId))
    .all();

  return result.results || [];
}

export async function getWatchedDomainById(env, userId, id) {
  const result = await env.DB.prepare(
    `
      SELECT *
      FROM watched_domains
      WHERE user_id = ?
        AND id = ?
    `,
  )
    .bind(String(userId), Number(id))
    .first();

  return result || null;
}

export async function getWatchedDomainByName(env, userId, domain) {
  const result = await env.DB.prepare(
    `
      SELECT *
      FROM watched_domains
      WHERE user_id = ?
        AND domain = ?
    `,
  )
    .bind(String(userId), domain)
    .first();

  return result || null;
}

export async function countWatchedDomainsByUser(env, userId) {
  const result = await env.DB.prepare(
    `
      SELECT COUNT(*) AS count
      FROM watched_domains
      WHERE user_id = ?
    `,
  )
    .bind(String(userId))
    .first();

  return Number(result?.count || 0);
}

export async function setWatchedDomainPaused(env, userId, id, paused) {
  const result = await env.DB.prepare(
    `
      UPDATE watched_domains
      SET
        paused = ?,
        updated_at = ?
      WHERE user_id = ?
        AND id = ?
    `,
  )
    .bind(paused ? 1 : 0, new Date().toISOString(), String(userId), Number(id))
    .run();

  return result.meta.changes > 0;
}

export async function deleteWatchedDomain(env, userId, domain) {
  const result = await env.DB.prepare(
    `
      DELETE FROM watched_domains
      WHERE user_id = ?
        AND domain = ?
    `,
  )
    .bind(String(userId), domain)
    .run();

  return result.meta.changes > 0;
}

export async function deleteWatchedDomainById(env, userId, id) {
  const result = await env.DB.prepare(
    `
      DELETE FROM watched_domains
      WHERE user_id = ?
        AND id = ?
    `,
  )
    .bind(String(userId), Number(id))
    .run();

  return result.meta.changes > 0;
}

function serializeRdapStatus(rdapStatus) {
  if (Array.isArray(rdapStatus)) {
    return rdapStatus.join(", ") || null;
  }

  return rdapStatus || null;
}

export function prepareUpdateDomainCheck(
  env,
  {
    userId,
    domain,
    status,
    notified,
    registrar = null,
    registeredAt = null,
    expiresAt = null,
    rdapStatus = null,
    lastCheckedAt = null,
    lastError = null,
  },
) {
  const now = new Date().toISOString();

  return env.DB.prepare(
    `
      UPDATE watched_domains
      SET
        status = ?,
        notified = ?,
        registrar = ?,
        registered_at = ?,
        expires_at = ?,
        rdap_status = ?,
        last_checked_at = ?,
        last_error = ?,
        updated_at = ?
      WHERE user_id = ?
        AND domain = ?
    `,
  ).bind(
    status,
    notified ? 1 : 0,
    registrar || null,
    registeredAt || null,
    expiresAt || null,
    serializeRdapStatus(rdapStatus),
    lastCheckedAt || now,
    lastError || null,
    now,
    String(userId),
    domain,
  );
}

export function prepareUpdateDomainError(
  env,
  { userId, domain, lastCheckedAt = null, lastError },
) {
  const now = new Date().toISOString();

  return env.DB.prepare(
    `
      UPDATE watched_domains
      SET
        last_checked_at = ?,
        last_error = ?,
        updated_at = ?
      WHERE user_id = ?
        AND domain = ?
    `,
  ).bind(
    lastCheckedAt || now,
    lastError || "Unknown error",
    now,
    String(userId),
    domain,
  );
}

export async function updateDomainStatus(
  env,
  userId,
  domain,
  status,
  notified,
  metadata = {},
) {
  await prepareUpdateDomainCheck(env, {
    userId,
    domain,
    status,
    notified,
    ...metadata,
  }).run();
}

export async function getBotStats(env) {
  const result = await env.DB.prepare(
    `
      SELECT
        COUNT(*) AS total_watched,
        SUM(CASE WHEN paused = 0 THEN 1 ELSE 0 END) AS active_watched,
        SUM(CASE WHEN paused = 1 THEN 1 ELSE 0 END) AS paused_watched,
        SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END) AS available_count,
        COUNT(DISTINCT domain) AS unique_domains,
        COUNT(DISTINCT user_id) AS unique_users
      FROM watched_domains
    `,
  ).first();

  return {
    totalWatched: Number(result?.total_watched || 0),
    activeWatched: Number(result?.active_watched || 0),
    pausedWatched: Number(result?.paused_watched || 0),
    availableCount: Number(result?.available_count || 0),
    uniqueDomains: Number(result?.unique_domains || 0),
    uniqueUsers: Number(result?.unique_users || 0),
  };
}
