import { randomUUID } from 'node:crypto'
import { raw, type Router } from 'express'
import { z } from 'zod'
import { leadStatuses, maxPdfBytes } from '../shared.ts'
import { signedIn, signedInBuilder } from './auth.ts'
import { sendAsset } from './files.ts'
import { checkPdf, importProject, type ImportedDesign } from './intake.ts'
import { convert } from './model/convert.ts'
import { profileFor } from './model/profiles.ts'
import { digest, required, sampleBrochureDigest, Problem, Store } from './store.ts'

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

export function saveSource(store: Store, owner: string, community: string,
  source: { file: Buffer | null; links: string[]; title: string; designs?: ImportedDesign[] }) {
  const fingerprint = digest(source.file || source.title)
  const designs = source.designs || []
  return store.transaction(() => {
    let id: string = randomUUID()
    const created = store.run(
      `INSERT INTO sources(id,account_id,community_id,kind,title,digest,document,links,created_at)
       VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(community_id,digest) DO NOTHING`,
      id, owner, community, source.file ? 'pdf' : 'url', source.title,
      fingerprint, source.file, JSON.stringify(source.links), Date.now())
    if (!created.changes) {
      if (!designs.length) throw new Problem(409, 'This source is already in this community.')
      id = required(store.get<{id: string}>(
        'SELECT id FROM sources WHERE account_id=? AND community_id=? AND digest=?',
        owner, community, fingerprint)).id
    }
    // A retry can restore missing drawings without invalidating any previews or QR links.
    let convertible = 0
    for (const { listing, sheets } of designs) {
      const key = sheets.length === 2 ? digest(Buffer.concat(sheets)) : null
      if (profileFor(key)) convertible++
      if (key) {
        store.run(`DELETE FROM plan_reviews WHERE target IN (
          SELECT id FROM floor_designs WHERE source_id=? AND url=? AND plan_id IS NULL AND drawing_key<>?
        )`, id, listing.url, key)
      }
      store.run(
        `INSERT INTO floor_designs(id,account_id,source_id,url,listing,first_floor,second_floor,drawing_key)
         VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(source_id,url) DO UPDATE SET
           listing=excluded.listing,first_floor=excluded.first_floor,second_floor=excluded.second_floor,
           drawing_key=excluded.drawing_key
         WHERE floor_designs.plan_id IS NULL AND excluded.drawing_key IS NOT NULL`,
        randomUUID(), owner, id, listing.url, JSON.stringify(listing), sheets[0] ?? null, sheets[1] ?? null, key)
    }
    // Only the exact reviewed brochure can use the existing geometry.
    const matched = fingerprint === sampleBrochureDigest
    if (matched) store.addSamples(owner, community, id)
    return { id, matched, links: source.links.length, designs: designs.length, convertible }
  })
}

export function builderRoutes(router: Router, store: Store) {
  router.post('/communities', (req, res) => {
    const owner = signedInBuilder(store, req).id
    const input = settings.parse(req.body)
    const id = randomUUID()
    store.run(
      `INSERT INTO communities(id,account_id,name,location,advisor,hosted,faqs) VALUES(?,?,?,?,?,?,?)`,
      id, owner, input.name, input.location, input.advisor, Number(input.hosted), JSON.stringify(input.faqs))
    res.status(201).json({ id })
  })

  router.put('/communities/:id', (req, res) => {
    const owner = signedInBuilder(store, req).id
    const current = store.community(owner, req.params.id)
    const input = settings.parse(req.body)
    store.transaction(() => {
      store.run(
        'UPDATE communities SET name=?,location=?,advisor=?,hosted=?,faqs=? WHERE id=? AND account_id=?',
        input.name, input.location, input.advisor, Number(input.hosted), JSON.stringify(input.faqs), current.id, owner)
      // The website follows the community's current advisor. Personal QR links keep their assigned rep.
      store.run(`UPDATE shortlists SET advisor=? WHERE token IN (
        SELECT token FROM widgets WHERE community_id=? AND active=1
      )`, input.advisor, current.id)
    })
    res.json({ id: current.id })
  })

  router.post('/communities/:id/sources', (req, _res, next) => {
    store.community(signedInBuilder(store, req).id, req.params.id)
    next()
  }, raw({ type: 'application/pdf', limit: maxPdfBytes, inflate: false }), async (req, res) => {
    const owner = signedInBuilder(store, req).id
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
    const owner = signedInBuilder(store, req).id
    const row = store.get<{document: Uint8Array}>(
      "SELECT document FROM sources WHERE id=? AND account_id=? AND kind='pdf'", req.params.id, owner)
    if (!row) throw new Problem(404, 'File unavailable.')
    if (req.query.view !== '1') res.attachment('floor-plans.pdf')
    res.type('application/pdf').send(Buffer.from(row.document))
  })

  router.get('/designs/:id/floors/:level', (req, res) => {
    const owner = signedInBuilder(store, req).id
    const level = z.enum(['1', '2']).parse(req.params.level)
    const row = required(store.get<{ image: Uint8Array | null }>(
      `SELECT CASE ? WHEN '1' THEN first_floor ELSE second_floor END AS image
       FROM floor_designs WHERE account_id=? AND id=?`, level, owner, req.params.id))
    if (!row.image) throw new Problem(404, 'Drawing unavailable.')
    res.type('jpeg').send(Buffer.from(row.image))
  })

  router.post('/designs/:id/convert', async (req, res) => {
    const owner = signedInBuilder(store, req).id
    res.json({ id: await convert(store, owner, req.params.id) })
  })

  router.post('/plans/:id/review', (req, res) => {
    const owner = signedInBuilder(store, req).id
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
    const owner = signedInBuilder(store, req).id
    const destination = store.community(owner, req.params.id)
    const id = z.uuid().parse(req.body?.id)
    const plan = store.plan(owner, id)
    if (plan.status !== 'approved') throw new Problem(409, 'Approve the plan before using it elsewhere.')
    store.run('INSERT INTO placements VALUES(?,?,?) ON CONFLICT DO NOTHING', owner, destination.id, plan.id)
    res.json({ ok: true })
  })

  router.get('/plans/:id/:file', async (req, res) => {
    const account = req.params.file === 'download' ? signedInBuilder(store, req) : signedIn(store, req)
    const plan = store.plan(account.id, req.params.id)
    await sendAsset(store, req, res, plan.asset, req.params.file, plan.status === 'approved')
  })

  router.patch('/leads/:id', (req, res) => {
    const owner = signedInBuilder(store, req).id
    const status = z.enum(leadStatuses).parse(req.body?.status)
    const updated = store.run(
      `UPDATE leads SET status=? WHERE id=? AND token IN (
        SELECT s.token FROM shortlists s JOIN communities c ON c.id=s.community_id WHERE c.account_id=?
      )`, status, req.params.id, owner)
    if (!updated.changes) throw new Problem(404, 'Inquiry unavailable.')
    res.json({ ok: true })
  })
}
