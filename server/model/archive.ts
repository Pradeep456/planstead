import { readFileSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import { build } from 'esbuild'
import type { PlanInfo } from '../../shared.ts'
import { digest, root, type Store } from '../store.ts'
import { withRoutes } from './guide.ts'
import { verifiedEntry } from './profiles.ts'
import { thumbnail } from './thumbnail.ts'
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

const decompress = promisify(gunzip)

function readTour(store: Store, asset: string) {
  const path = 'models/' + asset + '/tour.html.gz'
  return store.storage ? store.readFile(path) : readFile(join(store.dir, path))
}

// Extract only the generated model. Never reuse scripts from a stored tour.
async function unpack(bytes: Buffer) {
  const html = await decompress(bytes, { maxOutputLength: 80 * 1024 * 1024 })
  const payload = html.toString().match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)
  if (!payload) return
  const { info, floors, lighting }: Home = JSON.parse(payload[1])
  if (!floors?.length || !floors.every(floor => floor.rooms?.length && floor.routes && floor.slabs)) return
  const floor = floors[0]
  let upgraded = false
  if (!floor.entrance) {
    const index = verifiedEntry(digest(JSON.stringify([floor.slabs, floor.walls, floor.openings])))
    if (index !== undefined) floor.openings[index][0] = 'entry'
    if (floor.openings.some(o => o[0] === 'entry')) {
      floors[0] = withRoutes(floor)
      upgraded = !!floors[0].entrance
    }
  }
  return { home: { info, floors, lighting }, upgraded }
}

export async function loadHome(store: Store, asset: string, info: PlanInfo): Promise<Home | undefined> {
  if (!info.modelNote || asset.startsWith('heights-')) return
  const model = await unpack(await readTour(store, asset))
  if (model) return { ...model.home, info }
}

// Rebuild older generated viewers in memory. A visit cannot write a new
// asset, change the approval, or consume a builder's revision.
export async function viewerFor(store: Store, asset: string, info: PlanInfo, review: boolean) {
  if (!info.modelNote || asset.startsWith('heights-') || (!review && info.tourVersion)) return
  const bytes = await readTour(store, asset)
  const model = await unpack(bytes)
  if (!model || (!review && !model.upgraded)) return bytes
  const { home } = model
  return offlineTour(home, await thumbnail(home.floors, false), review)
}
