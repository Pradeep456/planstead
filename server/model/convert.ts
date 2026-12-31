import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { digest, Problem, required, root, type Store } from '../store.ts'
import type { StoredFile } from '../storage.ts'
import { savePreview } from '../files.ts'
import { offlineTour } from './archive.ts'
import { profileFor } from './profiles.ts'
import { trace } from './trace.ts'
import { withRoutes } from './guide.ts'

const model = join(root, 'server/model')

type DesignRow = {
  source: string
  community: string
  plan: string | null
  key: string | null
  first: StoredFile | null
  second: StoredFile | null
}

export async function convert(store: Store, owner: string, id: string) {
  const row = required(await store.get<DesignRow>(
    `SELECT d.source_id AS source, s.community_id AS community, d.plan_id AS plan, d.drawing_key AS key,
            d.first_floor AS first, d.second_floor AS second
     FROM planstead.floor_designs d JOIN planstead.sources s ON d.source_id=s.id AND d.account_id=s.account_id
     WHERE d.account_id=? AND d.id=?`, owner, id))
  if (row.plan) return row.plan
  const profile = profileFor(row.key)
  if (!profile || !row.first || !row.second) {
    throw new Problem(409, 'These drawings need to be checked before conversion.')
  }

  const sheets = await Promise.all([store.readFile(row.first), store.readFile(row.second)])
  if (digest(Buffer.concat(sheets)) !== row.key) {
    throw new Problem(409, 'The stored drawings no longer match the verified profile.')
  }
  const floors = await Promise.all(sheets.map(async (sheet, i) =>
    withRoutes(await trace(sheet, profile.levels[i]))))
  // The two static thumbnails were rendered with this exact pair of drawings.
  const plan = readFileSync(join(model, profile.previews, 'plan.webp'))
  const doll = readFileSync(join(model, profile.previews, 'doll.webp'))
  const compressed = await offlineTour({ info: profile.info, floors }, plan)
  return savePreview(store, { plan, doll, compressed }, async write => {
    await store.lock('source:' + row.source)
    const current = required(await store.get<{plan: string | null; key: string | null}>(
      'SELECT plan_id AS plan, drawing_key AS key FROM planstead.floor_designs WHERE account_id=? AND id=?', owner, id))
    if (current.plan) return current.plan
    if (current.key !== row.key) throw new Problem(409, 'The drawings changed. Refresh and review the latest plans.')
    const planId = await store.insertPlan(owner, row.community, row.source, await write(), profile.info)
    await store.run('UPDATE planstead.floor_designs SET plan_id=? WHERE account_id=? AND id=?', planId, owner, id)
    return planId
  })
}
