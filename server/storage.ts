import { StorageClient, type DeleteObjectEntry } from '@supabase/storage-js'
import { createHash, randomInt } from 'node:crypto'
import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { setTimeout as delay } from 'node:timers/promises'
import { maxPdfBytes } from '../shared.ts'

const files = 'planstead-files'
const uploads = 'planstead-uploads'
export type StoredFile = string | Uint8Array
export type StagedUpload = DeleteObjectEntry

// Even concurrently issued, unused and replayed URLs address only these four
// objects across all of a builder's communities. Each is capped at 40 MiB.
export function uploadPaths(owner: string) {
  return [0, 1, 2, 3].map(slot => owner + '-' + slot + '.pdf')
}

export function sourcePath(owner: string, bytes: Buffer, extension: 'pdf' | 'jpg') {
  const hash = createHash('sha256').update(bytes).digest('hex')
  return 'sources/' + owner + '/' + hash + '.' + extension
}

export function supabaseConfig() {
  const database = process.env.PLANSTEAD_DATABASE_URL
  const origin = process.env.PLANSTEAD_SUPABASE_URL
  const key = process.env.PLANSTEAD_SUPABASE_SECRET_KEY
  if (!database && !origin && !key && !process.env.VERCEL) return
  if (!database || !origin || !key) throw new Error('Configure the Planstead database, Supabase URL and server key together.')
  const project = new URL(origin)
  const postgres = new URL(database)
  const ref = project.hostname.split('.')[0]
  const pooled = postgres.hostname.endsWith('.pooler.supabase.com') && postgres.username.endsWith('.' + ref)
  if (!/^https:\/\/[a-z]{20}\.supabase\.co$/.test(origin) || !(pooled || postgres.hostname === 'db.' + project.hostname)) {
    throw new Error('Planstead needs the database URL and API URL from the same Supabase project.')
  }
  return { database, storage: new SupabaseFiles(origin, key) }
}

function storageError(action: string, error: { name: string; status?: number }) {
  // Never log a provider response, which can contain signed URLs.
  const status = error.status ? ' ' + error.status : ''
  return new Error('Private storage ' + action + ' failed (' + error.name + status + ').')
}

// Retry transient failures only before a download has begun streaming.
// Uploads and deletes must never be replayed by this transport.
const storageFetch: typeof fetch = async (input, init) => {
  if (init?.method !== 'GET') return fetch(input, init)
  for (const wait of [250, 1000]) {
    try {
      const response = await fetch(input, init)
      if (response.status !== 429 && response.status < 500) return response
      await response.body?.cancel()
    } catch (error) {
      if (init.signal?.aborted || !(error instanceof TypeError)) throw error
    }
    await delay(wait, undefined, { signal: init.signal ?? undefined })
  }
  return fetch(input, init)
}

export class SupabaseFiles {
  readonly origin: string
  private readonly client: StorageClient

  constructor(origin: string, key: string) {
    this.origin = origin
    this.client = new StorageClient(origin + '/storage/v1', { apikey: key }, storageFetch)
  }

  async setup() {
    for (const [name, types] of [
      [files, ['application/pdf', 'image/jpeg', 'image/webp', 'application/gzip']],
      [uploads, ['application/pdf']]
    ] as const) {
      const { data: bucket, error } = await this.client.getBucket(name)
      if (bucket) {
        if (bucket.public) throw new Error('Planstead storage buckets must be private.')
        continue
      }
      if (Number(error?.statusCode) !== 404 && !error?.message.toLowerCase().includes('not found')) {
        throw storageError('bucket lookup', error!)
      }
      const result = await this.client.createBucket(name, {
        public: false, fileSizeLimit: name === uploads ? maxPdfBytes : 50_000_000, allowedMimeTypes: [...types]
      })
      if (result.error) throw storageError('bucket creation', result.error)
    }
  }

  async uploadUrl(owner: string) {
    const bucket = this.client.from(uploads)
    // Reclaim abandoned uploads after the two-hour signed URL lifetime.
    const { data: pending } = await bucket.list('', {
      limit: 100, sortBy: { column: 'created_at', order: 'asc' }
    })
    const expired = pending?.flatMap(item =>
      item.version && item.created_at && Date.parse(item.created_at) < Date.now() - 3 * 3600_000
        ? [{ path: item.name, versionId: item.version }] : [])
    if (expired?.length) await this.remove(expired, true)

    const current = await bucket.list('', { search: owner + '-' })
    if (current.error) throw storageError('upload lookup', current.error)
    const available = uploadPaths(owner).filter(path => !current.data.some(item => item.name === path))
    if (!available.length) return
    const path = available[randomInt(available.length)]
    const { data, error } = await bucket.createSignedUploadUrl(path, { upsert: false })
    if (error) throw storageError('signing', error)
    return { path, uploadUrl: data.signedUrl }
  }

  async readUpload(upload: StagedUpload) {
    const { path, versionId } = typeof upload === 'string' ? { path: upload, versionId: undefined } : upload
    const { data, error } = await this.client.from(uploads).download(path, { versionId })
    if (error && (Number(error.statusCode) === 404 || /not found/i.test(error.message))) return
    if (error) throw storageError('staging download', error)
    return Buffer.from(await data.arrayBuffer())
  }

  async read(path: string) {
    const { data, error } = await this.client.from(files).download(path)
    if (error) throw storageError('download', error)
    return Buffer.from(await data.arrayBuffer())
  }

  async stream(path: string) {
    const { data, error } = await this.client.from(files).download(path).asStream()
    if (error) throw storageError('download', error)
    return Readable.fromWeb(data as ReadableStream<Uint8Array>)
  }

  async put(path: string, bytes: Buffer, contentType: string) {
    const { error } = await this.client.from(files).upload(path, bytes, {
      contentType, upsert: false, cacheControl: '0'
    })
    if (!error) return
    // Immutable names make retries safe, including a partially completed import.
    if (Number(error.statusCode) === 409 || /already exists|duplicate/i.test(error.message)) {
      if ((await this.read(path)).equals(bytes)) return
      throw new Error('A different file already exists at this private path.')
    }
    throw storageError('upload', error)
  }

  async remove(paths: DeleteObjectEntry[], staging = false) {
    const { error } = await this.client.from(staging ? uploads : files).remove(paths)
    if (error) throw storageError('cleanup', error)
  }

  async saveSource(owner: string, bytes: Buffer, extension: 'pdf' | 'jpg') {
    const path = sourcePath(owner, bytes, extension)
    await this.put(path, bytes, extension === 'pdf' ? 'application/pdf' : 'image/jpeg')
    return path
  }
}
