import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import pg, { type PoolClient } from 'pg'

type Value = string | number | null | Uint8Array

export function postgresPool(connectionString: string) {
  const url = new URL(connectionString)
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') throw new Error('Expected a Postgres URL.')
  if (url.search || url.hash) throw new Error('Supply a plain Supabase connection URL. TLS is configured by Planstead.')
  const pool = new pg.Pool({
    connectionString, max: 5, idleTimeoutMillis: 15_000, connectionTimeoutMillis: 10_000,
    ssl: { ca: readFileSync(new URL('./supabase-ca.crt', import.meta.url)), rejectUnauthorized: true },
    types: {
      // Millisecond timestamps, review revisions and aggregate counts use bigint.
      getTypeParser(oid, format) {
        if (oid === pg.types.builtins.INT8 && format !== 'binary') return Number
        return pg.types.getTypeParser(oid, format)
      }
    }
  })
  pool.on('error', error => console.error('Idle Postgres connection closed', error.name))
  return pool
}

export class Database {
  private readonly connection = new AsyncLocalStorage<PoolClient | DatabaseSync>()
  private readonly pool?: pg.Pool
  readonly sqlite?: DatabaseSync
  private pending = Promise.resolve()

  constructor(database: pg.Pool | DatabaseSync) {
    if (database instanceof pg.Pool) this.pool = database
    else this.sqlite = database
  }

  async close() {
    await this.pool?.end()
    this.sqlite?.close()
  }

  // Queries in one unit of work must stay on the same connection, including
  // when two requests are interleaved while waiting for Supabase.
  async transaction<T>(work: () => Promise<T>): Promise<T> {
    if (this.connection.getStore()) return work()
    if (this.pool) {
      const client = await this.pool.connect()
      let discard = false
      try {
        await client.query('BEGIN')
        const result = await this.connection.run(client, work)
        await client.query('COMMIT')
        return result
      } catch (error) {
        try { await client.query('ROLLBACK') } catch { discard = true }
        throw error
      } finally {
        client.release(discard)
      }
    }

    // Local development uses a single SQLite connection. Queue writers and
    // readers so another request never sees an uncommitted transaction.
    const db = this.sqlite!
    const previous = this.pending
    let unlock!: () => void
    this.pending = new Promise<void>(resolve => { unlock = resolve })
    await previous
    try {
      db.exec('BEGIN IMMEDIATE')
      try {
        const result = await this.connection.run(db, work)
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    } finally {
      unlock()
    }
  }

  // PostgreSQL releases the lock at commit or rollback, including across instances.
  async lock(resource: string) {
    if (!this.connection.getStore()) throw new Error('Locks require a transaction.')
    if (this.pool) await this.get('SELECT pg_advisory_xact_lock(hashtextextended(?,0))', resource)
  }

  private async execute(sql: string, values: Value[], write: boolean): Promise<{ rows: unknown[]; changes: number }> {
    // Qualifying tables lets single statements use the transaction pooler
    // without relying on session state or extra BEGIN/COMMIT round trips.
    const db = this.connection.getStore() ?? this.pool
    if (!db) return this.transaction(() => this.execute(sql, values, write))
    if ('prepare' in db) {
      const statement = db.prepare(sql.replaceAll('planstead.', ''))
      if (write) return { rows: [], changes: Number(statement.run(...values).changes) }
      return { rows: statement.all(...values), changes: 0 }
    }
    // Only SQL templates use '?' placeholders. Values are always bound separately.
    let index = 0
    const query = sql.replaceAll('?', () => '$' + ++index)
    const result = await db.query(query, values)
    return { rows: result.rows, changes: result.rowCount ?? 0 }
  }

  async get<T>(sql: string, ...values: Value[]) {
    return (await this.execute(sql, values, false)).rows[0] as T | undefined
  }

  async all<T>(sql: string, ...values: Value[]) {
    return (await this.execute(sql, values, false)).rows as T[]
  }

  async run(sql: string, ...values: Value[]) {
    return { changes: (await this.execute(sql, values, true)).changes }
  }
}
