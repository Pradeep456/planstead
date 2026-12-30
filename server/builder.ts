import { randomUUID } from 'node:crypto'
import { raw, type Router } from 'express'
import { z } from 'zod'
import { leadStatuses, maxPdfBytes } from '../shared.ts'
import { signedIn } from './auth.ts'
import { sendAsset } from './files.ts'
import { checkPdf, importProject } from './intake.ts'
import { digest, sampleBrochureDigest, Problem, Store } from './store.ts'

const name = z.string().trim().min(1).max(90)
const settings = z.object({
  name,
  location: name,
  advisor: name,
  hosted: z.boolean(),
  faqs: z.array(z.object({
    question: z.string().trim().min(3).max(200),
    answer: z.string().trim().min(2).max(1200)
  })).max(40)
})

function saveSource(store: Store, owner: string, community: string,
  source: { file: Buffer | null; links: string[]; title: string }) {
  const fingerprint = digest(source.file || source.title)
  return store.transaction(() => {
    const id = randomUUID()
    const created = store.run(
      `INSERT INTO sources(id,account_id,community_id,kind,title,digest,document,links,created_at)
       VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(community_id,digest) DO NOTHING`,
      id, owner, community, source.file ? 'pdf' : 'url', source.title,
      fingerprint, source.file, JSON.stringify(source.links), Date.now())
    if (!created.changes) throw new Problem(409, 'This source is already in this community.')
    // Only the exact reviewed brochure can use the existing geometry.
    const matched = fingerprint === sampleBrochureDigest
    if (matched) store.addSamples(owner, community, id)
    return { id, matched, links: source.links.length }
  })
}

export function builderRoutes(router: Router, store: Store) {
  router.post('/communities', (req, res) => {
    const owner = signedIn(store, req).id
    const input = settings.parse(req.body)
    const id = randomUUID()
    store.run(
      `INSERT INTO communities(id,account_id,name,location,advisor,hosted,faqs) VALUES(?,?,?,?,?,?,?)`,
      id, owner, input.name, input.location, input.advisor, Number(input.hosted), JSON.stringify(input.faqs))
    res.status(201).json({ id })
  })

  router.put('/communities/:id', (req, res) => {
    const owner = signedIn(store, req).id
    const current = store.community(owner, req.params.id)
    const input = settings.parse(req.body)
    store.run(
      'UPDATE communities SET name=?,location=?,advisor=?,hosted=?,faqs=? WHERE id=? AND account_id=?',
      input.name, input.location, input.advisor, Number(input.hosted), JSON.stringify(input.faqs), current.id, owner)
    res.json({ id: current.id })
  })

  router.post('/communities/:id/sources', (req, _res, next) => {
    store.community(signedIn(store, req).id, req.params.id)
    next()
  }, raw({ type: 'application/pdf', limit: maxPdfBytes, inflate: false }), async (req, res) => {
    const owner = signedIn(store, req).id
    const community = store.community(owner, req.params.id)
    if (req.is('application/pdf')) {
      checkPdf(req.body)
      const title = z.string().trim().max(255).min(1).parse(req.query.name || 'Floor plans.pdf')
      return res.status(201).json(saveSource(store, owner, community.id, { file: req.body, title, links: [] }))
    }
    const url = z.string().trim().min(1).max(2000).parse(req.body?.url)
    const page = await importProject(url)
    res.status(201).json(saveSource(store, owner, community.id, page))
  })

  router.get('/sources/:id', (req, res) => {
    const owner = signedIn(store, req).id
    const row = store.get<{document: Uint8Array}>(
      "SELECT document FROM sources WHERE id=? AND account_id=? AND kind='pdf'", req.params.id, owner)
    if (!row) throw new Problem(404, 'File unavailable.')
    res.attachment('floor-plans.pdf').type('application/pdf').send(Buffer.from(row.document))
  })

  router.post('/plans/:id/review', (req, res) => {
    const owner = signedIn(store, req).id
    const plan = store.plan(owner, req.params.id)
    const input = z.discriminatedUnion('decision', [
      z.object({ decision: z.literal('approved') }),
      z.object({ decision: z.literal('changes'), feedback: z.string().trim().min(1).max(1500) })
    ]).parse(req.body)
    const result = store.run("UPDATE plans SET status=?,feedback=? WHERE id=? AND account_id=? AND status='preview'",
      input.decision, input.decision === 'changes' ? input.feedback : '', plan.id, owner)
    if (!result.changes) throw new Problem(409, 'Review already submitted. Refresh to see the latest version.')
    res.json({ ok: true })
  })

  router.post('/communities/:id/plans', (req, res) => {
    const owner = signedIn(store, req).id
    const destination = store.community(owner, req.params.id)
    const id = z.uuid().parse(req.body?.id)
    const plan = store.plan(owner, id)
    if (plan.status !== 'approved') throw new Problem(409, 'Approve the plan before using it elsewhere.')
    store.run('INSERT INTO placements VALUES(?,?,?) ON CONFLICT DO NOTHING', owner, destination.id, plan.id)
    res.json({ ok: true })
  })

  router.get('/plans/:id/:file', async (req, res) => {
    const plan = store.plan(signedIn(store, req).id, req.params.id)
    await sendAsset(store, req, res, plan.asset, req.params.file, plan.status === 'approved')
  })

  router.patch('/leads/:id', (req, res) => {
    const owner = signedIn(store, req).id
    const status = z.enum(leadStatuses).parse(req.body?.status)
    const updated = store.run(
      `UPDATE leads SET status=? WHERE id=? AND token IN (
        SELECT s.token FROM shortlists s JOIN communities c ON c.id=s.community_id WHERE c.account_id=?
      )`, status, req.params.id, owner)
    if (!updated.changes) throw new Problem(404, 'Inquiry unavailable.')
    res.json({ ok: true })
  })
}
