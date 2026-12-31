import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { build } from 'esbuild'
import { digest, Problem, required, root, type Store } from '../store.ts'
import type { StoredFile } from '../storage.ts'
import { savePreview } from '../files.ts'
import { profileFor } from './profiles.ts'
import { trace } from './trace.ts'
import { withRoutes } from './guide.ts'
import type { Home } from './types.ts'

const model = join(root, 'server/model')
const viewer = join(model, 'viewer')
const compress = promisify(gzip)

function webp(image: Buffer) {
  return 'data:image/webp;base64,' + image.toString('base64')
}

function escape(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

async function viewerAssets() {
  const bundle = await build({
    entryPoints: [join(viewer, 'tour.ts')], bundle: true, write: false,
    format: 'iife', target: 'es2022', minify: true, legalComments: 'inline'
  })
  const fonts = join(root, 'node_modules')
  function font(path: string) {
    return 'data:font/woff2;base64,' + readFileSync(join(fonts, path)).toString('base64')
  }
  const style = readFileSync(join(viewer, 'tour.css'), 'utf8')
    .replace('{{sans}}', font('@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2'))
    .replace('{{serif}}', font('@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2'))
  const directory = join(model, 'textures')
  const textures = Object.fromEntries(readdirSync(directory).filter(f => f.endsWith('.webp')).map(file =>
    [file.slice(0, -5), webp(readFileSync(join(directory, file)))]))
  const licenses = ['three.LICENSE', 'DMSans.OFL', 'Instrument.OFL']
    .map(file => readFileSync(join(root, 'showroom', file), 'utf8'))
  const credits = ['Illustrative finishes and panorama adapted from Poly Haven (CC0).', ...licenses].join('\n\n')
  return {
    template: readFileSync(join(viewer, 'tour.html'), 'utf8'),
    viewer: bundle.outputFiles[0].text, style, textures, credits: escape(credits)
  }
}

let assets: ReturnType<typeof viewerAssets> | undefined

export async function offlineTour(home: Home, fallback: Buffer, review = false) {
  assets ??= viewerAssets().catch(error => { assets = undefined; throw error })
  const { template, textures, ...parts } = await assets
  // Drawing labels are untrusted. Escape both HTML attributes and the JSON
  // script boundary. Only the bundled viewer contributes executable code.
  const fields: Record<string, string> = {
    ...parts, name: escape(home.info.name), fallback: webp(fallback),
    data: JSON.stringify({ ...home, textures, review }).replaceAll('<', '\\u003c')
  }
  return compress(template.replace(/{{(\w+)}}/g, (_, name) => fields[name]))
}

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
