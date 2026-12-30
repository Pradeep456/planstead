import { randomUUID } from 'node:crypto'
import type { Router } from 'express'
import { z } from 'zod'
import type { Collection, FAQ, Plan } from '../shared.ts'
import { signedInBuilder } from './auth.ts'
import { sendAsset } from './files.ts'
import { chatRoutes, chatSession, verifySession } from './conversations.ts'
import { Problem, required, Store, token } from './store.ts'

const privateMessage = 'This collection is unavailable. Please ask your sales team for a new link.'

type Share = {
  owner: string; communityId: string; name: string; company: string; demo: number
  location: string; advisor: string; ids: string; faqs: string; website: number
}

function resolveShare(store: Store, key: string) {
  const row = required(store.get<Share>(
    `SELECT c.account_id AS owner,c.name,c.id AS communityId,c.location,c.faqs,
            a.company,a.email IS NULL AS demo,s.advisor,
            s.plan_ids AS ids,w.active IS NOT NULL AS website
     FROM shortlists s JOIN communities c ON c.id=s.community_id JOIN accounts a ON a.id=c.account_id
     LEFT JOIN widgets w ON w.token=s.token
     WHERE s.token=? AND c.hosted=1 AND (w.active IS NULL OR w.active=1)`, key), privateMessage)
  const marks = new Map<string, { asset: string; plan: Plan }>()
  for (const id of JSON.parse(row.ids) as string[]) {
    const placement = required(store.get<{asset: string; info: string}>(
      `SELECT p.asset,p.info FROM plans p JOIN placements l ON l.plan_id=p.id
       WHERE l.community_id=? AND p.id=? AND p.status='approved'`, row.communityId, id), privateMessage)
    marks.set(id, { asset: placement.asset, plan: { ...JSON.parse(placement.info), id } })
  }
  const faqs = JSON.parse(row.faqs) as FAQ[]
  const data: Collection = {
    name: row.name, location: row.location, company: row.company, demo: Boolean(row.demo),
    advisor: row.advisor, plans: [...marks.values()].map(entry => entry.plan),
    suggestions: faqs.map(item => item.question)
  }
  return { data, marks, communityId: row.communityId, faqs, website: Boolean(row.website) }
}

const planIds = z.array(z.uuid()).min(1).max(12).transform(ids => [...new Set(ids)])

function insertShare(store: Store, community: string, ids: string[], advisor: string) {
  for (const id of ids) {
    required(store.get(
      `SELECT 1 FROM placements l JOIN plans p ON p.id=l.plan_id
       WHERE l.community_id=? AND l.plan_id=? AND p.status='approved'`, community, id))
  }
  const key = token()
  store.run('INSERT INTO shortlists VALUES(?,?,?,?,?)', key, community, advisor, JSON.stringify(ids), Date.now())
  return key
}

function websiteOrigin(value: string) {
  const url = URL.parse(value)
  const local = url && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  if (!url || !(url.protocol === 'https:' || (local && url.protocol === 'http:')) ||
      url.username || url.password || !/^[a-z0-9.\-:\[\]]+$/i.test(url.hostname)) {
    throw new Problem(400, 'Enter your website URL starting with https://.')
  }
  return url.origin
}

export function buyerRoutes(router: Router, store: Store) {
  router.post('/communities/:id/share', (req, res) => {
    const owner = signedInBuilder(store, req).id
    const community = store.community(owner, req.params.id)
    if (!community.hosted) throw new Problem(403, 'Turn on hosting to share this collection.')
    const { ids, advisor } = z.object({
      ids: planIds,
      advisor: z.string().trim().min(1).max(90).optional()
    }).parse(req.body)
    const key = insertShare(store, community.id, ids, advisor || community.advisor)
    res.status(201).json({ token: key })
  })

  router.put('/communities/:id/widget', (req, res) => {
    const community = store.community(signedInBuilder(store, req).id, req.params.id)
    if (!community.hosted) throw new Problem(403, 'Enable hosting to install website chat.')
    const { ids, origin } = z.object({
      ids: planIds, origin: z.string().trim().max(2048).transform(websiteOrigin)
    }).parse(req.body)
    const key = store.transaction(() => {
      const current = store.get<{key: string; ids: string; origin: string}>(
        `SELECT w.token AS key,s.plan_ids AS ids,w.origin FROM widgets w JOIN shortlists s ON s.token=w.token
         WHERE w.community_id=? AND w.active=1`, community.id)
      if (current?.origin === origin && current.ids === JSON.stringify(ids)) return current.key
      // Retire previous installations while keeping the sales team's records.
      store.run('UPDATE widgets SET active=0 WHERE community_id=?', community.id)
      const key = insertShare(store, community.id, ids, community.advisor)
      store.run('INSERT INTO widgets(token,community_id,origin) VALUES(?,?,?)', key, community.id, origin)
      return key
    })
    res.json({ token: key, origin, ids, communityId: community.id })
  })

  router.delete('/communities/:id/widget', (req, res) => {
    const community = store.community(signedInBuilder(store, req).id, req.params.id)
    store.run('UPDATE widgets SET active=0 WHERE community_id=?', community.id)
    res.json({ ok: true })
  })

  router.get('/s/:key', (req, res) => {
    res.json(resolveShare(store, req.params.key).data)
  })

  router.get('/s/:key/plans/:id/:file', async (req, res) => {
    const { marks } = resolveShare(store, req.params.key)
    const asset = required(marks.get(req.params.id)).asset
    await sendAsset(store, req, res, asset, req.params.file, false)
  })

  chatRoutes(router, store, key => resolveShare(store, key))

  router.post('/s/:key/contact', (req, res) => {
    const input = z.object({
      name: z.string().trim().min(1).max(90),
      email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
      phone: z.string().trim().max(32).regex(/^$|^(?=(?:\D*\d){7})[0-9 +().-]+$/).default(''),
      message: z.string().trim().min(2).max(2000),
      consent: z.literal(true),
      planId: z.uuid().optional(),
      session: chatSession.optional()
    }).parse(req.body)
    const key = req.params.key
    const share = resolveShare(store, key)
    if (input.planId) required(share.marks.get(input.planId))
    const session = input.session
    if (session) required(verifySession(store, key, session))
    // Retried submissions should leave one inquiry. Follow-ups must retain earlier questions.
    store.transaction(() => {
      store.run(
        `INSERT INTO leads(id,token,name,email,phone,message,created_at) VALUES(?,?,?,?,?,?,?)
         ON CONFLICT(token,email) DO UPDATE SET
           message=substr(leads.message || char(10) || excluded.message,-12000),
           phone=coalesce(nullif(excluded.phone,''),leads.phone),status='New',created_at=excluded.created_at
         WHERE leads.message<>excluded.message AND substr(leads.message,-length(excluded.message)-1)<>char(10)||excluded.message`,
        randomUUID(), key, input.name, input.email, input.phone, input.message, Date.now())
      const lead = required(store.get<{id: string}>('SELECT id FROM leads WHERE token=? AND email=?', key, input.email))
      if (input.planId) {
        store.run('INSERT INTO lead_plans VALUES(?,?) ON CONFLICT DO NOTHING', lead.id, input.planId)
      }
      if (session) {
        const linked = store.run(
          'UPDATE conversations SET lead_id=? WHERE id=? AND (lead_id IS NULL OR lead_id=?)',
          lead.id, session.conversationId, lead.id)
        if (!linked.changes) throw new Problem(409, 'Start a new chat to submit different contact details.')
      }
    })
    res.status(201).json({ ok: true })
  })
}
