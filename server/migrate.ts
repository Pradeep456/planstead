// Run against a consistent, offline backup. Reads SQLite without modifying it.
// Upload immutable objects first, then import all relational data in one commit.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { PoolClient } from 'pg'
import { postgresPool } from './database.ts'
import { sourcePath, supabaseConfig, type SupabaseFiles } from './storage.ts'

const tables = [
  'accounts', 'sessions', 'communities', 'sources', 'plans', 'floor_designs',
  'placements', 'shortlists', 'leads', 'usage', 'plan_reviews', 'widgets',
  'lead_plans', 'conversations', 'turns', 'tour_reviews'
]
const ordered = new Set(['communities', 'sources', 'plans', 'floor_designs', 'turns'])
type Row = Record<string, string | number | null>
type File = { path: string; type: string; bytes: Buffer }
type Records = { name: string; rows: Row[]; columns: string[] }
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

function snapshot(directory: string) {
  const sqlite = new DatabaseSync(join(directory, 'planstead.sqlite'), { readOnly: true })
  const files = new Map<string, File>()
  try {
    if (sqlite.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
        sqlite.prepare('PRAGMA foreign_key_check').get()) throw new Error('SQLite integrity check failed.')
    if (sqlite.prepare('PRAGMA user_version').get()?.user_version !== 1) {
      throw new Error('Open the data with the current local Planstead server before making a backup.')
    }
    const records = tables.map(name => {
      if (name === 'tour_reviews' && !sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)) {
        return { name, rows: [], columns: ['plan_id'] }
      }
      const query = sqlite.prepare('SELECT * FROM ' + name + ' ORDER BY rowid')
      const columns = query.columns().map(column => column.name)
      if (!columns.every(column => /^[a-z_]+$/.test(column))) throw new Error('Unexpected column in ' + name)
      const rows = query.all().map(row => {
        for (const column of ['document', 'first_floor', 'second_floor']) {
          const value = row[column]
          if (!(value instanceof Uint8Array)) continue
          const bytes = Buffer.from(value)
          const pdf = column === 'document'
          const path = sourcePath(String(row.account_id), bytes, pdf ? 'pdf' : 'jpg')
          files.set(path, { path, type: pdf ? 'application/pdf' : 'image/jpeg', bytes })
          row[column] = path
        }
        const model = name === 'plans' ? row.asset : name === 'tour_reviews' ? row.original_asset : null
        if (model && !/^heights-\d+$/.test(String(model))) {
          const asset = String(model)
          if (!/^[a-zA-Z0-9_-]+$/.test(asset)) throw new Error('Invalid model directory.')
          for (const file of ['plan.webp', 'doll.webp', 'tour.html.gz']) {
            const path = 'models/' + asset + '/' + file
            const type = file.endsWith('.gz') ? 'application/gzip' : 'image/webp'
            files.set(path, { path, type, bytes: readFileSync(join(directory, path)) })
          }
        }
        return row as Row
      })
      return { name, columns, rows }
    })
    return { records, files: [...files.values()] }
  } finally {
    sqlite.close()
  }
}

async function copyFiles(storage: SupabaseFiles, files: File[], upload: boolean) {
  for (let offset = 0; offset < files.length; offset += 4) {
    await Promise.all(files.slice(offset, offset + 4).map(async ({ path, bytes, type }) => {
      if (upload) await storage.put(path, bytes, type)
      if (hash(await storage.read(path)) !== hash(bytes)) throw new Error('Private file digest mismatch.')
    }))
  }
  console.log('Verified SHA-256 for %d distinct private objects (%d bytes).',
    files.length, files.reduce((sum, file) => sum + file.bytes.length, 0))
}

async function insert(client: PoolClient, table: Records) {
  const { name, columns, rows } = table
  for (let offset = 0; offset < rows.length; offset += 250) {
    const values: Row[string][] = []
    const batch = rows.slice(offset, offset + 250).map(row =>
      '(' + columns.map(column => '$' + values.push(row[column])).join(',') + ')')
    await client.query('INSERT INTO ' + name + '(' + columns.join(',') + ') VALUES ' + batch.join(','), values)
  }
}

async function verify(client: PoolClient, { name, columns, rows }: Records) {
  const order = ordered.has(name) ? ' ORDER BY rowid' : ''
  const result = await client.query('SELECT ' + columns.join(',') + ' FROM ' + name + order)
  const serialize = (items: Row[]) => {
    const values = items.map(row => JSON.stringify(columns.map(column => row[column])))
    return order ? values : values.sort()
  }
  const expected = serialize(rows)
  if (result.rowCount !== rows.length || serialize(result.rows).some((row, index) => row !== expected[index])) {
    throw new Error('Snapshot differs from destination table ' + name + '. No rows were overwritten.')
  }
  console.log('%s: %d rows verified', name, rows.length)
}

async function migrate() {
  const [action, directory] = process.argv.slice(2)
  const config = supabaseConfig()
  if (!config) throw new Error('Set the three Planstead Supabase environment variables.')
  const pool = postgresPool(config.database)
  try {
    if (action === 'init') {
      const sql = readFileSync(new URL('./supabase.sql', import.meta.url), 'utf8')
      await pool.query('BEGIN;\n' + sql + '\nCOMMIT;')
      await config.storage.setup()
      console.log('Planstead schema and private buckets ready.')
      return
    }
    if (!directory || !['import', 'verify'].includes(action)) throw new Error('Supply import or verify and a backup directory.')
    const { records, files } = snapshot(directory)
    const empty = 'SELECT NOT EXISTS (SELECT 1 FROM planstead.accounts) AS empty'
    const upload = action === 'import' && (await pool.query(empty)).rows[0].empty
    await copyFiles(config.storage, files, upload)
    const client = await pool.connect()
    try {
      await client.query('BEGIN; SET LOCAL search_path TO pg_catalog, planstead')
      if (upload) {
        await client.query('LOCK TABLE accounts IN EXCLUSIVE MODE')
        if ((await client.query(empty)).rows[0].empty) {
          for (const table of records) await insert(client, table)
        }
      }
      for (const table of records) await verify(client, table)
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  } finally {
    await pool.end()
  }
}

// Never print database connection strings, row contents or provider response bodies.
migrate().catch(error => {
  console.error('Migration failed.', error.code ?? (error.constructor === Error ? error.message : error.name))
  process.exitCode = 1
})
