import { randomUUID } from 'node:crypto'
import type { Router } from 'express'
import { z } from 'zod'
import { monthlyQuestions, type Collection, type FAQ, type Plan } from '../shared.ts'
import { signedIn } from './auth.ts'
import { sendAsset } from './files.ts'
import { answerFor } from './questions.ts'
import { month, Problem, required, Store, token } from './store.ts'

const privateMessage = 'This collection is unavailable. Please ask your sales team for a new link.'

type Share = {
  owner: string; communityId: string; name: string; company: string; demo: number
  location: string; advisor: string; ids: string; faqs: string
}

function resolveShare(store: Store, key: string) {
  const row = required(store.get<Share>(
    `SELECT c.account_id AS owner,c.name,c.id AS communityId,c.location,c.faqs,
            a.company,a.email IS NULL AS demo,s.advisor,s.plan_ids AS ids
     FROM shortlists s JOIN communities c ON c.id=s.community_id JOIN accounts a ON a.id=c.account_id
     WHERE s.token=? AND c.hosted=1`, key), privateMessage)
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
  return { data, marks, communityId: row.communityId, faqs }
}

export function buyerRoutes(router: Router, store: Store) {
  router.post('/communities/:id/share', (req, res) => {
    const owner = signedIn(store, req).id
    const community = store.community(owner, req.params.id)
    if (!community.hosted) throw new Problem(403, 'Turn on hosting to share this collection.')
    const { ids, advisor } = z.object({
      ids: z.array(z.uuid()).min(1).max(12),
      advisor: z.string().trim().min(1).max(90).optional()
    }).parse(req.body)
    const unique = [...new Set(ids)]
    for (const id of unique) {
      required(store.get(
        `SELECT 1 FROM placements l JOIN plans p ON p.id=l.plan_id
         WHERE l.community_id=? AND l.plan_id=? AND p.status='approved'`, community.id, id))
    }
    const key = token()
    store.run('INSERT INTO shortlists VALUES(?,?,?,?,?)',
      key, community.id, advisor || community.advisor, JSON.stringify(unique), Date.now())
    res.status(201).json({ token: key })
  })

  router.get('/s/:key', (req, res) => {
    res.json(resolveShare(store, req.params.key).data)
  })

  router.get('/s/:key/plans/:id/:file', async (req, res) => {
    const { marks } = resolveShare(store, req.params.key)
    const asset = required(marks.get(req.params.id)).asset
    await sendAsset(store, req, res, asset, req.params.file, false)
  })

  router.post('/s/:key/ask', (req, res) => {
    const { id, question } = z.object({ id: z.uuid(), question: z.string().trim().min(1).max(500) }).parse(req.body)
    const share = resolveShare(store, req.params.key)
    const plan = required(share.marks.get(id)).plan
    const reply = answerFor(plan, share.faqs, question, share.data.plans)
    if (reply.source) {
      const charge = store.run(
        `INSERT INTO usage VALUES(?,?,1) ON CONFLICT(community_id,month) DO UPDATE
         SET answers=answers+1 WHERE answers<?`, share.communityId, month(), monthlyQuestions)
      if (!charge.changes) return res.json({
        text: 'Automatic answers are paused. Your sales team can help with this question.', source: null
      })
    }
    res.json(reply)
  })

  router.post('/s/:key/contact', (req, res) => {
    const input = z.object({
      name: z.string().trim().min(1).max(90),
      email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
      phone: z.string().trim().max(32).regex(/^$|^(?=(?:\D*\d){7})[0-9 +().-]+$/).default(''),
      message: z.string().trim().min(2).max(2000),
      consent: z.literal(true)
    }).parse(req.body)
    resolveShare(store, req.params.key)
    // Retried submissions should leave one inquiry. Follow-ups must retain earlier questions.
    store.run(
      `INSERT INTO leads(id,token,name,email,phone,message,created_at) VALUES(?,?,?,?,?,?,?)
       ON CONFLICT(token,email) DO UPDATE SET
         message=substr(leads.message || char(10) || excluded.message,-12000),
         phone=coalesce(nullif(excluded.phone,''),leads.phone),status='New',created_at=excluded.created_at
       WHERE leads.message<>excluded.message AND substr(leads.message,-length(excluded.message)-1)<>char(10)||excluded.message`,
      randomUUID(), req.params.key, input.name, input.email, input.phone, input.message, Date.now())
    res.status(201).json({ ok: true })
  })
}
