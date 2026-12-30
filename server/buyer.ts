import { parse } from 'cookie'
import type { Router } from 'express'
import { z } from 'zod'
import type { Collection, FAQ, Plan } from '../shared.ts'
import { cookieOptions, signedInBuilder } from './auth.ts'
import { sendAsset } from './files.ts'
import { chatRoutes, chatSession, verifySession } from './conversations.ts'
import { digest, Problem, required, Store, token } from './store.ts'

const privateMessage = 'This collection is unavailable. Please ask your sales team for a new link.'

type Share = {
  owner: string; communityId: string; name: string; company: string; demo: number | boolean
  location: string; advisor: string; ids: string; faqs: string; website: number | boolean
}

async function approvedPlans(store: Store, community: string, ids: string[]) {
  const rows = await store.all<{ id: string; asset: string; info: string }>(
    `SELECT p.id,p.asset,p.info FROM planstead.plans p JOIN planstead.placements l ON l.plan_id=p.id
     WHERE l.community_id=? AND p.status='approved' AND p.id IN (${ids.map(() => '?').join(',')})`,
    community, ...ids)
  return ids.map(id => required(rows.find(row => row.id === id), privateMessage))
}

async function resolveShare(store: Store, key: string) {
  const row = required(await store.get<Share>(
    `SELECT c.account_id AS owner,c.name,c.id AS "communityId",c.location,c.faqs,
            a.company,a.email IS NULL AS demo,s.advisor,
            s.plan_ids AS ids,w.active IS NOT NULL AS website
     FROM planstead.shortlists s JOIN planstead.communities c ON c.id=s.community_id JOIN planstead.accounts a ON a.id=c.account_id
     LEFT JOIN planstead.widgets w ON w.token=s.token
     WHERE s.token=? AND c.hosted=1 AND (w.active IS NULL OR w.active=1)`, key), privateMessage)
  const marks = new Map<string, { asset: string; plan: Plan }>()
  for (const { id, asset, info } of await approvedPlans(store, row.communityId, JSON.parse(row.ids))) {
    marks.set(id, { asset, plan: { ...JSON.parse(info), id } })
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

async function insertShare(store: Store, community: string, ids: string[], advisor: string) {
  await approvedPlans(store, community, ids)
  const key = token()
  await store.run('INSERT INTO planstead.shortlists VALUES(?,?,?,?,?)', key, community, advisor, JSON.stringify(ids), Date.now())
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
  router.post('/communities/:id/share', async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const community = await store.community(owner, req.params.id)
    if (!community.hosted) throw new Problem(403, 'Turn on hosting to share this collection.')
    const { ids, advisor } = z.object({
      ids: planIds,
      advisor: z.string().trim().min(1).max(90).optional()
    }).parse(req.body)
    const key = await insertShare(store, community.id, ids, advisor || community.advisor)
    res.status(201).json({ token: key })
  })

  router.put('/communities/:id/widget', async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const { ids, origin } = z.object({
      ids: planIds, origin: z.string().trim().max(2048).transform(websiteOrigin)
    }).parse(req.body)
    const key = await store.transaction(async () => {
      await store.lock('community:' + req.params.id)
      const community = await store.community(owner, req.params.id)
      if (!community.hosted) throw new Problem(403, 'Enable hosting to install website chat.')
      const current = await store.get<{key: string; ids: string; origin: string}>(
        `SELECT w.token AS key,s.plan_ids AS ids,w.origin FROM planstead.widgets w JOIN planstead.shortlists s ON s.token=w.token
         WHERE w.community_id=? AND w.active=1`, community.id)
      if (current?.origin === origin && current.ids === JSON.stringify(ids)) return current.key
      // Retire previous installations while keeping the sales team's records.
      await store.run('UPDATE planstead.widgets SET active=0 WHERE community_id=?', community.id)
      const key = await insertShare(store, community.id, ids, community.advisor)
      await store.run('INSERT INTO planstead.widgets(token,community_id,origin) VALUES(?,?,?)', key, community.id, origin)
      return key
    })
    res.json({ token: key, origin, ids, communityId: req.params.id })
  })

  router.delete('/communities/:id/widget', async (req, res) => {
    const community = await store.community((await signedInBuilder(store, req)).id, req.params.id)
    await store.transaction(async () => {
      await store.lock('community:' + community.id)
      await store.run('UPDATE planstead.widgets SET active=0 WHERE community_id=?', community.id)
    })
    res.json({ ok: true })
  })

  router.get('/s/:key', async (req, res) => {
    res.json((await resolveShare(store, req.params.key)).data)
  })

  router.get('/s/:key/plans/:id/:file', async (req, res) => {
    const { marks } = await resolveShare(store, req.params.key)
    const asset = required(marks.get(req.params.id)).asset
    await sendAsset(store, req, res, asset, req.params.file, false)
  })

  chatRoutes(router, store, key => resolveShare(store, key))

  router.post('/s/:key/contact', async (req, res) => {
    const input = z.object({
      name: z.string().trim().min(1).max(90),
      email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
      phone: z.string().trim().max(32).regex(/^$|^(?=(?:\D*\d){7})[0-9 +().-]+$/).default(''),
      message: z.string().trim().min(2).max(2000),
      consent: z.literal(true),
      planId: z.uuid().optional(),
      visitor: z.uuid().optional(),
      session: chatSession.optional()
    }).parse(req.body)
    const key = req.params.key
    // Serialize retries across server instances and preserve earlier follow-up questions.
    await store.transaction(async () => {
      await store.lock('lead:' + key + ':' + input.email)
      const share = await resolveShare(store, key)
      if (input.planId) required(share.marks.get(input.planId))
      const session = input.session
      const chat = session && required(await verifySession(store, key, session))
      // Older direct-contact forms have no tab credential. Give them a private
      // cookie scoped to this share so retries can still prove ownership.
      let visitor = session?.visitor ?? input.visitor ?? parse(req.headers.cookie || '').planstead_contact
      if (!visitor) {
        visitor = token()
        res.cookie('planstead_contact', visitor, { ...cookieOptions(req), path: req.baseUrl + '/s/' + key + '/contact' })
      }
      const lead = await store.get<{id: string; message: string; phone: string}>(
        'SELECT id,message,phone FROM planstead.leads WHERE token=? AND email=?', key, input.email)
      // A shared link and an email identify the inquiry. Only the original
      // visitor or a verified chat already linked to it may update it.
      const visitorLeadId = digest(JSON.stringify([key, input.email, visitor]))
      if (lead && lead.id !== visitorLeadId && lead.id !== chat?.leadId) {
        throw new Problem(409, 'Please use the original tab for this request or contact the sales team directly.')
      }
      const leadId = lead?.id ?? visitorLeadId
      if (!lead) {
        await store.run('INSERT INTO planstead.leads(id,token,name,email,phone,message,created_at) VALUES(?,?,?,?,?,?,?)',
          leadId, key, input.name, input.email, input.phone, input.message, Date.now())
      } else {
        const repeat = lead.message === input.message || lead.message.endsWith('\n' + input.message)
        const phone = input.phone || lead.phone
        if (!repeat || phone !== lead.phone) {
          const message = repeat ? lead.message : [...(lead.message + '\n' + input.message)].slice(-12000).join('')
          await store.run(`UPDATE planstead.leads SET message=?,phone=?,status='New',created_at=? WHERE id=?`,
            message, phone, Date.now(), leadId)
        }
      }
      if (input.planId) {
        await store.run('INSERT INTO planstead.lead_plans VALUES(?,?) ON CONFLICT DO NOTHING', leadId, input.planId)
      }
      if (session) {
        const linked = await store.run(
          'UPDATE planstead.conversations SET lead_id=? WHERE id=? AND (lead_id IS NULL OR lead_id=?)',
          leadId, session.conversationId, leadId)
        if (!linked.changes) throw new Problem(409, 'Start a new chat to submit different contact details.')
      }
    })
    res.status(201).json({ ok: true })
  })
}
