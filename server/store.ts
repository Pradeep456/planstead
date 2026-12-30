import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync, readFileSync } from 'node:fs'
import { sampleName } from '../shared.ts'
import { profileFor } from './model/profiles.ts'
import { configuredGemini, type Gemini } from './gemini.ts'
import type { Account, BuilderPlan, Community, Conversation, Lead, PlanInfo, SalesCollection, Source, Widget, Workspace } from '../shared.ts'

export const root = dirname(dirname(fileURLToPath(import.meta.url)))
export const dataDir = resolve(process.env.PLANSTEAD_DATA || join(homedir(), '.local/share/planstead'))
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

export class Store {
  db: DatabaseSync
  dir: string
  gemini: Gemini | null

  constructor(directory = dataDir, gemini = configuredGemini()) {
    this.gemini = gemini
    this.dir = directory
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(join(directory, 'planstead.sqlite'))
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;')
    this.db.exec(readFileSync(join(root, 'server/schema.sql'), 'utf8'))
    if (this.get<{ user_version: number }>('PRAGMA user_version')?.user_version === 0) {
      this.transaction(() => this.renameSample())
    }
  }

  private renameSample() {
    // Preserve custom names, existing sign-ins and the tokens printed on QR codes.
    this.run("UPDATE accounts SET company=? WHERE email IS NULL AND company='Myscape'", demoCompany)
    this.run(`UPDATE communities SET name=? WHERE name='Myscape Palma'
              AND account_id IN (SELECT id FROM accounts WHERE email IS NULL)`, sampleName)
    this.run(`UPDATE communities SET advisor=? WHERE advisor='Palma sales team'
              AND account_id IN (SELECT id FROM accounts WHERE email IS NULL)`, demoAdvisor)
    this.run(`UPDATE shortlists SET advisor=? WHERE advisor='Palma sales team' AND community_id IN (
                SELECT c.id FROM communities c JOIN accounts a ON c.account_id=a.id WHERE a.email IS NULL
              )`, demoAdvisor)
    // An exact brochure match can also assign a bundled model to a builder account.
    for (const plan of samples) {
      this.run('UPDATE plans SET asset=? WHERE asset=?', plan.asset, 'palma-' + plan.page)
    }
    this.db.exec('PRAGMA user_version=1')
  }

  get<T>(sql: string, ...values: SQLInputValue[]) {
    return this.db.prepare(sql).get(...values) as T | undefined
  }

  all<T>(sql: string, ...values: SQLInputValue[]) {
    return this.db.prepare(sql).all(...values) as T[]
  }

  run(sql: string, ...values: SQLInputValue[]) {
    return this.db.prepare(sql).run(...values)
  }

