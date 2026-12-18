// Postgres helpers on top of node-postgres.
// Functions are short-lived: each request uses one client, with transactions where money/points change hands.
import pg from 'pg'
import { cfg } from './env.mjs'

const { Pool, types } = pg
types.setTypeParser(20, (v) => Number(v))      // int8 -> number (ids, counts)
types.setTypeParser(1700, (v) => Number(v))    // numeric -> number

const cleanUrl = (u) => {
  // libpq-only parameters that node-postgres does not understand
  try {
    const url = new URL(u)
    for (const k of ['sslmode', 'ssl', 'channel_binding', 'options', 'connect_timeout', 'target_session_attrs', 'application_name', 'pgbouncer']) {
      url.searchParams.delete(k)
    }
    return url.toString()
  } catch {
    return u // a socket URL such as postgresql://user@/db?host=/tmp/pg (used by local tests)
  }
}

const ssl = () => {
  if (!cfg.dbSsl) return false
  const mode = (/[?&]sslmode=([^&]+)/.exec(cfg.databaseUrl) || [])[1]
  return ['disable', 'allow', 'prefer'].includes(mode) ? false : { rejectUnauthorized: false }
}

let pool = null
function getPool() {
  if (!pool) {
    const u = cfg.databaseUrl
    if (!u) throw new Error('DATABASE_URL is not set. Add it in Netlify: Project configuration > Environment variables (scope: Functions).')
    pool = new Pool({
      connectionString: cleanUrl(u),
      ssl: ssl(),
      max: Number(globalThis.Netlify?.env ? 2 : 5),
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
      options: '-c TimeZone=UTC',
    })
    pool.on('error', (err) => console.error('pg pool error', err.message))
  }
  return pool
}

/** Runs fn(db) inside a transaction. Commits when it resolves, rolls back when it throws. */
export async function withDb(fn) {
  const client = await getPool().connect()
  const db = {
    /** Returns the rows of a query. */
    q: async (sql, params = []) => (await client.query(sql, params)).rows,
    /** Returns the first row or null. */
    one: async (sql, params = []) => (await client.query(sql, params)).rows[0] ?? null,
    /** Returns the value of the first column of the first row, or null. */
    val: async (sql, params = []) => {
      const row = (await client.query(sql, params)).rows[0]
      return row ? Object.values(row)[0] ?? null : null
    },
    /** Runs a statement and returns { rowCount, rows }. */
    run: (sql, params = []) => client.query(sql, params),
  }
  try {
    await client.query('BEGIN')
    const result = await fn(db)
    await client.query('COMMIT')
    return result
  } catch (err) {
    try { await client.query('ROLLBACK') } catch { /* connection may be gone */ }
    throw err
  } finally {
    client.release()
  }
}

export const num = (v) => (v === null || v === undefined ? null : Number(v))
export const iso = (v) => (v ? new Date(v).toISOString() : null)
export const utcnow = () => new Date()
export const DAY = 86400 * 1000
