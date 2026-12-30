import express, { type ErrorRequestHandler, type RequestHandler } from 'express'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ZodError } from 'zod'
import { authRoutes } from './auth.ts'
import { builderRoutes } from './builder.ts'
import { buyerRoutes } from './buyer.ts'
import { visionRoutes } from './vision.ts'
import { frameAncestors } from './embedding.ts'
import { Problem, root, Store } from './store.ts'

function rateLimit(): RequestHandler {
  const visits = new Map<string, number>()
  let start = Date.now()
  return (req, _res, next) => {
    if (Date.now() - start > 60000) {
      visits.clear()
      start = Date.now()
    }
    const bucket = ['/signup', '/login'].includes(req.path) ? 'auth' :
      req.path.endsWith('/ask') || req.path.endsWith('/contact') ? 'chat' :
        req.path.startsWith('/vision/') && req.method === 'POST' ? 'vision' : 'api'
    const key = req.ip + ':' + bucket
    const count = (visits.get(key) || 0) + 1
    visits.set(key, count)
    if (count > { auth: 20, chat: 40, vision: 16, api: 600 }[bucket]) throw new Problem(429, 'Please wait a minute and try again.')
    next()
  }
}

const errors: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err)
  if (err instanceof Problem) return res.status(err.status).json({ error: err.message })
  if (err instanceof ZodError) {
    const issue = err.issues[0]
    return res.status(400).json({ error: [issue.path.join(' '), issue.message].filter(Boolean).join(' · ') })
  }
  if (err.status === 413) return res.status(413).json({ error: 'File or request too large.' })
  if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Invalid request.' })
  console.error('Planstead request failed', err.code || err.name)
  res.status(500).json({ error: 'Something went wrong. Please try again.' })
}

export function createApp(store: Store) {
  const app = express()
  app.disable('x-powered-by')
  app.use(async (req, res, next) => {
    let parents = frameAncestors
    const frame = req.path.match(/^\/widget\/([\w-]{32})$/)
    if (frame) {
      const widget = await activeWidget(frame[1])
      res.set('Cache-Control', 'private, no-store')
      if (!widget) return res.status(404).type('text').send('Website chat is unavailable.')
      parents += ' ' + widget.origin
    }
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': [
        "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
        store.storage ? "connect-src 'self' " + store.storage.origin : "connect-src 'self'",
        "img-src 'self' data: blob:", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
        parents
      ].join('; '),
      'X-Robots-Tag': 'noindex, nofollow'
    })
    next()
  })
  function activeWidget(key: string) {
    return store.get<{origin: string}>(
      `SELECT w.origin FROM planstead.widgets w JOIN planstead.communities c ON c.id=w.community_id
       WHERE w.token=? AND w.active=1 AND c.hosted=1`, key)
  }
  const launcher = readFileSync(join(root, 'server/widget.js'), 'utf8')
  app.get('/widget.js', async (req, res) => {
    res.set('Cache-Control', 'private, no-store').type('js')
    const widget = await activeWidget(String(req.query.site || ''))
    if (!widget) return res.send('')
    res.send('if (location.origin === ' + JSON.stringify(widget.origin) + ') {\n' + launcher + '\n}')
  })
  const api = express.Router()
  api.use(rateLimit(), (req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    // Mutations use a custom request header. No cross-origin preflight is accepted.
    if (!['GET','HEAD'].includes(req.method) && req.get('X-Planstead') !== '1') {
      throw new Problem(403, 'This request must come from the app.')
    }
    next()
  }, express.json({ limit: '100kb' }))
  authRoutes(api, store)
  builderRoutes(api, store)
  visionRoutes(api, store)
  buyerRoutes(api, store)
  api.use((_req, res) => res.status(404).json({ error: 'Unknown endpoint.' }))
  app.use(['/api/demo', '/api'], api)
  const dist = join(root, 'dist')
  app.use(express.static(dist, { index: false }))
  app.get('/{*path}', (_req, res) => res.sendFile('index.html', { root: dist }))
  app.use(errors)
  return app
}
