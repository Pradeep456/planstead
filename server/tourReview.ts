import type { Router } from 'express'
import { z } from 'zod'
import type { BuilderPlan, PlanInfo, ReviewTurn, TourReview } from '../shared.ts'
import { signedInBuilder } from './auth.ts'
import { savePreview, sendAsset } from './files.ts'
import { offlineTour } from './model/convert.ts'
import { thumbnail } from './model/thumbnail.ts'
import { applyEdits, loadHome, rebuild, type Edit } from './model/revise.ts'
import type { Home } from './model/types.ts'
import { discuss } from './reviewChat.ts'
import { digest, generationTimeout, Problem, required, type Store } from './store.ts'

const index = z.number().int().nonnegative()
const version = z.object({ version: index })
const message = version.extend({
  message: z.string().trim().min(1).max(1500),
  point: z.object({ level: index, room: index, pin: z.tuple([z.number(), z.number()]).optional() }).optional()
})
const decision = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approved'), version: index.optional() }),
  z.object({ decision: z.literal('changes'), version: index.optional(), feedback: z.string().trim().min(1).max(1500) }),
  version.extend({ decision: z.literal('resume') })
])

type Row = {
  id: string
  asset: string
  info: string
  original: string | null
  originalInfo: string | null
  status: BuilderPlan['status']
  feedback: string
  version: number
  turns: string | null
  edits: string | null
  started: number | null
}

async function load(store: Store, owner: string, id: string) {
  const row = required(await store.get<Row>(
    `SELECT p.id,p.asset,p.info,p.status,p.feedback,r.original_asset AS original,r.original_info AS "originalInfo",
            coalesce(r.version,0) AS version,r.turns,r.edits,r.processing_since AS started
     FROM planstead.plans p LEFT JOIN planstead.tour_reviews r ON r.plan_id=p.id AND r.account_id=p.account_id
     WHERE p.id=? AND p.account_id=?`, id, owner))
  const revised = row.original && row.original !== row.asset
  const state: TourReview['state'] = row.status === 'approved' ? 'approved'
    : row.status === 'changes' ? 'submitted'
    : row.started && row.started > Date.now() - generationTimeout ? 'generating'
    : revised ? 'ready' : 'draft'
  return {
    ...row, state, info: JSON.parse(row.info) as PlanInfo,
    turns: JSON.parse(row.turns || '[]') as ReviewTurn[], edits: JSON.parse(row.edits || '[]') as Edit[]
  }
}

type Review = Awaited<ReturnType<typeof load>>
function present(review: Review, home?: Home): TourReview {
  const { version, state, asset, original, turns, edits, feedback } = review
  return {
    version, state, current: digest(asset),
    original: original && original !== asset ? digest(original) : undefined,
    floors: home?.floors.map(floor => ({ label: floor.label, rooms: floor.rooms.map(room => room[0]) })) || [],
    turns, changes: edits.map(({ label, level, room, region }) => ({ label, level, room, region })), feedback
  }
}

function stale() {
  return new Problem(409, 'This review changed. Reload it to see the latest preview and comments.')
}

function checkDiscussion(review: Review, expected: number) {
  if (review.version !== expected || (review.state !== 'draft' && review.state !== 'ready')) throw stale()
}

function checkDraft(review: Review, expected: number) {
  checkDiscussion(review, expected)
  if (review.state === 'ready') throw new Problem(409, 'The included revision is ready. Request further changes from the studio.')
}

// Keep Gemini and route computation outside transactions. Every save rechecks
// the version under the same lock as approval, generation and studio staging.
async function saveDiscussion(store: Store, owner: string, review: Review, home: Home, turns: ReviewTurn[], edits: Edit[]) {
  return store.transaction(async () => {
    await store.lock('tour:' + review.id)
    checkDiscussion(await load(store, owner, review.id), review.version)
    await store.startReview(owner, review.id)
    await store.run(`UPDATE planstead.tour_reviews SET version=version+1,turns=?,edits=?,processing_since=NULL
      WHERE account_id=? AND plan_id=?`, JSON.stringify(turns), JSON.stringify(edits), owner, review.id)
    return present(await load(store, owner, review.id), home)
  })
}

