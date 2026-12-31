import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync, readFileSync } from 'node:fs'
import { Database, postgresPool } from './database.ts'
import { supabaseConfig, type StoredFile, type SupabaseFiles } from './storage.ts'
import { sampleName } from '../shared.ts'
import { profileFor } from './model/profiles.ts'
import { readyLayouts } from './pdfReview.ts'
import { configuredGemini, type Gemini } from './gemini.ts'
import type { Account, BuilderPlan, Community, Conversation, Lead, PlanInfo, SalesCollection, Source, Widget, Workspace } from '../shared.ts'

export const root = dirname(dirname(fileURLToPath(import.meta.url)))
export const dataDir = resolve(process.env.PLANSTEAD_DATA || join(homedir(), '.local/share/planstead'))
// Vercel ends requests after two minutes. An interrupted build can then be retried.
export const generationTimeout = 150_000
export const samples: (PlanInfo & { asset: string })[] =
  JSON.parse(readFileSync(join(root, 'showroom/heights.json'), 'utf8'))
export const sampleBrochureDigest = 'acb6451d98d5cdf4be07fceb97522fdf097bac07b8052f20a6af14fccbc7d031'
const demoCompany = 'Planstead demo'
const demoAdvisor = 'Demo sales team'
export const token = () => randomBytes(24).toString('base64url')
export const digest = (value: Buffer | string) => createHash('sha256').update(value).digest('hex')
export const month = () => new Date().toISOString().slice(0, 7)

export class Problem extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function required<T>(row: T | undefined, message = 'This item is unavailable.'): T {
  if (!row) throw new Problem(404, message)
  return row
}

type StoredPlan = Pick<BuilderPlan, 'id' | 'status' | 'feedback' | 'sourceId'> & {
  info: string
  asset: string
}

function applyLocalSchema(db: DatabaseSync) {
  const schema = readFileSync(join(root, 'server/schema.sql'), 'utf8')
  const uniqueEmail = db.prepare(`SELECT 1 FROM pragma_index_list('leads') AS idx
    WHERE idx.origin='u' AND (SELECT group_concat(name) FROM pragma_index_info(idx.name))='token,email'`).get()
  if (!uniqueEmail) return db.exec(schema)

  // SQLite can only remove UNIQUE(token,email) by rebuilding the table.
  // Keep existing lead IDs and prevent cascading deletes of plans and chat links.
  db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE')
  try {
    db.exec('CREATE TEMP TABLE saved_leads AS SELECT * FROM leads; DROP TABLE leads')
    db.exec(schema)
    db.exec('INSERT INTO leads SELECT * FROM saved_leads; DROP TABLE saved_leads')
    if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Invalid inquiry references.')
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  } finally {
    db.exec('PRAGMA foreign_keys=ON')
  }
}

function localDatabase(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(directory, 'planstead.sqlite'))
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;')
  applyLocalSchema(db)
  if (db.prepare('PRAGMA user_version').get()?.user_version !== 0) return db
  const run = (sql: string, ...args: string[]) => db.prepare(sql).run(...args)
  db.exec('BEGIN IMMEDIATE')
  try {
    // Preserve custom names, existing sign-ins and the tokens printed on QR codes.
    run("UPDATE accounts SET company=? WHERE email IS NULL AND company='Myscape'", demoCompany)
    run(`UPDATE communities SET name=? WHERE name='Myscape Palma'
              AND account_id IN (SELECT id FROM accounts WHERE email IS NULL)`, sampleName)
    run(`UPDATE communities SET advisor=? WHERE advisor='Palma sales team'
              AND account_id IN (SELECT id FROM accounts WHERE email IS NULL)`, demoAdvisor)
    run(`UPDATE shortlists SET advisor=? WHERE advisor='Palma sales team' AND community_id IN (
                SELECT c.id FROM communities c JOIN accounts a ON c.account_id=a.id WHERE a.email IS NULL
              )`, demoAdvisor)
    // An exact brochure match can also assign a bundled model to a builder account.
    for (const plan of samples) {
      run('UPDATE plans SET asset=? WHERE asset=?', plan.asset, 'palma-' + plan.page)
    }
    db.exec('PRAGMA user_version=1; COMMIT')
    return db
  } catch (error) {
    db.exec('ROLLBACK')
    db.close()
    throw error
  }
}

