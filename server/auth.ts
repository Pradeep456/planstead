import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { parse } from 'cookie'
import type { Request, Response, Router } from 'express'
import { z } from 'zod'
import { embedded } from './embedding.ts'
import { digest, Problem, Store, token } from './store.ts'
import type { Account } from '../shared.ts'

const lifetime = 7 * 24 * 60 * 60 * 1000
const identity = z.object({
  email: z.string().trim().max(254).toLowerCase().pipe(z.email()),
  password: z.string().min(10, 'Choose a password with at least 10 characters.').max(160)
})

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (err, hash) => err ? reject(err) : resolve(hash))
  })
}

const demo = (req: Request) => req.baseUrl === '/api/demo'
const cookieName = (req: Request) => demo(req) ? 'planstead_sample' : 'planstead_session'

function sessionId(req: Request) {
  const key = parse(req.headers.cookie || '')[cookieName(req)]
  return key ? digest(key) : ''
}

async function user(store: Store, req: Request): Promise<Account | undefined> {
  const row = await store.get<Omit<Account, 'demo'>>(
    `SELECT a.id,a.company,a.email FROM planstead.accounts a JOIN planstead.sessions s ON s.account_id=a.id
     WHERE s.digest=? AND s.expires>?`, sessionId(req), Date.now())
  if (!row || (row.email === null) !== demo(req)) return
  return { ...row, demo: demo(req) }
}

export async function signedIn(store: Store, req: Request): Promise<Account> {
  const account = await user(store, req)
  if (!account) throw new Problem(401, 'Please sign in to continue.')
  return account
}

export async function signedInBuilder(store: Store, req: Request): Promise<Account> {
  const account = await signedIn(store, req)
  if (account.demo) throw new Problem(403, 'The sample workspace is read-only. Sign in with a builder account to continue.')
  return account
}

export function cookieOptions(req: Request) {
  return {
    httpOnly: true,
    sameSite: embedded ? 'none' as const : 'lax' as const,
    secure: embedded || req.secure || req.get('x-forwarded-proto') === 'https' || Boolean(process.env.PLANSTEAD_SECURE),
    partitioned: embedded,
    path: '/'
  }
}

async function start(store: Store, req: Request, res: Response, owner: string) {
  const key = token()
  const now = Date.now()
  await store.run('DELETE FROM planstead.sessions WHERE expires<=? OR digest=?', now, sessionId(req))
  await store.run(`DELETE FROM planstead.accounts WHERE email IS NULL AND created_at<=? AND
             NOT EXISTS (SELECT 1 FROM planstead.sessions WHERE account_id=accounts.id)`, now - lifetime)
  await store.run('INSERT INTO planstead.sessions VALUES(?,?,?)', digest(key), owner, now + lifetime)
  res.cookie(cookieName(req), key, { ...cookieOptions(req), maxAge: lifetime })
}

export function authRoutes(router: Router, store: Store) {
  async function accountView(req: Request, account: Account) {
    if (req.query.view !== 'showroom') return store.workspace(account)
    const showroom = await store.showroom(account, z.uuid().optional().parse(req.query.community))
    if (account.demo && req.method === 'POST' && showroom.hosted && showroom.plans.length) {
      showroom.sampleToken = await store.sampleChat(showroom)
    }
    return showroom
  }

  router.get('/session', async (req, res) => {
    res.json({ signedIn: Boolean(await user(store, req)) })
  })

  router.post('/start', async (req, res) => {
    if (!demo(req)) throw new Problem(404, 'Sample unavailable.')
    let account = await user(store, req)
    if (!account) {
      account = await store.transaction(async () => {
        const created = await store.createDemo()
        await start(store, req, res, created.id)
        return created
      })
    }
    res.json(await accountView(req, account))
  })

  router.post('/signup', async (req, res) => {
    if (demo(req)) throw new Problem(400, 'Please use the builder sign up page.')
    const { company, email, password } = identity.extend({
      company: z.string().trim().min(1).max(100)
    }).parse(req.body)
    const id = randomUUID()
    const salt = randomBytes(16).toString('hex')
    const hash = (await derive(password, salt)).toString('hex')
    await store.transaction(async () => {
      const saved = await store.run(
        `INSERT INTO planstead.accounts(id,company,email,password,created_at) VALUES(?,?,?,?,?)
         ON CONFLICT DO NOTHING`, id, company, email, salt + ':' + hash, Date.now())
      if (!saved.changes) throw new Problem(409, 'This email is already registered. Please sign in.')
      await start(store, req, res, id)
    })
    res.status(201).json({ id, company, email })
  })

  router.post('/login', async (req, res) => {
    if (demo(req)) throw new Problem(400, 'Please use the builder sign in page.')
    const { email, password } = identity.parse(req.body)
    const row = await store.get<{id: string; password: string}>(
      'SELECT id,password FROM planstead.accounts WHERE lower(email)=?', email)
    const [salt, hash] = row?.password.split(':') || ['unregistered', '']
    const attempt = await derive(password, salt)
    if (!row || !timingSafeEqual(attempt, Buffer.from(hash, 'hex'))) {
      throw new Problem(401, 'The email or password is incorrect.')
    }
    await store.transaction(() => start(store, req, res, row.id))
    res.json({ id: row.id })
  })

  router.post('/logout', async (req, res) => {
    await store.run('DELETE FROM planstead.sessions WHERE digest=?', sessionId(req))
    res.clearCookie(cookieName(req), cookieOptions(req))
    res.json({ ok: true })
  })

  router.get('/workspace', async (req, res) => {
    res.json(await accountView(req, await signedIn(store, req)))
  })
}