  transaction<T>(work: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  community(owner: string, id: string): Community {
    const row = required(this.get<Omit<Community, 'faqs' | 'hosted'> & {faqs: string; hosted: number}>(
      `SELECT c.id,c.name,c.location,c.advisor,c.hosted,c.faqs,COALESCE(u.answers,0) AS answered
       FROM communities c LEFT JOIN usage u ON u.community_id=c.id AND u.month=?
       WHERE c.account_id=? AND c.id=?`, month(), owner, id))
    return { ...row, hosted: Boolean(row.hosted), faqs: JSON.parse(row.faqs) }
  }

  plan(owner: string, id: string): StoredPlan {
    return required(this.get<StoredPlan>(
      `SELECT id,info,asset,status,feedback,source_id AS sourceId FROM plans
       WHERE account_id=? AND id=?`, owner, id))
  }

  // Notes on a multi-plan brochure must be assigned to one layout. Drawing
  // notes follow the exact pair of sheets linked by the converter.
  drawingNotes(community: string, plan: string) {
    const review = this.get<{ notes: string; kind: string }>(
      `SELECT r.notes,s.kind FROM plans p JOIN sources s ON s.id=p.source_id
       LEFT JOIN floor_designs d ON d.plan_id=p.id AND d.source_id=s.id
       JOIN plan_reviews r ON r.target=coalesce(d.id,s.id) AND r.source_id=s.id
       WHERE p.id=? AND s.community_id=?`, plan, community)
    if (review) return JSON.parse(review.notes)[review.kind === 'pdf' ? plan : 'submission'] as string | undefined
  }

  insertPlan(owner: string, community: string, source: string | null, asset: string, info: PlanInfo) {
    const id = randomUUID()
    this.run('INSERT INTO plans(id,account_id,source_id,asset,info,status) VALUES(?,?,?,?,?,?)',
      id, owner, source, asset, JSON.stringify(info), source ? 'preview' : 'approved')
    this.run('INSERT INTO placements VALUES(?,?,?)', owner, community, id)
    return id
  }

  addSamples(owner: string, community: string, source: string | null) {
    for (const { asset, ...info } of samples) {
      this.insertPlan(owner, community, source, asset, info)
    }
  }

  createDemo() {
    const id = randomUUID()
    const community = randomUUID()
    this.run('INSERT INTO accounts(id,company,created_at) VALUES(?,?,?)', id, demoCompany, Date.now())
    this.run(`INSERT INTO communities(id,account_id,name,location,advisor,hosted)
              VALUES(?,?,?,?,?,1)`, community, id, sampleName, 'Hyderabad, India', demoAdvisor)
    this.addSamples(id, community, null)
    return { id, company: demoCompany, demo: true, email: null }
  }

  showroom(account: Account, communityId?: string): SalesCollection {
    const id = communityId || required(this.get<{ id: string }>(
      'SELECT id FROM communities WHERE account_id=? ORDER BY rowid LIMIT 1', account.id)).id
    const { name, location, advisor, hosted } = this.community(account.id, id)
    const plans = this.all<{ id: string; info: string }>(
      `SELECT p.id,p.info FROM plans p JOIN placements l ON l.plan_id=p.id
       WHERE l.community_id=? AND p.account_id=? AND p.status='approved' ORDER BY p.rowid`,
      id, account.id).map(plan => ({ id: plan.id, ...JSON.parse(plan.info) }))
    return { id, name, location, advisor, hosted, company: account.company, demo: account.demo, plans }
  }

  // Give each sample showroom a single, fixed buyer chat. Never publish a
  // visitor's own imports from a previously writable sample workspace.
  sampleChat(showroom: SalesCollection) {
    return this.transaction(() => {
      const seeded = this.all<{ id: string }>(
        `SELECT p.id FROM placements l JOIN plans p ON p.id=l.plan_id
         WHERE l.community_id=? AND p.source_id IS NULL AND p.status='approved' ORDER BY p.rowid`,
        showroom.id)
      if (seeded.length !== showroom.plans.length) return
      const ids = JSON.stringify(seeded.map(plan => plan.id))
      const existing = this.get<{ token: string }>(
        `SELECT token FROM shortlists WHERE community_id=? AND plan_ids=? AND advisor=?
         AND token NOT IN (SELECT token FROM widgets) LIMIT 1`, showroom.id, ids, showroom.advisor)
      if (existing) return existing.token
      const key = token()
      this.run('INSERT INTO shortlists VALUES(?,?,?,?,?)', key, showroom.id, showroom.advisor, ids, Date.now())
      return key
    })
  }

  workspace(account: Account): Workspace {
    const owner = account.id
    const communities = this.all<{id: string}>(
      'SELECT id FROM communities WHERE account_id=? ORDER BY rowid', owner)
      .map(row => this.community(owner, row.id))
    const placements = this.all<{plan: string; community: string}>(
      'SELECT plan_id AS plan, community_id AS community FROM placements WHERE account_id=?', owner)
    const plans: BuilderPlan[] = this.all<Omit<StoredPlan, 'asset'>>(
      `SELECT id,info,status,feedback,source_id AS sourceId FROM plans WHERE account_id=? ORDER BY rowid`,
      owner).map(({info, ...row}) => ({
        ...JSON.parse(info), ...row,
        communityIds: placements.filter(entry => entry.plan === row.id).map(entry => entry.community)
      }))
    const designs = this.all<{id: string; sourceId: string; listing: string; key: string | null; planId: string | null}>(
      `SELECT id,source_id AS sourceId,listing,drawing_key AS key,plan_id AS planId
       FROM floor_designs WHERE account_id=? ORDER BY rowid`, owner)
    const sources = this.all<Omit<Source,'links' | 'designs'> & { links: string }>(
      `SELECT id,community_id AS communityId,kind,title,links,created_at AS createdAt FROM sources
       WHERE account_id=? ORDER BY rowid DESC`, owner)
      .map(row => ({
        ...row, links: JSON.parse(row.links),
        designs: designs.filter(d => d.sourceId === row.id).map(d => ({
          ...JSON.parse(d.listing), id: d.id, planId: d.planId,
          hasDrawings: Boolean(d.key), convertible: Boolean(profileFor(d.key))
        }))
      }))
    const leads = this.all<Omit<Lead, 'plans'> & { ids: string }>(
      `SELECT l.id,l.name,l.email,l.phone,l.message,l.status,l.created_at AS createdAt,
              s.advisor,s.community_id AS communityId,
              coalesce((SELECT json_group_array(plan_id) FROM lead_plans
                        WHERE lead_id=l.id HAVING count(*)>0),s.plan_ids) AS ids
       FROM leads l JOIN shortlists s ON s.token=l.token JOIN communities c ON c.id=s.community_id
       WHERE c.account_id=? ORDER BY l.created_at DESC`, owner).map(({ ids, ...lead }) => ({
        ...lead, plans: (JSON.parse(ids) as string[]).map(id => plans.find(p => p.id === id)?.name || 'Plan')
      }))
    const reviews = this.all<{id: string; active: number}>(
      `SELECT r.target AS id, r.notes<>'{}' AS active FROM plan_reviews r
       JOIN sources s ON s.id=r.source_id WHERE s.account_id=?`, owner)
      .map(row => ({ id: row.id, approved: Boolean(row.active) }))
    for (const plan of plans) {
      const source = sources.find(s => s.id === plan.sourceId)
      if (source) plan.drawingNotes = this.drawingNotes(source.communityId, plan.id)
    }
    const conversations = this.all<Conversation>(
      `SELECT v.id,s.community_id AS communityId,s.advisor,v.channel,v.lead_id AS leadId,
              t.question AS lastQuestion,t.plan_name AS plan,t.created_at AS lastAt,
              count(*) AS count,sum(t.source IS NULL) AS unanswered
       FROM conversations v JOIN shortlists s ON s.token=v.token
       JOIN communities c ON c.id=s.community_id JOIN turns t ON t.conversation_id=v.id
       WHERE c.account_id=? GROUP BY v.id ORDER BY max(t.rowid) DESC`, owner)
    const widgets = this.all<Omit<Widget,'ids'> & { ids: string }>(
      `SELECT w.token,w.community_id AS communityId,w.origin,s.plan_ids AS ids
       FROM widgets w JOIN shortlists s ON s.token=w.token JOIN communities c ON c.id=w.community_id
       WHERE c.account_id=? AND w.active=1`, owner).map(row => ({ ...row, ids: JSON.parse(row.ids) }))
    return { account, communities, plans, sources, leads, reviews, model: this.gemini?.model ?? null, conversations, widgets }
  }
}