type CommunityRow = Omit<Community, 'faqs' | 'hosted'> & { faqs: string; hosted: number }

export class Store extends Database {
  readonly dir: string
  readonly storage?: SupabaseFiles
  gemini: Gemini | null

  constructor(directory?: string, gemini = configuredGemini()) {
    const config = directory === undefined ? supabaseConfig() : undefined
    super(config ? postgresPool(config.database) : localDatabase(directory ?? dataDir))
    this.gemini = gemini
    this.dir = directory ?? dataDir
    this.storage = config?.storage
  }

  async readFile(file: StoredFile) {
    if (typeof file !== 'string') return Buffer.from(file)
    if (!this.storage) throw new Error('Private storage is unavailable.')
    return this.storage.read(file)
  }

  private async communities(owner: string, id?: string): Promise<Community[]> {
    const rows = await this.all<CommunityRow>(
      `SELECT c.id,c.name,c.location,c.advisor,c.hosted,c.faqs,COALESCE(u.answers,0) AS answered
       FROM planstead.communities c LEFT JOIN planstead.usage u ON u.community_id=c.id AND u.month=?
       WHERE c.account_id=? AND c.id=coalesce(?,c.id) ORDER BY c.rowid`, month(), owner, id ?? null)
    return rows.map(row => ({ ...row, hosted: Boolean(row.hosted), faqs: JSON.parse(row.faqs) }))
  }

  async community(owner: string, id: string) {
    return required((await this.communities(owner, id))[0])
  }

  async plan(owner: string, id: string): Promise<StoredPlan> {
    return required(await this.get<StoredPlan>(
      `SELECT id,info,asset,status,feedback,source_id AS "sourceId" FROM planstead.plans
       WHERE account_id=? AND id=?`, owner, id))
  }

  // Call under the tour lock before a builder or studio replaces any files.
  async startReview(owner: string, id: string) {
    await this.run(`INSERT INTO planstead.tour_reviews(plan_id,account_id,original_asset,original_info)
      SELECT id,account_id,asset,info FROM planstead.plans WHERE id=? AND account_id=?
      ON CONFLICT(plan_id) DO NOTHING`, id, owner)
  }

  // Notes on a multi-plan brochure must be assigned to one layout. Drawing
  // notes follow the exact pair of sheets linked by the converter.
  async drawingNotes(community: string, plan: string) {
    const review = await this.get<{ notes: string; kind: string }>(
      `SELECT r.notes,s.kind FROM planstead.plans p JOIN planstead.sources s ON s.id=p.source_id
       LEFT JOIN planstead.floor_designs d ON d.plan_id=p.id AND d.source_id=s.id
       JOIN planstead.plan_reviews r ON r.target=coalesce(d.id,s.id) AND r.source_id=s.id
       WHERE p.id=? AND s.community_id=?`, plan, community)
    if (review) return JSON.parse(review.notes)[review.kind === 'pdf' ? plan : 'submission'] as string | undefined
  }

  async insertPlan(owner: string, community: string, source: string | null, asset: string, info: PlanInfo) {
    const id = randomUUID()
    await this.run('INSERT INTO planstead.plans(id,account_id,source_id,asset,info,status) VALUES(?,?,?,?,?,?)',
      id, owner, source, asset, JSON.stringify(info), source ? 'preview' : 'approved')
    await this.run('INSERT INTO planstead.placements VALUES(?,?,?)', owner, community, id)
    return id
  }

  async addSamples(owner: string, community: string, source: string | null) {
    for (const { asset, ...info } of samples) {
      await this.insertPlan(owner, community, source, asset, info)
    }
  }

  async createDemo() {
    const id = randomUUID()
    const community = randomUUID()
    await this.run('INSERT INTO planstead.accounts(id,company,created_at) VALUES(?,?,?)', id, demoCompany, Date.now())
    await this.run(`INSERT INTO planstead.communities(id,account_id,name,location,advisor,hosted)
              VALUES(?,?,?,?,?,1)`, community, id, sampleName, 'Hyderabad, India', demoAdvisor)
    await this.addSamples(id, community, null)
    return { id, company: demoCompany, demo: true, email: null }
  }