async function generate(store: Store, owner: string, id: string, expected: number) {
  const review = await store.transaction(async () => {
    await store.lock('tour:' + id)
    const current = await load(store, owner, id)
    checkDraft(current, expected)
    if (!current.edits.length) throw new Problem(409, 'Add at least one change before generating a revision.')
    await store.run(`UPDATE planstead.tour_reviews SET processing_since=?,version=version+1
      WHERE plan_id=? AND account_id=?`, Date.now(), id, owner)
    return current
  })
  try {
    const home = required(await loadHome(store, review.asset, review.info))
    const { files, revised } = await rebuild(home, review.edits)
    await savePreview(store, files, async write => {
      await store.lock('tour:' + id)
      const current = await load(store, owner, id)
      if (current.version !== expected + 1 || current.asset !== review.asset || current.state !== 'generating') throw stale()
      const asset = await write()
      const result = await store.run(`UPDATE planstead.plans SET asset=?
        WHERE id=? AND account_id=? AND asset=? AND status='preview'`, asset, id, owner, review.asset)
      if (!result.changes) throw stale()
      await store.run(`UPDATE planstead.tour_reviews SET version=version+1,processing_since=NULL
        WHERE plan_id=? AND account_id=?`, id, owner)
      return id
    })
    return present(await load(store, owner, id), revised)
  } catch (error) {
    // Never release another instance's retry, or spend the included revision
    // for a failed build. A dropped response after COMMIT is safe to reload.
    await store.run(`UPDATE planstead.tour_reviews SET processing_since=NULL,version=version+1
      WHERE account_id=? AND plan_id=? AND version=? AND processing_since IS NOT NULL`, owner, id, expected + 1)
    throw error
  }
}

export function tourReviewRoutes(router: Router, store: Store) {
  const path = '/plans/:id/revision'
  router.get(path, async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const review = await load(store, owner, req.params.id)
    res.json(present(review, await loadHome(store, review.asset, review.info)))
  })

  router.get(`${path}/assets/:key/:file`, async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const review = await load(store, owner, req.params.id)
    const asset = required([review.asset, review.original].find(key => key && digest(key) === req.params.key) || undefined)
    const info = asset === review.asset ? review.info : JSON.parse(review.originalInfo!)
    const home = req.params.file === 'tour' ? await loadHome(store, asset, info) : undefined
    // Rebundle the builder viewer from the saved floor data. Even tours made
    // before in-scene comments existed can report a pin without a new upload.
    const viewer = home && await offlineTour(home, await thumbnail(home.floors[0], false), true)
    await sendAsset(store, req, res, asset, req.params.file, false, viewer)
  })

  router.post(`${path}/ask`, async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const review = await load(store, owner, req.params.id)
    const input = message.parse(req.body)
    checkDiscussion(review, input.version)
    const home = required(await loadHome(store, review.asset, review.info), 'Request these changes from the studio.')
    const { turn, edits } = await discuss(store, owner, review.id, home, review.turns, review.edits, input, review.state === 'ready')
    res.json(await saveDiscussion(store, owner, review, home, [...review.turns, turn], edits))
  })

  router.post(`${path}/remove`, async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const review = await load(store, owner, req.params.id)
    const input = version.extend({ index }).parse(req.body)
    checkDraft(review, input.version)
    if (!review.edits[input.index]) throw stale()
    const home = required(await loadHome(store, review.asset, review.info))
    const remaining = review.edits.toSpliced(input.index, 1)
    // Restoring a furnishing can block a divider added later in the draft.
    if (remaining.length) applyEdits(home, remaining)
    res.json(await saveDiscussion(store, owner, review, home, review.turns, remaining))
  })

  router.post(`${path}/generate`, async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    res.json(await generate(store, owner, req.params.id, version.parse(req.body).version))
  })

  router.post('/plans/:id/review', async (req, res) => {
    const owner = (await signedInBuilder(store, req)).id
    const id = req.params.id
    const input = decision.parse(req.body)
    await store.transaction(async () => {
      await store.lock('tour:' + id)
      const review = await load(store, owner, id)
      // A legacy approve button can never sign off an unseen chat revision.
      if (input.version !== review.version && (input.version !== undefined || review.turns.length)) throw stale()
      if (review.state === 'generating' || review.state === 'approved') throw stale()
      if ((input.decision === 'resume') !== (review.state === 'submitted')) throw stale()
      if (input.decision === 'approved' && review.state === 'draft' && review.edits.length) {
        throw new Problem(409, 'Generate or remove your draft changes before approving the original.')
      }
      const status = input.decision === 'resume' ? 'preview' : input.decision
      const feedback = input.decision === 'changes' ? input.feedback : ''
      const changed = await store.run(`UPDATE planstead.plans SET status=?,feedback=?
        WHERE id=? AND account_id=? AND asset=? AND status=?`, status, feedback, id, owner, review.asset, review.status)
      if (!changed.changes) throw stale()
      if (input.decision === 'changes') await store.startReview(owner, id)
      await store.run(`UPDATE planstead.tour_reviews SET version=version+1,processing_since=NULL
        WHERE plan_id=? AND account_id=?`, id, owner)
    })
    res.json({ ok: true })
  })
}
