import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createGunzip, gzipSync } from 'node:zlib'
import { pipeline } from 'node:stream/promises'
import type { Request, Response } from 'express'
import { z } from 'zod'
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

// Only the local modeling operator can stage executable, self-contained tour files.
export function stage(store: Store, sourceId: string, directory: string) {
  const source = required(store.get<{ owner: string; community: string }>(
    'SELECT account_id AS owner, community_id AS community FROM sources WHERE id=?', sourceId))
  const { replace, ...info } = delivery.parse(JSON.parse(readFileSync(join(directory, 'plan.json'), 'utf8')))
  const html = readFileSync(join(directory, 'tour.html'))
  if (!/<html\b/i.test(html.subarray(0, 4096).toString())) throw new Error('Expected a standalone HTML tour.')
  const asset = randomUUID()
  const target = join(store.dir, 'models', asset)
  mkdirSync(target, { recursive: true })
  try {
    for (const file of ['plan.webp', 'doll.webp']) {
      const bytes = readFileSync(join(directory, file))
      if (bytes.toString('ascii', 8, 12) !== 'WEBP') throw new Error('Expected WebP images.')
      writeFileSync(join(target, file), bytes)
    }
    writeFileSync(join(target, 'tour.html.gz'), gzipSync(html))
    return store.transaction(() => {
      if (!replace) return store.insertPlan(source.owner, source.community, sourceId, asset, info)
      const changed = store.run(
        `UPDATE plans SET asset=?,info=?,status='preview',feedback=''
         WHERE id=? AND account_id=? AND source_id=? AND status='changes'`,
        asset, JSON.stringify(info), replace, source.owner, sourceId)
      if (!changed.changes) throw new Error('The plan must belong to this submission and be awaiting changes.')
      return replace
    })
  } catch (error) {
    rmSync(target, { recursive: true, force: true })
    throw error
  }
}

export async function sendAsset(store: Store, req: Request, res: Response,
  asset: string, file: string, allowDownload: boolean) {
  const folder = asset.startsWith('heights-') ? join(root, 'showroom', asset) : join(store.dir, 'models', asset)
  if (file === 'plan' || file === 'doll') {
    return res.sendFile(join(folder, file + '.webp'))
  }
  if (file !== 'tour' && file !== 'download') throw new Problem(404, 'Unknown asset.')
  if (file === 'download' && !allowDownload) throw new Problem(403, 'Approve the tour to download it.')
  const path = join(folder, 'tour.html.gz')
  if (!existsSync(path)) throw new Problem(404, 'Tour unavailable.')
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
    await pipeline(createReadStream(path), res)
  } else {
    await pipeline(createReadStream(path), createGunzip(), res)
  }
}