  async showroom(account: Account, communityId?: string): Promise<SalesCollection> {
    const id = communityId || required(await this.get<{ id: string }>(
      'SELECT id FROM planstead.communities WHERE account_id=? ORDER BY rowid LIMIT 1', account.id)).id
    const { name, location, advisor, hosted } = await this.community(account.id, id)
    const plans = (await this.all<{ id: string; info: string }>(
      `SELECT p.id,p.info FROM planstead.plans p JOIN planstead.placements l ON l.plan_id=p.id
       WHERE l.community_id=? AND p.account_id=? AND p.status='approved' ORDER BY p.rowid`,
      id, account.id)).map(plan => ({ id: plan.id, ...JSON.parse(plan.info) }))
    return { id, name, location, advisor, hosted, company: account.company, demo: account.demo, plans }
  }

  // Give each sample showroom a single, fixed buyer chat. Never publish a
  // visitor's own imports from a previously writable sample workspace.
  sampleChat(showroom: SalesCollection) {
    return this.transaction(async () => {
      await this.lock('sample:' + showroom.id)
      const seeded = await this.all<{ id: string }>(
        `SELECT p.id FROM planstead.placements l JOIN planstead.plans p ON p.id=l.plan_id
         WHERE l.community_id=? AND p.source_id IS NULL AND p.status='approved' ORDER BY p.rowid`,
        showroom.id)
      if (seeded.length !== showroom.plans.length) return
      const ids = JSON.stringify(seeded.map(plan => plan.id))
      const existing = await this.get<{ token: string }>(
        `SELECT token FROM planstead.shortlists WHERE community_id=? AND plan_ids=? AND advisor=?
         AND token NOT IN (SELECT token FROM planstead.widgets) LIMIT 1`, showroom.id, ids, showroom.advisor)
      if (existing) return existing.token
      const key = token()
      await this.run('INSERT INTO planstead.shortlists VALUES(?,?,?,?,?)', key, showroom.id, showroom.advisor, ids, Date.now())
      return key
    })
  }

  workspace(account: Account) {
    return this.transaction(() => this.loadWorkspace(account))
  }

