import { randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { uploadPaths, type StagedUpload, type StoredFile } from './storage.ts'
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

export async function saveSource(store: Store, owner: string, community: string,
  source: { file: Buffer | null; links: string[]; title: string; designs?: ImportedDesign[] }) {
  const fingerprint = digest(source.file || source.title)
  const storage = store.storage
  const document = storage && source.file ? await storage.saveSource(owner, source.file, 'pdf') : source.file
  const designs = await Promise.all((source.designs || []).map(async ({ listing, sheets }) => {
    const key = sheets.length === 2 ? digest(Buffer.concat(sheets)) : null
    const saved = storage ? await Promise.all(sheets.map(sheet => storage.saveSource(owner, sheet, 'jpg'))) : sheets
    return { listing, key, sheets: saved }
  }))
  return store.transaction(async () => {
    let id: string = randomUUID()
    const created = await store.run(
      `INSERT INTO planstead.sources(id,account_id,community_id,kind,title,digest,document,links,created_at)
       VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(community_id,digest) DO NOTHING`,
      id, owner, community, source.file ? 'pdf' : 'url', source.title,
      fingerprint, document, JSON.stringify(source.links), Date.now())
    if (!created.changes) {
      if (!designs.length) throw new Problem(409, 'This source is already in this community.')
      id = required(await store.get<{id: string}>(
        'SELECT id FROM planstead.sources WHERE account_id=? AND community_id=? AND digest=?',
        owner, community, fingerprint)).id
    }
    await store.lock('source:' + id)
    // A retry can restore missing drawings without invalidating any previews or QR links.
    let convertible = 0
    for (const { listing, sheets, key } of designs) {
      if (profileFor(key)) convertible++
      if (key) {
        await store.run(`DELETE FROM planstead.plan_reviews WHERE target IN (
          SELECT id FROM planstead.floor_designs WHERE source_id=? AND url=? AND plan_id IS NULL AND drawing_key<>?
        )`, id, listing.url, key)
      }
      await store.run(
        `INSERT INTO planstead.floor_designs(id,account_id,source_id,url,listing,first_floor,second_floor,drawing_key)
         VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(source_id,url) DO UPDATE SET
           listing=excluded.listing,first_floor=excluded.first_floor,second_floor=excluded.second_floor,
           drawing_key=excluded.drawing_key
         WHERE floor_designs.plan_id IS NULL AND excluded.drawing_key IS NOT NULL`,
        randomUUID(), owner, id, listing.url, JSON.stringify(listing), sheets[0] ?? null, sheets[1] ?? null, key)
    }
    // Only the exact reviewed brochure can use the existing geometry.
    const matched = fingerprint === sampleBrochureDigest
    if (matched) await store.addSamples(owner, community, id)
    return { id, matched, links: source.links.length, designs: designs.length, convertible }
  })
}

function stagedUpload(owner: string, community: string, body: { uploadId: unknown; version?: unknown }): StagedUpload {
  // Honor in-flight URLs issued before staging paths became reusable.
  if (body.version === undefined) return owner + '-' + community + '-' + z.uuid().parse(body.uploadId) + '.pdf'
  const path = uploadPaths(owner).find(candidate => digest(community + candidate) === body.uploadId)
  // Address the exact version returned by Supabase so a late retry cannot
  // read or delete a different PDF that has since reused this builder's slot.
  return { path: required(path, 'Upload unavailable.'), versionId: z.uuid().parse(body.version) }
}

export function builderRoutes(router: Router, store: Store) {
  router.post('/communities', async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const input = settings.parse(req.body)
    const id = randomUUID()
    await store.run(
      `INSERT INTO planstead.communities(id,account_id,name,location,advisor,hosted,faqs) VALUES(?,?,?,?,?,?,?)`,
      id, owner, input.name, input.location, input.advisor, Number(input.hosted), JSON.stringify(input.faqs))
    res.status(201).json({ id })
  })

  router.put('/communities/:id', async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const current = await store.community(owner, req.params.id)
    const input = settings.parse(req.body)
    await store.transaction(async () => {
      await store.lock('community:' + current.id)
      await store.run(
        'UPDATE planstead.communities SET name=?,location=?,advisor=?,hosted=?,faqs=? WHERE id=? AND account_id=?',
        input.name, input.location, input.advisor, Number(input.hosted), JSON.stringify(input.faqs), current.id, owner)
      // The website follows the community's current advisor. Personal QR links keep their assigned rep.
      await store.run(`UPDATE planstead.shortlists SET advisor=? WHERE token IN (
        SELECT token FROM planstead.widgets WHERE community_id=? AND active=1
      )`, input.advisor, current.id)
    })
    res.json({ id: current.id })
  })

  router.post('/communities/:id/uploads', async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const community = await store.community(owner, req.params.id)
    z.number().int().positive().max(maxPdfBytes).parse(req.body?.size)
    if (!store.storage) return res.json({ uploadUrl: null })
    // Older tabs can send the original PDF directly to a standalone server.
    // On Vercel, request a refresh before issuing a URL they cannot finalize.
    if (req.body.versioned !== true) {
      if (process.env.VERCEL) throw new Problem(409, 'Refresh your dashboard before uploading a PDF.')
      return res.json({ uploadUrl: null })
    }
    const ticket = await store.storage.uploadUrl(owner)
    if (!ticket) throw new Problem(429, 'Four PDF uploads are pending. Finish an upload or try again later.')
    res.json({ uploadId: digest(community.id + ticket.path), uploadUrl: ticket.uploadUrl })
  })

  router.post('/communities/:id/sources', async (req, _res, next) => {
    await store.community((await signedInBuilder(store, req)).id, req.params.id)
    next()
  }, raw({ type: 'application/pdf', limit: maxPdfBytes, inflate: false }), async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const community = await store.community(owner, req.params.id)
    if (req.is('application/pdf') || req.body?.uploadId !== undefined) {
      const title = z.string().trim().max(255).min(1).parse(req.query.name || 'Floor plans.pdf')
      let staged: StagedUpload | undefined
      if (!req.is('application/pdf')) {
        if (!store.storage) throw new Problem(400, 'Direct upload unavailable.')
        staged = stagedUpload(owner, community.id, req.body)
      }
      const file: Buffer = staged ? required(await store.storage!.readUpload(staged), 'Upload unavailable.') : req.body
      // Keep validated bytes in a separate private bucket. A reused upload
      // URL can never modify an accepted PDF.
      try {
        checkPdf(file)
        const saved = await saveSource(store, owner, community.id, { file, title, links: [] })
        return res.status(201).json(saved)
      } finally {
        if (staged) await store.storage!.remove([staged], true).catch(() => console.error('Upload cleanup failed'))
      }
    }
    const url = z.string().trim().min(1).max(2000).parse(req.body?.url)
    const page = await importProject(url)
    res.status(201).json(await saveSource(store, owner, community.id, page))
  })

  router.get('/sources/:id', async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const row = await store.get<{document: StoredFile}>(
      "SELECT document FROM planstead.sources WHERE id=? AND account_id=? AND kind='pdf'", req.params.id, owner)
    if (!row) throw new Problem(404, 'File unavailable.')
    if (req.query.view !== '1') res.attachment('floor-plans.pdf')
    res.type('application/pdf')
    if (typeof row.document === 'string' && store.storage) {
      await pipeline(await store.storage.stream(row.document), res)
    } else {
      res.send(await store.readFile(row.document))
    }
  })

  router.get('/designs/:id/floors/:level', async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const level = z.enum(['1', '2']).parse(req.params.level)
    const row = required(await store.get<{ image: StoredFile | null }>(
      `SELECT CASE ? WHEN '1' THEN first_floor ELSE second_floor END AS image
       FROM planstead.floor_designs WHERE account_id=? AND id=?`, level, owner, req.params.id))
    if (!row.image) throw new Problem(404, 'Drawing unavailable.')
    res.type('jpeg').send(await store.readFile(row.image))
  })

  router.post('/designs/:id/convert', async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    res.json({ id: await convert(store, owner, req.params.id) })
  })

  router.post('/plans/:id/review', async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const plan = await store.plan(owner, req.params.id)
    const input = z.discriminatedUnion('decision', [
      z.object({ decision: z.literal('approved') }),
      z.object({ decision: z.literal('changes'), feedback: z.string().trim().min(1).max(1500) })
    ]).parse(req.body)
    const result = await store.run("UPDATE planstead.plans SET status=?,feedback=? WHERE id=? AND account_id=? AND status='preview'",
      input.decision, input.decision === 'changes' ? input.feedback : '', plan.id, owner)
    if (!result.changes) throw new Problem(409, 'Review already submitted. Refresh to see the latest version.')
    res.json({ ok: true })
  })

  router.post('/communities/:id/plans', async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const destination = await store.community(owner, req.params.id)
    const id = z.uuid().parse(req.body?.id)
    const plan = await store.plan(owner, id)
    if (plan.status !== 'approved') throw new Problem(409, 'Approve the plan before using it elsewhere.')
    await store.run('INSERT INTO planstead.placements VALUES(?,?,?) ON CONFLICT DO NOTHING', owner, destination.id, plan.id)
    res.json({ ok: true })
  })

  router.get('/plans/:id/:file', async (req, res) => {
    const account = req.params.file === 'download' ? await signedInBuilder(store, req) : await signedIn(store, req)
    const plan = await store.plan(account.id, req.params.id)
    await sendAsset(store, req, res, plan.asset, req.params.file, plan.status === 'approved')
  })

  router.patch('/leads/:id', async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const status = z.enum(leadStatuses).parse(req.body?.status)
    const updated = await store.run(
      `UPDATE planstead.leads SET status=? WHERE id=? AND token IN (
        SELECT s.token FROM planstead.shortlists s JOIN planstead.communities c ON c.id=s.community_id WHERE c.account_id=?
      )`, status, req.params.id, owner)
    if (!updated.changes) throw new Problem(404, 'Inquiry unavailable.')
    res.json({ ok: true })
  })
}
