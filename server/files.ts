import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createGunzip, gzipSync } from 'node:zlib'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import type { Request, Response } from 'express'
import { z } from 'zod'
import type { PlanInfo } from '../shared.ts'
import { viewerFor } from './model/archive.ts'
import { Problem, required, root, Store } from './store.ts'
import { frameAncestors } from './embedding.ts'

const delivery = z.object({
  name: z.string().trim().min(1).max(90),
  sqft: z.number().positive().int(),
  beds: z.number().int().min(0),
  baths: z.number().min(0),
  facing: z.string().max(32).optional(),
  rooms: z.array(z.object({ label: z.string().max(80), value: z.string().max(140) })).max(100).default([]),
  replace: z.uuid().optional()
})

type PreviewFiles = { plan: Buffer; doll: Buffer; compressed: Buffer }

// Register the model and its files as one operation. A simultaneous conversion
// can return the existing plan without writing a second copy of the assets.
export async function savePreview(store: Store, files: PreviewFiles,
  register: (write: () => Promise<string>) => Promise<string>) {
  const asset = randomUUID()
  const target = join(store.dir, 'models', asset)
  const objects = [
    { name: 'plan.webp', bytes: files.plan, type: 'image/webp' },
    { name: 'doll.webp', bytes: files.doll, type: 'image/webp' },
    { name: 'tour.html.gz', bytes: files.compressed, type: 'application/gzip' }
  ]
  const prefix = 'models/' + asset + '/'
  let writing = false
  async function write() {
    writing = true
    if (store.storage) {
      const storage = store.storage
      const results = await Promise.allSettled(objects.map(file =>
        storage.put(prefix + file.name, file.bytes, file.type)))
      for (const result of results) if (result.status === 'rejected') throw result.reason
    } else {
      mkdirSync(target, { recursive: true, mode: 0o700 })
      for (const file of objects) writeFileSync(join(target, file.name), file.bytes)
    }
    return asset
  }
  return store.transaction(async () => {
    try {
      return await register(write)
    } catch (error) {
      // Only clean up a known failed registration. A dropped connection at
      // COMMIT can leave a valid plan pointing at the uploaded files.
      if (writing && store.storage) {
        await store.storage.remove(objects.map(file => prefix + file.name))
          .catch(() => console.error('Preview cleanup failed'))
      } else if (writing) rmSync(target, { recursive: true, force: true })
      throw error
    }
  })
}

// Only the local modeling operator can stage executable, self-contained tour files.
export async function stage(store: Store, sourceId: string, directory: string) {
  const source = required(await store.get<{ owner: string; community: string }>(
    'SELECT account_id AS owner, community_id AS community FROM planstead.sources WHERE id=?', sourceId))
  const { replace, ...info } = delivery.parse(JSON.parse(readFileSync(join(directory, 'plan.json'), 'utf8')))
  const html = readFileSync(join(directory, 'tour.html'))
  if (!/<html\b/i.test(html.subarray(0, 4096).toString())) throw new Error('Expected a standalone HTML tour.')
  const plan = readFileSync(join(directory, 'plan.webp'))
  const doll = readFileSync(join(directory, 'doll.webp'))
  for (const bytes of [plan, doll]) {
    if (bytes.toString('ascii', 8, 12) !== 'WEBP') throw new Error('Expected WebP images.')
  }
  return savePreview(store, { plan, doll, compressed: gzipSync(html) }, async write => {
    if (!replace) return store.insertPlan(source.owner, source.community, sourceId, await write(), info)
    await store.lock('tour:' + replace)
    await store.startReview(source.owner, replace)
    const changed = await store.run(
      `UPDATE planstead.plans SET asset=?,info=?,status='preview',feedback=''
       WHERE id=? AND account_id=? AND source_id=? AND status='changes'`,
      await write(), JSON.stringify(info), replace, source.owner, sourceId)
    if (!changed.changes) throw new Error('The plan must belong to this submission and be awaiting changes.')
    await store.run(`UPDATE planstead.tour_reviews SET version=version+1, edits='[]', processing_since=NULL
      WHERE plan_id=? AND account_id=?`, replace, source.owner)
    return replace
  })
}

export async function sendAsset(store: Store, req: Request, res: Response,
  asset: string, file: string, allowDownload: boolean, info: PlanInfo, review = false) {
  const bundled = asset.startsWith('heights-')
  const storage = bundled ? undefined : store.storage
  const prefix = 'models/' + asset + '/'
  const folder = bundled ? join(root, 'showroom', asset) : join(store.dir, 'models', asset)
  if (file === 'plan' || file === 'doll') {
    if (storage) return res.type('webp').send(await storage.read(prefix + file + '.webp'))
    // Resolve only the allowlisted filename under the private model directory.
    // The default storage path itself contains a hidden directory (~/.local).
    return res.sendFile(file + '.webp', { root: folder })
  }
  if (file !== 'tour' && file !== 'download') throw new Problem(404, 'Unknown asset.')
  if (file === 'download' && !allowDownload) throw new Problem(403, 'Approve the tour to download it.')
  const path = join(folder, 'tour.html.gz')
  if (!storage && !existsSync(path)) throw new Problem(404, 'Tour unavailable.')
  const viewer = await viewerFor(store, asset, info, review)
  const input = viewer ? Readable.from([viewer])
    : storage ? await storage.stream(prefix + 'tour.html.gz') : createReadStream(path)
  if (file === 'download') res.attachment('planstead-' + asset + '.html')
  res.type('html')
  res.set('Content-Security-Policy', [
    'sandbox allow-scripts allow-pointer-lock', "default-src 'none'", "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'", 'img-src data: blob:', 'font-src data:', 'worker-src blob:',
    frameAncestors, "form-action 'none'", "base-uri 'none'"
  ].join('; '))
  res.vary('Accept-Encoding')
  if (file === 'tour' && req.acceptsEncodings('gzip')) {
    res.set('Content-Encoding', 'gzip')
    await pipeline(input, res)
  } else {
    await pipeline(input, createGunzip(), res)
  }
}