  private async loadWorkspace(account: Account): Promise<Workspace> {
    const owner = account.id
    const communities = await this.communities(owner)
    const placements = await this.all<{plan: string; community: string}>(
      'SELECT plan_id AS plan, community_id AS community FROM planstead.placements WHERE account_id=?', owner)
    type PlanRow = Omit<StoredPlan, 'asset'> & Pick<BuilderPlan, 'tourReview'> & { kind: string | null; notes: string | null }
    const planRows = await this.all<PlanRow>(
      `SELECT p.id,p.info,p.status,p.feedback,p.source_id AS "sourceId",s.kind,r.notes,
         CASE WHEN t.original_asset<>p.asset THEN 'ready'
              WHEN t.processing_since>? THEN 'generating'
              WHEN t.turns<>'[]' THEN 'draft' END AS "tourReview"
       FROM planstead.plans p LEFT JOIN planstead.sources s ON p.source_id=s.id
       LEFT JOIN planstead.tour_reviews t ON t.plan_id=p.id AND t.account_id=p.account_id
       LEFT JOIN planstead.floor_designs d ON d.plan_id=p.id AND d.source_id=s.id
       LEFT JOIN planstead.plan_reviews r ON r.target=coalesce(d.id,s.id) AND r.source_id=s.id
       WHERE p.account_id=? ORDER BY p.rowid`, Date.now() - generationTimeout, owner)
    const plans: BuilderPlan[] = planRows.map(({info, kind, notes, ...row}) => ({
      ...JSON.parse(info), ...row,
      drawingNotes: notes ? JSON.parse(notes)[kind === 'pdf' ? row.id : 'submission'] : undefined,
      communityIds: placements.filter(entry => entry.plan === row.id).map(entry => entry.community)
    }))
    const designs = await this.all<{id: string; sourceId: string; listing: string; key: string | null; planId: string | null}>(
      `SELECT id,source_id AS "sourceId",listing,drawing_key AS key,plan_id AS "planId"
       FROM planstead.floor_designs WHERE account_id=? ORDER BY rowid`, owner)
    const sourceRows = await this.all<Omit<Source, 'links' | 'designs'> & { links: string }>(
      `SELECT id,community_id AS "communityId",kind,title,links,created_at AS "createdAt" FROM planstead.sources
       WHERE account_id=? ORDER BY rowid DESC`, owner)
    const sources = sourceRows.map(row => ({
      ...row, links: JSON.parse(row.links),
      designs: designs.filter(d => d.sourceId === row.id).map(d => ({
        ...JSON.parse(d.listing), id: d.id, planId: d.planId,
        hasDrawings: Boolean(d.key), convertible: Boolean(profileFor(d.key))
      }))
    }))
    const leadPlans = await this.all<{lead: string; plan: string}>(
      `SELECT lp.lead_id AS lead,lp.plan_id AS plan FROM planstead.lead_plans lp
       JOIN planstead.plans p ON p.id=lp.plan_id WHERE p.account_id=?`, owner)
    const leadRows = await this.all<Omit<Lead, 'plans'> & { ids: string }>(
      `SELECT l.id,l.name,l.email,l.phone,l.message,l.status,l.created_at AS "createdAt",
              s.advisor,s.community_id AS "communityId",s.plan_ids AS ids
       FROM planstead.leads l JOIN planstead.shortlists s ON s.token=l.token JOIN planstead.communities c ON c.id=s.community_id
       WHERE c.account_id=? ORDER BY l.created_at DESC`, owner)
    const leads = leadRows.map(({ ids, ...lead }) => {
      const selected = leadPlans.filter(entry => entry.lead === lead.id).map(entry => entry.plan)
      const requested: string[] = selected.length ? selected : JSON.parse(ids)
      return { ...lead, plans: requested.map(id => plans.find(p => p.id === id)?.name || 'Plan') }
    })
    const reviewRows = await this.all<{id: string; analysis: string | null; notes: string; revision: number}>(
      `SELECT r.target AS id, r.notes, r.revision,
         CASE WHEN s.kind='pdf' AND s.digest<>? THEN r.analysis END AS analysis
       FROM planstead.plan_reviews r
       JOIN planstead.sources s ON s.id=r.source_id WHERE s.account_id=?`, sampleBrochureDigest, owner)
    const reviews = reviewRows.map(row => ({
      id: row.id, approved: row.notes !== '{}',
      ready: row.analysis ? readyLayouts(JSON.parse(row.analysis), JSON.parse(row.notes), row.revision) : undefined
    }))
    const conversations = await this.all<Conversation>(
      `WITH history AS (
         SELECT v.id,s.community_id AS "communityId",s.advisor,v.channel,v.lead_id AS "leadId",
                t.question AS "lastQuestion",t.plan_name AS plan,t.created_at AS "lastAt",t.rowid AS position,
                count(*) OVER (PARTITION BY v.id) AS count,
                count(*) FILTER (WHERE t.source IS NULL) OVER (PARTITION BY v.id) AS unanswered,
                max(t.rowid) OVER (PARTITION BY v.id) AS latest
         FROM planstead.conversations v JOIN planstead.shortlists s ON s.token=v.token
         JOIN planstead.communities c ON c.id=s.community_id JOIN planstead.turns t ON t.conversation_id=v.id
         WHERE c.account_id=?
       )
       SELECT id,"communityId",advisor,channel,"leadId","lastQuestion",plan,"lastAt",count,unanswered
       FROM history WHERE position=latest ORDER BY latest DESC`, owner)
    const widgetRows = await this.all<Omit<Widget,'ids'> & { ids: string }>(
      `SELECT w.token,w.community_id AS "communityId",w.origin,s.plan_ids AS ids
       FROM planstead.widgets w JOIN planstead.shortlists s ON s.token=w.token JOIN planstead.communities c ON c.id=w.community_id
       WHERE c.account_id=? AND w.active=1`, owner)
    const widgets = widgetRows.map(row => ({ ...row, ids: JSON.parse(row.ids) }))
    return { account, communities, plans, sources, leads, reviews, model: this.gemini?.model ?? null, conversations, widgets }
  }
}
