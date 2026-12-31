import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { gunzipSync } from 'node:zlib'
import type { AddressInfo } from 'node:net'
import { parse } from 'parse5'
import { Box3, Vector3 } from 'three'
import { createApp } from '../server/app.ts'
import { saveSource } from '../server/builder.ts'
import { drawingUrls, listings } from '../server/catalog.ts'
import { canPin, walkTest } from '../server/model/walk.ts'
import { withRoutes } from '../server/model/guide.ts'
import { offlineTour } from '../server/model/archive.ts'
import { entranceView } from '../server/model/viewer/camera.ts'
import { applyEdits, propose, rebuild } from '../server/model/revise.ts'
import { furnish } from '../server/model/viewer/furniture.ts'
import { Shapes } from '../server/model/viewer/materials.ts'
import type { Home } from '../server/model/types.ts'
import { generationTimeout, Problem, Store, root, token } from '../server/store.ts'
import { SupabaseFiles } from '../server/storage.ts'
import { savePreview, stage } from '../server/files.ts'
import { discoverLinks, projectUrl, publicAddress } from '../server/intake.ts'
import { getSession } from '../web/chatSession.ts'
import { layoutKey, roomLines, withoutSupersededDrafts, type PlanReading, type ReviewPoint, type Workspace } from '../shared.ts'
import { distinctRooms, readyLayouts, verifiedDrawing } from '../server/pdfReview.ts'
import { discuss, drawingReply } from '../server/reviewChat.ts'
import { cropDrawing, renderSheet } from '../server/model/pdfSheet.ts'
import { dimensionsInFeet, distinguishesVariant } from '../server/model/dimensions.ts'

const supabase = process.env.PLANSTEAD_SUPABASE_TESTS === '1'

async function fixture(t: TestContext, remote = supabase) {
  // Mirror the hidden parent of the default ~/.local/share/planstead directory.
  const dir = mkdtempSync(join(tmpdir(), '.planstead-test-'))
  const store = new Store(remote ? undefined : dir, null)
  const accounts = new Set<string>()
  const files = new Set<string>()
  if (remote) {
    assert.ok(store.storage, 'Configure a dedicated Supabase test project')
    const upload = store.storage.put.bind(store.storage)
    store.storage.put = async (path, bytes, type) => {
      await upload(path, bytes, type)
      files.add(path)
    }
  }
  const server = createApp(store).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  t.after(async () => {
    server.close()
    try {
      if (remote) {
        for (const id of accounts) await store.run('DELETE FROM planstead.accounts WHERE id=?', id)
        if (files.size) await store.storage!.remove([...files])
      }
    } finally {
      await store.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
  function browser(prefix = '/api') {
    let cookie = ''
    return async (path: string, body?: unknown, status: number | number[] = 200, method = body ? 'POST' : 'GET') => {
      const pdf = Buffer.isBuffer(body)
      const result = await fetch(origin + prefix + path, {
        headers: { cookie, 'X-Planstead': '1', 'Content-Type': pdf ? 'application/pdf' : 'application/json' },
        method, body: pdf ? new Uint8Array(body) : JSON.stringify(body)
      })
      const value = result.headers.get('set-cookie')
      if (value) cookie = value.split(';')[0]
      if (result.headers.get('content-type')?.startsWith('image/')) {
        assert.equal(result.status, status, path)
        return Buffer.from(await result.arrayBuffer())
      }
      const text = await result.text()
      if (Array.isArray(status)) assert.ok(status.includes(result.status), path + ' ' + result.status)
      else assert.equal(result.status, status, path + ' ' + text.slice(0, 120))
      if (!result.headers.get('content-type')?.includes('application/json')) return text
      const data = JSON.parse(text)
      if (status === 201 && path === '/signup') accounts.add(data.id)
      if (status === 200 && (path === '/demo/start' || path === '/start')) accounts.add(data.account.id)
      return data
    }
  }
  async function builderWithPlans() {
    const client = browser()
    const builder = await client('/signup', account(), 201)
    const site = await client('/communities', { ...community, advisor: 'Sales team' }, 201)
    await store.addSamples(builder.id, site.id, null)
    const workspace: Workspace = await client('/workspace')
    return { client, workspace }
  }
  return { store, browser, builderWithPlans, dir, origin, files }
}

const community = { name: 'Oak Grove', location: 'Tempe, AZ', advisor: 'Jamie', hosted: true,
  faqs: [{ question: 'Is a patio included?', answer: 'A covered patio is standard.' }] }
const account = () => ({ email: randomUUID() + '@example.test', company: 'Example', password: randomUUID() })

test('private Storage retries transient reads and never replays a denied read or a write', async t => {
  const responses = [503, 200, 403, 503]
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response('{}', { status: responses.shift() }))
  const storage = new SupabaseFiles('https://storage.example.test', 'test')
  assert.equal((await storage.read('drawing.jpg')).toString(), '{}')
  assert.equal(fetch.mock.callCount(), 2)
  await assert.rejects(storage.read('denied.jpg'), /403/)
  assert.equal(fetch.mock.callCount(), 3)
  await assert.rejects(storage.put('drawing.jpg', Buffer.from('drawing'), 'image/jpeg'), /503/)
  assert.equal(fetch.mock.callCount(), 4)
})

test('builder sign-in, private intake, revision round, reuse and revocable sharing', async t => {
  const { browser, store, dir, origin } = await fixture(t)
  const owner = browser(), other = browser(), guest = browser()
  const signup = account()
  assert.equal((await fetch(origin + '/api/signup', { method: 'POST' })).status, 403)
  assert.equal((await owner('/session')).signedIn, false)
  await owner('/signup', signup, 201)
  assert.equal((await owner('/session')).signedIn, true)
  await other('/signup', account(), 201)
  await owner('/signup', signup, 409)
  const { id } = await owner('/communities', community, 201)
  const intake = '/communities/' + id + '/sources?name=home.pdf'
  const pdf = Buffer.from('%PDF-1.5\n%local test fixture\n%%EOF')
  const uploads = '/communities/' + id + '/uploads'
  await guest(uploads, { size: pdf.length }, 401)
  await other(uploads, { size: pdf.length }, 404)
  await owner(uploads, { size: 40 * 1024 * 1024 + 1 }, 400)
  const stale = await owner(uploads, { size: pdf.length }, store.storage && process.env.VERCEL ? 409 : 200)
  assert.ok(!stale.uploadUrl, 'A tab without version support must not use a staging slot')
  const request = { size: pdf.length, versioned: true }
  const ticket = await owner(uploads, request)
  const receipt: { uploadId: string; version?: string } = { uploadId: ticket.uploadId }
  if (store.storage) {
    assert.equal(new URL(ticket.uploadUrl).origin, store.storage.origin)
    const tickets = await Promise.all(Array.from({ length: 5 }, () => owner(uploads, request)))
    const paths = new Set(tickets.map(item => new URL(item.uploadUrl).pathname))
    assert.ok(paths.size <= 4, 'Outstanding tickets must target at most four staging paths per builder')
    const uploaded = await fetch(ticket.uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: pdf })
    assert.equal(uploaded.status, 200)
    receipt.version = (await uploaded.json()).version
    assert.ok(receipt.version)
    await owner(intake, { ...receipt, version: randomUUID() }, 404)
    await other(intake, receipt, 404)
    const otherSite = await other('/communities', community, 201)
    await other('/communities/' + otherSite.id + '/sources', receipt, 404)
  } else {
    assert.equal(ticket.uploadUrl, null)
  }
  await other(intake, pdf, 404)
  await owner(intake, Buffer.from('hello'), 400)
  const source = await owner(intake, store.storage ? receipt : pdf, 201)
  if (store.storage) await owner(intake, receipt, 404)
  await owner(intake, pdf, 409)
  assert.equal(await owner('/sources/' + source.id), pdf.toString())
  await other('/sources/' + source.id, undefined, 404)
  const details = { name: 'The Ash', sqft: 2300, beds: 3, baths: 2 }
  writeFileSync(join(dir, 'plan.json'), JSON.stringify(details))
  writeFileSync(join(dir, 'tour.html'), '<html><body>Initial</body></html>')
  for (const image of ['plan.webp','doll.webp']) {
    writeFileSync(join(dir, image), readFileSync(join(root, 'public/images/heights-22.webp')))
  }
  const plan = await stage(store, source.id, dir)
  const route = '/plans/' + plan
  const expectedImage = readFileSync(join(dir, 'plan.webp'))
  assert.deepEqual(await owner(route + '/plan'), expectedImage)
  assert.deepEqual(await owner(route + '/doll'), expectedImage)
  const share = '/communities/' + id + '/share'
  const showroom = '/workspace?view=showroom&community=' + id
  assert.deepEqual((await owner(showroom)).plans, [])
  await other(showroom, undefined, 404)
  await other(route + '/tour', undefined, 404)
  await owner(route + '/download', undefined, 403)
  await owner(share, { ids: [plan] }, 404)
  await owner(route + '/review', { decision: 'changes', feedback: 'Update the porch.' })
  const submitted = await owner(route + '/revision')
  assert.equal(submitted.state, 'submitted')
  assert.equal(submitted.feedback, 'Update the porch.')
  assert.deepEqual(submitted.floors, [])
  writeFileSync(join(dir, 'plan.json'), JSON.stringify({ ...details, replace: plan }))
  writeFileSync(join(dir, 'tour.html'), '<html>Updated</html>')
  assert.equal(await stage(store, source.id, dir), plan)
  const replacement = await owner(route + '/revision')
  assert.equal(replacement.original, submitted.current)
  assert.equal(replacement.state, 'ready')
  assert.equal(await owner(route + '/revision/assets/' + replacement.original + '/tour'), '<html><body>Initial</body></html>')
  await other(route + '/review', { decision: 'approved' }, 404)
  await owner(route + '/review', { decision: 'approved' })
  assert.equal(await owner(route + '/download'), '<html>Updated</html>')
  assert.deepEqual((await owner(showroom)).plans, [{id: plan, ...details, rooms: []}])
  const second = await owner('/communities', { ...community, name: 'South' }, 201)
  await owner('/communities/' + second.id + '/plans', { id: plan })
  assert.equal((await owner('/workspace')).plans[0].communityIds.length, 2)
  const { token } = await owner(share, { ids: [plan] }, 201)
  const link = '/s/' + token
  assert.equal((await guest(link)).name, community.name)
  assert.equal((await guest(link + '/ask', { id: plan, question: 'Is a patio included?' })).text,
    community.faqs[0].answer)
  await owner('/communities/' + id, { ...community, hosted: false }, 200, 'PUT')
  await guest(link, undefined, 404)
  await guest(link + route + '/tour', undefined, 404)
  await owner('/logout', {})
  assert.equal((await owner('/session')).signedIn, false)
  await owner('/workspace', undefined, 401)
  await owner('/login', signup)
  assert.equal((await owner('/workspace')).plans[0].name, 'The Ash')
  assert.equal((await other('/workspace')).plans.length, 0)
})

test('sample sessions can browse tours but cannot manage communities, plans, downloads or hosting', async t => {
  const { browser, store } = await fixture(t)
  const visitor = browser()
  await visitor('/demo/communities', community, 401)
  const sample: Workspace = await visitor('/demo/start', {})
  const current = sample.communities[0]
  const route = '/demo/communities/' + current.id
  const pdf = Buffer.from('%PDF-1.5\n%local test fixture\n%%EOF')
  await visitor('/communities', community, 401)
  await visitor('/communities/' + current.id + '/sources', pdf, 401)
  await visitor('/communities/' + current.id + '/sources', { url: 'https://example.test/' }, 401)
  await visitor('/communities/' + current.id + '/plans', { id: sample.plans[0].id }, 401)
  await visitor('/demo/communities', community, 403)
  await visitor(route, { ...current, hosted: false }, 403, 'PUT')
  await visitor(route + '/uploads', { size: pdf.length }, 403)
  await visitor(route + '/sources', pdf, 403)
  await visitor(route + '/sources', { url: 'https://example.test/project' }, 403)
  await visitor(route + '/plans', { id: sample.plans[0].id }, 403)
  const ids = [sample.plans[0].id]
  await visitor(route + '/share', { ids }, 403)
  await visitor(route + '/widget', { ids, origin: 'https://example.test' }, 403, 'PUT')
  await visitor(route + '/widget', undefined, 403, 'DELETE')
  const plan = '/demo/plans/' + ids[0]
  await visitor(plan + '/download', undefined, 403)
  await visitor(plan + '/review', { decision: 'approved' }, 403)
  await visitor(plan + '/revision', undefined, 403)
  await visitor(plan + '/revision/assets/any/tour', undefined, 403)
  for (const action of ['ask', 'remove', 'generate']) await visitor(plan + '/revision/' + action, {}, 403)
  assert.match(await visitor(plan + '/tour'), /Planstead Heights/)
  assert.deepEqual(await visitor('/demo/start', {}), sample)

  // A sample session created before the restriction can already have its own submissions.
  const source = await saveSource(store, sample.account.id, current.id, { file: pdf, title: 'Earlier plan', links: [] })
  await visitor('/demo/sources/' + source.id, undefined, 403)
  await visitor('/demo/vision/' + source.id, {}, 403)
  await visitor('/demo/vision/' + source.id + '/convert', { index: 0, revision: 1 }, 403)
  await visitor('/demo/vision/' + source.id, { scope: 'submission', revision: 1, notes: 'Test' }, 403, 'PUT')
  await visitor('/demo/designs/' + randomUUID() + '/convert', {}, 403)
  await visitor('/demo/designs/' + randomUUID() + '/floors/1', undefined, 403)
})

test('sample showroom provides a fixed buyer chat per session and a read-only inbox', async t => {
  const { browser, store } = await fixture(t)
  const sample = browser('/api/demo'), other = browser('/api/demo'), buyer = browser()
  const first: Workspace = await sample('/start', {})
  const second: Workspace = await other('/start', {})
  assert.equal(first.communities[0].name, 'Planstead Heights')
  assert.equal(first.communities[0].advisor, 'Demo sales team')
  assert.notEqual(first.account.id, second.account.id)
  assert.equal((await sample('/start', {})).account.id, first.account.id)
  assert.equal(first.plans.length, 7)
  const showroom = await sample('/start?view=showroom', {})
  assert.equal(showroom.plans.length, 7)
  assert.ok(!('leads' in showroom || 'sources' in showroom || 'account' in showroom || 'faqs' in showroom))
  assert.equal((await sample('/start?view=showroom', {})).sampleToken, showroom.sampleToken)
  assert.notEqual((await other('/start?view=showroom', {})).sampleToken, showroom.sampleToken)
  await other('/start?view=showroom&community=' + showroom.id, {}, 404)
  const link = '/s/' + showroom.sampleToken
  assert.equal((await buyer(link)).plans.length, 7)
  const id = first.plans[1].id
  assert.match((await buyer(link + '/ask', { id, question: 'How big is the living room?' })).text, /21′8″/)
  await buyer(link + '/contact', { name: 'Taylor', email: 'guest@example.test', message: 'May I visit?', consent: true }, 201)
  const lead = (await sample('/workspace')).leads[0]
  await sample('/leads/' + lead.id, { status: 'Contacted' }, 403, 'PATCH')
  assert.equal((await sample('/workspace')).leads[0].status, 'New')
  assert.equal((await other('/workspace')).leads.length, 0)

  const source = await saveSource(store, first.account.id, showroom.id, { file: Buffer.from('test'), title: 'Legacy', links: [] })
  const imported = await store.insertPlan(first.account.id, showroom.id, source.id, 'legacy', {
    name: 'Old import', sqft: 1500, beds: 2, baths: 2, rooms: []
  })
  await store.run("UPDATE planstead.plans SET status='approved' WHERE id=?", imported)
  assert.equal((await sample('/start?view=showroom', {})).sampleToken, undefined)
  assert.equal((await buyer(link)).plans.length, 7)
})

test('builder shortlists, after-hours answers and private lead handoff', async t => {
  const { browser, builderWithPlans, store } = await fixture(t)
  const { client: owner, workspace: first } = await builderWithPlans()
  const { client: other, workspace: second } = await builderWithPlans()
  const buyer = browser()
  const [a, b, c] = first.plans
  const url = '/communities/' + first.communities[0].id + '/share'
  const ids = [b.id, a.id]
  await other(url, { ids }, 404)
  await owner(url, { ids: [second.plans[0].id] }, 404)
  const link = '/s/' + (await owner(url, { ids, advisor: 'Alex' }, 201)).token
  assert.deepEqual((await buyer(link)).plans.map((p: { id: string }) => p.id), ids)
  await buyer(link + '/plans/' + c.id + '/tour', undefined, 404)
  await buyer(link + '/plans/' + b.id + '/download', undefined, 403)
  assert.match(await buyer(link + '/plans/' + b.id + '/tour'), /Planstead Heights · Tower A · Flats 2/)
  assert.match((await buyer(link + '/ask', { id: b.id, question: 'How big is the living room?' })).text, /21′8″/)
  const [flat5, flat6] = first.plans.slice(3, 5)
  const pair = '/s/' + (await owner(url, { ids: [flat6.id, flat5.id] }, 201)).token
  const comparison = await buyer(pair + '/ask', { id: flat5.id, question: 'What do I get for 112 extra sq ft?' })
  assert.match(comparison.text, /112.*1,568.*82.*30.*Bedroom 3/)
  assert.equal((await buyer(pair + '/ask', { id: flat5.id, question: 'How much bigger is Flat 6?' })).text, comparison.text)
  assert.equal((await buyer(pair + '/ask', { id: flat5.id, question: 'Does my contract cover the kitchen fittings?' })).engine, 'sales')
  assert.match((await buyer(pair + '/ask', { id: flat6.id, question: 'Is the kitchen included?' })).source, /29/)
  assert.equal((await buyer(link + '/ask', { id: a.id, question: 'What is the price?' })).source, null)
  await buyer(link + '/ask', { id: c.id, question: 'Which way does it face?' }, 404)
  await store.run('UPDATE planstead.usage SET answers=500 WHERE community_id=?', first.communities[0].id)
  assert.equal((await buyer(link + '/ask', { id: b.id, question: 'How big is the kitchen?' })).source, null)
  const lead = { name: 'Taylor', email: 'taylor@example.test', message: 'May I visit?', consent: true }
  await buyer(link + '/contact', { ...lead, consent: false }, 400)
  await buyer(link + '/contact', lead, 201)
  await buyer(link + '/contact', lead, 201)
  await buyer(link + '/contact', { ...lead, message: 'Is Monday open?' }, 201)
  const { leads } = await owner('/workspace') as Workspace
  assert.equal(leads.length, 1)
  assert.equal(leads[0].advisor, 'Alex')
  assert.deepEqual(leads[0].plans, [b.name, a.name])
  assert.equal(leads[0].message, 'May I visit?\nIs Monday open?')
  assert.equal((await other('/workspace')).leads.length, 0)
  assert.ok(!JSON.stringify(await buyer(link)).includes(lead.email))
  await other('/leads/' + leads[0].id, { status: 'Contacted' }, 404, 'PATCH')
  await owner('/leads/' + leads[0].id, { status: 'Contacted' }, 200, 'PATCH')
  assert.deepEqual((await owner('/workspace')).leads, [{ ...leads[0], status: 'Contacted' }])

  const callback = { ...lead, message: 'Is Monday open?', phone: '555-0123' }
  await buyer(link + '/contact', callback, 201)
  const updated = (await owner('/workspace')).leads[0]
  assert.equal(updated.phone, callback.phone)
  assert.equal(updated.message, leads[0].message)
  assert.equal(updated.status, 'New')
  await owner('/leads/' + updated.id, { status: 'Contacted' }, 200, 'PATCH')
  await buyer(link + '/contact', callback, 201)
  await buyer(link + '/contact', { ...callback, phone: '' }, 201)
  assert.deepEqual((await owner('/workspace')).leads, [{ ...updated, status: 'Contacted' }])
  await buyer(link + '/contact', { ...callback, phone: '555-0124' }, 201)
  assert.equal((await owner('/workspace')).leads[0].phone, '555-0124')

  // Direct contact shares the tab's visitor credential without attaching chat history.
  const tab = getSession(pair)
  await buyer(pair + '/contact', { ...lead, visitor: tab.visitor }, 201)
  await buyer(pair + '/ask', { id: flat5.id, session: tab, question: 'Can I visit?' })
  await buyer(pair + '/contact', { ...lead, session: tab }, 201)
  const next = getSession(pair, true)
  assert.notEqual(next.conversationId, tab.conversationId)
  assert.equal(next.visitor, tab.visitor)
  assert.deepEqual(await buyer(pair + '/history', next), [])
  await buyer(pair + '/ask', { id: flat6.id, session: next, question: 'Can I visit this one?' })
  await buyer(pair + '/contact', { ...lead, session: next, message: 'And this one?' }, 201)
  const workspace = await owner('/workspace') as Workspace
  assert.equal(workspace.leads.length, 2)
  const inquiry = workspace.leads.find(item => item.id !== leads[0].id)!
  assert.equal(inquiry.message, 'May I visit?\nAnd this one?')
  for (const chat of [tab, next]) {
    assert.equal(workspace.conversations.find(item => item.id === chat.conversationId)?.leadId, inquiry.id)
  }

  // Another browser can submit the same address without learning whether it was used.
  const otherBuyer = browser()
  const request = { ...lead, message: 'Change the appointment', phone: '555-0100', planId: a.id }
  assert.deepEqual(await otherBuyer(link + '/contact', request, 201), { ok: true })
  await otherBuyer(link + '/contact', request, 201)
  const after = await owner('/workspace') as Workspace
  assert.equal(after.leads.length, 3)
  assert.deepEqual(after.leads.filter(item => item.phone !== request.phone), workspace.leads)
  assert.deepEqual(after.leads.find(item => item.phone === request.phone)?.plans, [a.name])
})

test('saved links accept follow-ups to legacy inquiries without claiming their history', async t => {
  const { browser, builderWithPlans, store } = await fixture(t)
  const { client: owner, workspace } = await builderWithPlans()
  const route = '/communities/' + workspace.communities[0].id + '/share'
  const { token } = await owner(route, { ids: [workspace.plans[0].id] }, 201)
  const id = randomUUID()
  const lead = { name: 'Taylor', email: 'taylor@example.test', message: 'Can I visit?', consent: true }
  await store.run(`INSERT INTO planstead.leads(id,token,name,email,phone,message,created_at)
                   VALUES(?,?,?,?,?,?,?)`, id, token, lead.name, lead.email, '', 'Original', Date.now())
  const buyer = browser()
  const link = '/s/' + token + '/contact'
  await buyer(link, lead, 201)
  await buyer(link, { ...lead, phone: '555-0123' }, 201)
  const { leads } = await owner('/workspace') as Workspace
  assert.equal(leads.length, 2)
  assert.equal(leads.find(item => item.id === id)?.message, 'Original')
  assert.equal(leads.find(item => item.id !== id)?.phone, '555-0123')
})

test('existing sample QR codes keep their plans and custom contacts through the rename', async t => {
  const { browser, store, dir } = await fixture(t, false)
  const sample = browser('/api/demo')
  const buyer = browser()
  const { communities, plans } = await sample('/start', {}) as Workspace
  const ids = [plans[0].id]
  const original = token(), custom = token()
  for (const [key, advisor] of [[original, 'Palma sales team'], [custom, 'Jamie']]) {
    await store.run('INSERT INTO planstead.shortlists VALUES(?,?,?,?,?)', key, communities[0].id, advisor, JSON.stringify(ids), Date.now())
  }
  const builder = browser()
  await builder('/signup', { ...account(), company: 'Myscape' }, 201)
  await builder('/communities', { ...community, name: 'Myscape Palma' }, 201)
  store.sqlite!.exec(`
    UPDATE accounts SET company='Myscape' WHERE email IS NULL;
    UPDATE communities SET name='Myscape Palma',advisor='Palma sales team'
      WHERE account_id IN (SELECT id FROM accounts WHERE email IS NULL);
    UPDATE plans SET asset='palma-22' WHERE asset='heights-22';
    PRAGMA user_version=0;
  `)
  const upgraded = new Store(dir)
  await upgraded.close()

  const link = '/s/' + original
  const saved = await buyer(link)
  assert.equal(saved.name, 'Planstead Heights')
  assert.equal(saved.company, 'Planstead demo')
  assert.equal(saved.advisor, 'Demo sales team')
  assert.equal((await buyer('/s/' + custom)).advisor, 'Jamie')
  assert.match(await buyer(link + '/plans/' + ids[0] + '/tour'), /Planstead Heights · Tower A · Flat 1/)
  assert.equal((await sample('/workspace')).communities[0].advisor, saved.advisor)
  const real = await builder('/workspace')
  assert.equal(real.account.company, 'Myscape')
  assert.equal(real.communities[0].name, 'Myscape Palma')
})

test('single-page brochure discovery keeps PDF queries and blocks nonpublic destinations', () => {
  for (const url of ['http://home.example', 'https://127.0.0.1','file:///folder','https://[::1]']) {
    assert.throws(() => projectUrl(url))
  }
  for (const addr of ['127.0.0.1','192.168.2.4','::ffff:127.0.0.1','169.254.169.254','::1','fc00::1']) {
    assert.equal(publicAddress(addr), false)
  }
  const links = discoverLinks('<a href="homes.PDF?v=5">Plan</a><a href="/visit">Visit</a><a href="homes.PDF?v=5">Alt</a>',
    new URL('https://example.test/oak/'))
  assert.deepEqual(links, ['https://example.test/oak/homes.PDF?v=5'])
})

const aspen = 'https://www.pulte.com/homes/michigan/detroit/lyon-township/aspen-ridge-211406'
const newberry = {
  name: 'Newberry', url: aspen + '/newberry-699250', area: '2,391+', beds: '3-4', baths: '2.5', garage: '2-3'
}

test('Pulte import keeps distinct community designs and only the base drawing pair', () => {
  function card(href: string) {
    const specs = [['Sq. Ft.', '2,391+'], ['Beds', '3-4'], ['Baths', '2.5'], ['Car Garage', '2-3']]
    return `<div class="PlanGridCard__content">
      <h2 class="PlanGridCard__plan-name"><a href="${href}">Newberry</a></h2>
      ${specs.map(([key, value], index) => `<div class="PlanGridCard__specs">
        <span class="${index ? 'PlanGridCard' : 'GridCard'}__spec-name">${key}</span>
        <span class="PlanGridCard__spec-value">${value}</span></div>`).join('')}
      </div>`
  }
  const page = parse(card(newberry.url) + card(newberry.url + '/?lot=1') +
    card(aspen + '/nested/home-9') + card('https://example.test/design-1'))
  assert.deepEqual(listings(page, new URL(aspen)), [newberry])
  assert.deepEqual(listings(page, new URL(aspen.replace('www.pulte.com', 'example.test'))), [])

  const cdn = 'https://pultegroup.cdn.picturepark.com/v/'
  const group = (index: number, first: string) => `<div class="bed-bath-container" data-index="${index}">
    <img alt="Second Floor" data-name="${cdn}two/"><img alt="First Floor" data-name="${first}">
    </div>`
  assert.deepEqual(drawingUrls(parse(group(1, cdn + 'optional/') + group(0, 'https://example.test/v/one/'))), [])
  assert.deepEqual(drawingUrls(parse(group(0, cdn + 'one/'))).map(u => u.href), [cdn + 'one/', cdn + 'two/'])
})

test('a retry recovers private sheets and never enables 3D based on the design name alone', async t => {
  const { browser, store } = await fixture(t)
  const owner = browser(), other = browser()
  const builder = await owner('/signup', account(), 201)
  await other('/signup', account(), 201)
  const { id } = await owner('/communities', community, 201)
  const save = (sheets: Buffer[]) => saveSource(store, builder.id, id, {
    file: null, links: [], title: aspen, designs: [{ listing: newberry, sheets }]
  })
  const source = await save([])
  const design = (await owner('/workspace')).sources[0].designs[0]
  const path = '/designs/' + design.id
  assert.equal(design.hasDrawings, false)
  await owner(path + '/floors/1', undefined, 404)
  const sheets = [Buffer.from('first'), Buffer.from('second')]
  assert.equal((await save(sheets)).id, source.id)
  await save([])
  const { sources } = await owner('/workspace') as Workspace
  assert.equal(sources.length, 1)
  assert.deepEqual(sources[0].designs, [{ ...design, hasDrawings: true, convertible: false }])
  for (const n of [1, 2]) {
    assert.deepEqual(await owner(path + '/floors/' + n), sheets[n - 1])
    await other(path + '/floors/' + n, undefined, 404)
  }
  await owner(path + '/convert', {}, 409)
  await other(path + '/convert', {}, 404)
  await browser()(path + '/convert', {}, 401)
  assert.deepEqual((await other('/workspace')).sources, [])
})

const session = () => ({ visitor: randomUUID(), conversationId: randomUUID() })
const reading: PlanReading = {
  summary: 'Private raw draft',
  levels: [{ name: 'First floor', reference: 'Page 1', rooms: [{ label: 'Den', value: '10 by 12 ft' }],
    layout: 'Check the hall.', openings: 'Possible windows to the north.' }],
  checks: ['Private uncertainty']
}

test('PDF drafts require review, exact plan assignment, approval and the source community', async t => {
  const { store, browser, dir } = await fixture(t)
  const owner = browser(), other = browser(), buyer = browser()
  await owner('/signup', account(), 201)
  await other('/signup', account(), 201)
  const { id } = await owner('/communities', community, 201)
  const rootPath = '/communities/' + id
  const pdf = Buffer.from('%PDF-1.7\n%test\n%%EOF')
  const source = await owner(rootPath + '/sources', pdf, 201)
  const review = '/vision/' + source.id
  await owner(review, {}, 503)
  const prompts: string[] = []
  const verified = 'The private den has two north-facing windows.'
  let reads = 0
  store.gemini = {
    model: 'test-reader',
    async generate({ files, text }) {
      if (files.length) {
        reads++
        assert.equal(files[0].mimeType, 'application/pdf')
        assert.deepEqual(Buffer.from(files[0].bytes), pdf)
        return reading
      }
      prompts.push(text)
      const index = JSON.parse(text).facts.findIndex((f: {text: string}) => f.text === verified)
      return { facts: index >= 0 ? [index] : [] }
    }
  }
  await other(review, {}, 404)
  await buyer(review, {}, 401)
  const draft = await owner(review, {})
  assert.deepEqual(draft.analysis, reading)
  assert.deepEqual((await owner(review, {})).notes, {})
  assert.equal(reads, 1)
  for (const image of ['plan.webp','doll.webp']) {
    writeFileSync(join(dir, image), readFileSync(join(root, 'public/images/heights-22.webp')))
  }
  writeFileSync(join(dir, 'tour.html'), '<html><body>Tour</body></html>')
  function stagePlan(name: string) {
    writeFileSync(join(dir, 'plan.json'), JSON.stringify({ name, sqft: 2050, beds: 3, baths: 2 }))
    return stage(store, source.id, dir)
  }
  const plan = await stagePlan('The Ash'), sibling = await stagePlan('The Oak')
  const edit = { notes: verified, scope: plan, revision: draft.revision }
  await other(review, edit, 404, 'PUT')
  await owner(review, { ...edit, scope: randomUUID() }, 404, 'PUT')
  const approved = await owner(review, edit, 200, 'PUT')
  await owner(review, edit, 409, 'PUT')
  await owner(rootPath + '/share', { ids: [plan] }, 404)
  for (const id of [plan, sibling]) await owner('/plans/' + id + '/review', { decision: 'approved' })
  const key = (await owner(rootPath + '/share', { ids: [plan, sibling] }, 201)).token
  const link = '/s/' + key
  const question = 'What can you tell me about the den?'
  const ask = (key: string, id: string) => buyer('/s/' + key + '/ask', { id, question })
  assert.doesNotMatch(JSON.stringify(await buyer(link)), /draft|uncertainty|north-facing/)
  assert.equal((await ask(key, sibling)).source, null)
  assert.ok(!prompts[0].includes(verified))
  const reply = await ask(key, plan)
  assert.equal(reply.engine, 'gemini')
  assert.equal(reply.text, verified)
  assert.match(reply.source, /approved drawing notes/)
  const next = (await owner('/communities', { ...community, name: 'Other' }, 201)).id
  await owner('/communities/' + next + '/plans', { id: plan })
  const reused = await owner('/communities/' + next + '/share', { ids: [plan] }, 201)
  assert.equal((await ask(reused.token, plan)).source, null)
  await owner(review, { ...edit, notes: '', revision: approved.revision }, 200, 'PUT')
  assert.equal((await ask(key, plan)).source, null)
  assert.ok(prompts.every(text => !/Private raw|uncertainty/.test(text)))
})

// Two adjacent drawings, each with a heavy exterior, a partition and a
// walkable opening. Render real PDF bytes through the production WASM path.
function layoutPdf() {
  // The right wall changes width halfway across the left wall's doorway.
  const content = [20, 340].map(left =>
    `5 w ${left} 130 m ${left} 50 l ${left + 185} 50 l ${left + 185} 150 l ` +
    `${left + 210} 150 l ${left + 210} 250 l ${left} 250 l ${left} 170 l S ` +
    `${left + 105} 50 m ${left + 105} 130 l S ` +
    `${left + 105} 170 m ${left + 105} 250 l S\n`).join('')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 300] /Resources << >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`
  ]
  let pdf = '%PDF-1.4\n'
  let table = 'xref\n0 5\n0000000000 65535 f \n'
  objects.forEach((object, i) => {
    table += String(pdf.length).padStart(10, '0') + ' 00000 n \n'
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
  })
  return Buffer.from(pdf + table + 'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF')
}

const layouts: PlanReading = {
  summary: 'Two variations', checks: [],
  levels: ['West', 'East'].map(name => ({
    name, reference: 'Page 1', layout: 'Two connected rooms.', openings: 'Central doorway',
    rooms: [{ label: 'Living room', value: "10' x 19'6\"" }, { label: 'Bedroom', value: "10' x 19'6\"" }]
  }))
}

test('PDF measurements share explicit units across axes and retain alternate widths', () => {
  for (const size of ['10 by 12 ft', '10 ft × 12 ft', '10′ × 12′', '10\'-0" x 12\'0"']) {
    assert.deepEqual(dimensionsInFeet(size), [[10], [12]])
  }
  assert.deepEqual(dimensionsInFeet('6′6″/4′3″ × 21′5″'), [[6.5, 4.25], [21 + 5 / 12]])
  assert.deepEqual(dimensionsInFeet('6′6 / 4 × 21′5″'), [[6.5, 4], [21 + 5 / 12]])
  assert.deepEqual(dimensionsInFeet('6′3 / 4 × 21′5″'), [[6.25, 4], [21 + 5 / 12]])
  assert.ok(distinguishesVariant('6′6 / 4 × 21′5″', '6.5/4 by 21 ft 5 in', '6.5/4 by 18 ft 5 in'))
  for (const size of ['3500 x 4200 mm', '3.5 m × 4.2 m']) {
    const [width, depth] = dimensionsInFeet(size)!
    assert.ok(Math.abs(width[0] - 3.5 / .3048) < .0001)
    assert.ok(Math.abs(depth[0] - 4.2 / .3048) < .0001)
  }
  assert.equal(dimensionsInFeet('10 x 12'), undefined)
  assert.equal(dimensionsInFeet('3 x 4 m approx'), undefined)
})

test('fractional inches disambiguate variants without splitting an axis', () => {
  for (const size of [
    '10′ 5 1/2″ × 12′', '10′-5-1/2″ × 12′', '10′5½″ × 12′', '10 ft 5 1/2 inches by 12 ft',
    '10′ 5 1/2 × 12′', '10′5½ x 12′', '10 ft 5 1/2 in. x 12 ft'
  ]) {
    assert.ok(distinguishesVariant(size, '10′5.5″ × 12′', '10′5¼″ × 12′'))
    assert.ok(!distinguishesVariant(size, size, '10′5.5″ × 12′'))
  }
  assert.deepEqual(dimensionsInFeet('6′ 1/2″/4′3″ × 21′5″'), [[6 + .5 / 12, 4.25], [21 + 5 / 12]])
  assert.ok(distinguishesVariant('6′ 1 ⁄ 2 × 12′', '6′ 1/2″ × 12′', '6′ 3 ⁄ 4 × 12′'))
  assert.equal(dimensionsInFeet('10′ 5 1/0″ × 12′'), undefined)
})

test('same-title variants require a distinct measurement after normalizing units', () => {
  const size = '10 ft × 12 ft'
  assert.ok(distinguishesVariant(size, '10′ × 12′', '10 by 14 ft'))
  assert.ok(!distinguishesVariant(size, size, '10′ × 12′'))
  assert.ok(!distinguishesVariant(size, size, 'unknown 10'))
  assert.ok(!distinguishesVariant(size, '10 by 14 ft', size))
  assert.ok(distinguishesVariant('6′6″/4′3″ × 21′5″', '6.5/4.25 by 21 ft 5 in', '6.5/4.25 by 18 ft 5 in'))
})

test('restoring rooms keeps the corrected size in both the model and buyer notes', () => {
  const drawing = layouts.levels[0]
  const [living, bedroom] = roomLines(drawing)
  const correction = living.replace("10'", "12'")
  const combined = [correction, 'Entry faces west.', living, bedroom].join('\n')
  assert.equal(withoutSupersededDrafts(drawing, combined), [correction, 'Entry faces west.', bedroom].join('\n'))
  assert.deepEqual(verifiedDrawing(drawing, combined).rooms.map(r => r.value), ["12' x 19'6\"", "10' x 19'6\""])
})

test('repeated room names keep their own measurements, even if one row was removed', () => {
  const drawing = { ...layouts.levels[0], rooms: [
    { label: 'Bedroom', value: '10 by 12 ft' }, { label: 'Bedroom', value: '11 by 14 ft' }
  ] }
  const [one, two] = roomLines(drawing)
  const rooms = distinctRooms(drawing.rooms)
  assert.deepEqual(rooms.map(r => r.label), ['Bedroom (1)', 'Bedroom (2)'])
  assert.deepEqual(verifiedDrawing(drawing, [one, two].join('\n')).rooms, rooms)
  assert.deepEqual(verifiedDrawing(drawing, two).rooms.map(r => r.value), ['', '11 by 14 ft'])
  const numbered = { ...drawing, rooms }
  const corrected = roomLines(numbered)[1].replace('14 ft', '15 ft')
  assert.deepEqual(verifiedDrawing(numbered, corrected).rooms.map(r => r.value), ['', '11 by 15 ft'])
})

test('only unique, unmodified room selections recover an earlier PDF approval', async () => {
  const [west, east] = layouts.levels
  const saved = roomLines(east).join('\n')
  const ready = (submission: string) => readyLayouts(layouts, { submission }, 17)
  assert.deepEqual(ready(saved), [{ index: 1, revision: 17, name: east.name, reference: east.reference }])
  assert.deepEqual(ready(saved + '\n' + roomLines(west)[0]), [])
  assert.deepEqual(ready(saved + ' internal comment'), [])
  assert.deepEqual(readyLayouts({ ...layouts, levels: [east, east] }, { submission: saved }, 17), [])
  await assert.rejects(renderSheet(layoutPdf(), 'Page 2'), /page reference/)
  await assert.rejects(renderSheet(Buffer.from('%PDF-1.3\n%%EOF'), 'Page 1'), /unlocked PDF/)
})

test('a selected PDF layout creates one private preview and requires separate tour approval', async t => {
  const { store, browser } = await fixture(t)
  const owner = browser(), other = browser(), buyer = browser()
  const builder = await owner('/signup', account(), 201)
  await other('/signup', account(), 201)
  const { id } = await owner('/communities', community, 201)
  const path = '/communities/' + id
  const source = await owner(path + '/sources', layoutPdf(), 201)
  const review = '/vision/' + source.id
  const convert = review + '/convert'
  const [west, east] = layouts.levels
  let selectedSize = "9' x 19'6\""
  let courtyard = true
  let traced = 0
  store.gemini = {
    model: 'test-reader',
    async generate({ files, text, maxTokens }) {
      if (files[0]?.mimeType === 'application/pdf') return layouts
      assert.equal(files[0].mimeType, 'image/jpeg')
      assert.equal(JSON.parse(text).name, west.name)
      assert.doesNotMatch(text, /East/)
      if (maxTokens === 2048) return {
        match: true, multipleMatches: true, distinguishingRoom: 1, selectedSize,
        alternativeSize: "8' x 19'6\"", variant: 'Type A',
        box_2d: [150, 25, 850, 395], otherUnit_box_2d: [150, 555, 850, 930],
        sqft: 420, schedule: { carpet: 390, external: 20, balcony: 0, common: 10 }
      }
      traced++
      return {
        widthFeet: 21, courtyard, entry: [500, 23], furniture: [],
        points: [{ room: 1, point: [250, 250] }, { room: 2, point: [250, 750] }]
      }
    }
  }
  const draft = await owner(review, {})
  const edit = { scope: layoutKey(0), revision: draft.revision, notes: roomLines(west).join('\n') }
  await owner(convert, { index: 0, revision: draft.revision }, 409)
  await owner(review, { ...edit, notes: roomLines(east)[0] }, 400, 'PUT')
  const { revision } = await owner(review, edit, 200, 'PUT')
  const job = { index: 0, revision }
  await buyer(convert, job, 401)
  await other(convert, job, 404)
  await owner(convert, { index: 1, revision }, 409)
  await owner(convert, { ...job, revision: draft.revision }, 409)
  await owner(convert, job, 422)
  assert.equal(traced, 0)
  const before: Workspace = await owner('/workspace')
  assert.equal(before.plans.length, 0)
  assert.deepEqual(before.reviews[0].ready, [{ ...job, name: west.name, reference: west.reference }])

  selectedSize = '10 by 19.5 ft'
  assert.match((await owner(convert, job, 422)).error, /courtyard/)
  assert.equal((await owner('/workspace')).plans.length, 0)
  courtyard = false
  const [first, second] = await Promise.all([owner(convert, job), owner(convert, job)])
  assert.equal(first.id, second.id)
  assert.equal((await owner(convert, job)).id, first.id)
  assert.equal(traced, 2)
  const after: Workspace = await owner('/workspace')
  assert.deepEqual(after.reviews[0].ready, [])
  assert.equal(after.plans.length, 1)
  const [plan] = after.plans
  assert.equal(plan.status, 'preview')
  assert.equal(plan.drawingNotes, edit.notes)
  assert.equal(plan.name, west.name)
  assert.equal(plan.areas?.carpet, 390)
  assert.equal(plan.beds, 1)
  const converted = await owner(review, {})
  const modeled = { scope: plan.id, revision: converted.revision, notes: edit.notes }
  await owner(review, { ...modeled, notes: edit.notes.replace('10\'', '13\'') }, 409, 'PUT')
  await owner(review, { ...modeled, notes: '' }, 409, 'PUT')
  const extra = await owner(review, { ...modeled, notes: edit.notes + '  \nThe entry faces west.' }, 200, 'PUT')
  assert.ok(extra.notes[plan.id].endsWith('The entry faces west.'))
  await owner(review, { ...modeled, revision: extra.revision }, 200, 'PUT')
  const route = '/plans/' + plan.id
  await other(route + '/tour', undefined, 404)
  const preview = await owner(route + '/tour')
  assert.doesNotMatch(preview, /<script[^>]*\ssrc=|<img[^>]*src="https?:/)
  const model: Home = JSON.parse(preview.match(/<script id="data" type="application\/json">(.*?)<\/script>/)[1])
  assert.equal(model.floors.length, 1)
  const [floor] = model.floors
  assert.equal(floor.stairs, undefined)
  assert.deepEqual(floor.entrance?.inward, [1, 0])
  assert.equal(floor.openings.filter(o => o[0] === 'entry').length, 1)
  const entry = floor.openings[floor.entrance!.opening]
  const seam = floor.slabs[0][3]
  assert.ok(entry[2] < seam && entry[4] > seam)
  assert.equal(floor.rooms.length, 2)
  assert.equal(floor.routes.length, 1)
  assert.ok(floor.routes[0].length > 2)
  for (const p of floor.routes[0]) assert.ok(walkTest(floor, true)(...p))
  for (const name of ['plan', 'doll']) assert.equal((await owner(route + '/' + name)).toString('ascii', 8, 12), 'WEBP')
  const widget = { ids: [plan.id], origin: 'https://example.test' }
  await owner(route + '/download', undefined, 403)
  await owner(path + '/share', { ids: widget.ids }, 404)
  await owner(path + '/widget', widget, 404, 'PUT')
  const sharp = (await import('sharp')).default
  const image = await renderSheet(layoutPdf(), west.reference)
  const crop = await cropDrawing(image, [150, 25, 850, 395])
  const expected = await sharp(crop).resize({ width: 1100, withoutEnlargement: true }).jpeg().toBuffer()
  const comparison = 'The drawing notes a central doorway. The preview shows a sliding glass door.'
  store.gemini = {
    model: 'review-test',
    async generate({ text, files }) {
      assert.equal(files.length, 1)
      assert.ok(expected.equals(files[0].bytes))
      assert.doesNotMatch(text, /East/)
      const { openingNotes, message } = JSON.parse(text)
      assert.equal(openingNotes, west.openings)
      if (message.startsWith('Compare')) return { reply: comparison, suggestions: [] }
      if (message === 'What is it made of?') return { reply: 'It is glass.', suggestions: [] }
      if (message === 'What is in the center of the drawing?') {
        return { reply: 'The drawing shows a doorway. It is glass.', suggestions: [] }
      }
      return { reply: 'The drawing shows sliding glass doors at this opening.', suggestions: [] }
    }
  }
  const chat = await owner(route + '/revision/ask', { version: 0, message: 'What does the drawing show?' })
  assert.equal(chat.turns[0].reference, west.reference)
  assert.ok(chat.turns[0].reply.includes(west.openings))
  assert.doesNotMatch(chat.turns[0].reply, /glass|sliding/i)
  assert.match(chat.turns[0].reply, /material/i)
  assert.deepEqual(chat.changes, [])
  const followUp = await owner(route + '/revision/ask', {
    version: chat.version, message: 'What is it made of?'
  })
  assert.equal(followUp.turns.at(-1).reference, west.reference)
  assert.ok(followUp.turns.at(-1).reply.includes(west.openings))
  assert.doesNotMatch(followUp.turns.at(-1).reply, /glass/i)
  const center = await owner(route + '/revision/ask', {
    version: followUp.version, message: 'What is in the center of the drawing?'
  })
  assert.match(center.turns.at(-1).reply, /The drawing shows a doorway\./)
  assert.doesNotMatch(center.turns.at(-1).reply, /glass/i)
  assert.ok(center.turns.at(-1).reply.includes(west.openings))
  const compared = await owner(route + '/revision/ask', {
    version: center.version, message: 'Compare the door in the PDF and the preview.'
  })
  assert.equal(compared.turns.at(-1).reply, comparison)

  // Older plans link the approved reading to the tour but have no saved crop.
  // If a fresh isolation fails, never attach an uncertain image to the reply.
  const legacy: PlanReading = converted.analysis
  assert.equal(legacy.levels[0].planId, plan.id)
  delete legacy.levels[0].crop
  legacy.levels[1].openings = 'An unrelated window'
  await store.run('UPDATE planstead.plan_reviews SET analysis=? WHERE target=?', JSON.stringify(legacy), source.id)
  store.gemini = {
    model: 'review-test',
    async generate({ text, files }) {
      const context = JSON.parse(text)
      if (context.name) return { match: false }
      assert.equal(files.length, 0)
      assert.doesNotMatch(text, /An unrelated window/)
      if (context.message.includes('window')) return { reply: 'The preview has a Sit Out window.', suggestions: [] }
      if (context.applied) return { reply: 'Both the drawing and the revised preview show a glass door.', suggestions: [] }
      return { reply: 'The saved notes say ' + context.openingNotes + '.', suggestions: [] }
    }
  }
  const legacyFollowUp = await owner(route + '/revision/ask', {
    version: compared.version, message: 'What is it made of?'
  })
  assert.equal(legacyFollowUp.turns.at(-1).reference, west.reference)
  assert.ok(legacyFollowUp.turns.at(-1).reply.includes(west.openings))
  assert.deepEqual(legacyFollowUp.changes, [])
  const original = { ...reviewHome(), info: model.info }
  const applied = propose(original, undefined, { kind: 'glass', target: 1, other: 2, position: 500 })
  const revised = applyEdits(original, [applied])
  const compare = (message: string, point?: ReviewPoint) =>
    discuss(store, builder.id, plan.id, revised, [], [applied], { message, point }, true)
  const comparisonAnswer = await compare('What does the drawing say about the opening between Sit Out and Dining, ' +
    'and how is the revised preview different? Is glass shown in the drawing or only a preview choice?')
  assert.equal(comparisonAnswer.turn.reference, west.reference)
  assert.ok(comparisonAnswer.turn.reply.includes(west.openings))
  assert.ok(comparisonAnswer.turn.reply.includes(applied.label), comparisonAnswer.turn.reply)
  assert.match(comparisonAnswer.turn.reply, /chose|choice/i)
  assert.doesNotMatch(comparisonAnswer.turn.reply, /please confirm|both the drawing/i)
  assert.deepEqual(comparisonAnswer.edits, [applied])
  const pinnedQuestion = 'Is this glass door in the drawing or the revised preview?'
  const atDivider = await compare(pinnedQuestion, { level: 0, room: 0, pin: [10, 6] })
  assert.ok(atDivider.turn.reply.includes(applied.label))
  for (const opening of ['the Sit Out window in this preview', 'this window in Sit-Out in the preview']) {
    const windowQuestion = await compare('Does the drawing specify glass for ' + opening + '?',
      { level: 0, room: 0, pin: [10, 6] })
    assert.equal(windowQuestion.turn.reply, 'The preview has a Sit Out window.')
  }
  const elsewhere = await compare(pinnedQuestion, { level: 0, room: 1, pin: [19.8, 7] })
  assert.doesNotMatch(elsewhere.turn.reply, /glass|please confirm/i)
  await owner(route + '/review', { decision: 'approved', version: legacyFollowUp.version })
  const approved = await owner(review, {})
  await owner(review, { ...modeled, revision: approved.revision, notes: roomLines(west)[0] }, 409, 'PUT')
  assert.equal(await owner(route + '/download'), preview)
  assert.deepEqual((await owner(path + '/widget', widget, 200, 'PUT')).ids, widget.ids)
})

test('door comparisons keep preview details and check shared material claims against the drawing', () => {
  const notes = 'Central doorway'
  const question = 'Compare the door in the PDF and the preview.'
  for (const reply of [
    'The PDF notes a central doorway and the preview shows a sliding glass door.',
    'The preview shows a sliding glass door but the drawing only marks a central doorway.',
    'The drawing notes a doorway. The preview shows a slider. It is glass.'
  ]) assert.equal(drawingReply(question, reply, notes), reply)
  const tours = 'The revised preview has a solid partition. The original has a glass door.'
  assert.equal(drawingReply('Compare the original and revised doors.', tours, notes), tours)

  for (const reply of [
    'Both the PDF and the preview show a glass door.',
    'The PDF and the current preview both show a glass door.',
    'The preview and the PDF notes both show a glass door.',
    'The preview has a doorway. The original shows a glass door.'
  ]) {
    const grounded = drawingReply(question, reply, notes)
    assert.ok(grounded.includes(notes), grounded)
    assert.doesNotMatch(grounded, /glass/i)
  }
  const mixed = 'In the drawing, the door is glass, while the preview shows a doorway.'
  const grounded = drawingReply('What does the preview show at this door?', mixed, notes)
  assert.ok(grounded.includes(notes))
  assert.doesNotMatch(grounded, /glass/i)
  assert.match(grounded, /The preview shows a doorway\./)
  const entry = 'The main entry opens into the hall.'
  const sequence = 'The preview has a doorway. The drawing shows a glass door. It opens onto the balcony. ' +
    'Its frame is wide. The preview also has a window.'
  const corrected = drawingReply(question, sequence, entry)
  assert.doesNotMatch(corrected, /glass|balcony|frame/i)
  assert.ok(corrected.includes(entry))
  assert.match(corrected, /The preview has a doorway\./)
  assert.match(corrected, /The preview also has a window\./)
  const dependent = drawingReply(question,
    'The preview has an entry. The PDF shows a glass kitchen door. That doorway is wider in the preview.', entry)
  assert.doesNotMatch(dependent, /glass|wider/i)
  assert.ok(dependent.includes('The preview has an entry.'))
  for (const comparison of [
    'This opening between Dining and Sit Out has the same glass finish in the preview.',
    'This opening between Dining and Sit Out has a matching material in the preview.',
    'The preview also uses that wood.',
    'The preview uses this material.',
    'The preview has its finish.',
    'The preview uses the same finish.'
  ]) {
    const grounded = drawingReply(question, 'The PDF shows a wooden door. ' + comparison, entry, true)
    assert.equal(grounded, 'The saved opening notes say “' + entry + '”')
  }
  for (const observation of [
    'The preview also has a glass slider.',
    'The preview has a glass slider too.',
    'The preview has a glass slider as well.'
  ]) {
    const grounded = drawingReply(question, 'The PDF shows a wooden door. ' + observation, entry, true)
    assert.equal(grounded, 'The preview has a glass slider. The saved opening notes say “' + entry + '”')
  }
  for (const observation of [
    'This preview shows a solid partition.',
    'This preview uses wood.',
    'That revised tour has a glass slider.',
    'This opening between Dining and Sit Out is a glass slider in the preview.',
    'That doorway between the kitchen and the hall is wider in the revised tour.'
  ]) {
    const comparison = drawingReply(question, 'The drawing shows a wooden door. ' + observation, entry)
    assert.ok(comparison.includes(observation), comparison)
    assert.doesNotMatch(comparison, /wooden/i)
    assert.ok(comparison.includes(entry))
  }
})

function reviewHome(): Home {
  return {
    info: { name: 'Test home', beds: 1, baths: 1, rooms: [], sqft: 240, modelNote: 'Illustrative layout' },
    floors: [withRoutes({
      label: 'Ground floor', height: 9, slabs: [[0, 0, 20, 12]], tile: [], pictures: [],
      walls: [[0, 0, 20, .4], [0, 11.6, 20, 12], [0, 0, .4, 12]],
      openings: [['window', 19.6, 1, 20, 10]],
      rooms: [['Dining', 4, 6, 8, 6], ['Sit Out', 16, 6, 12, 6]],
      items: [['rug', 1, 1, 7, 4], ['chair', 2, 2, 3, 3]]
    })]
  }
}

test('all four exterior edges face inward and open only for a clear crossing to the first room', () => {
  const [base] = reviewHome().floors
  base.items = []
  base.walls = []
  for (const [x, z, u, v, dx, dz] of [
    [-.16, 4, .16, 8, 1, 0], [19.84, 4, 20.16, 8, -1, 0],
    [8, -.16, 12, .16, 0, 1], [8, 11.84, 12, 12.16, 0, -1]
  ]) {
    const floor = withRoutes({ ...base, openings: [['entry', x, z, u, v]] })
    const entrance = floor.entrance!
    assert.deepEqual(entrance.inward, [dx, dz])
    const [center, landing] = entrance.path
    assert.ok(!canPin(floor, center[0] - 1.58 * dx, center[1] - 1.58 * dz))
    assert.ok(canPin(floor, center[0] - .16 * dx, center[1] - .16 * dz))
    assert.ok(canPin(floor, ...landing))
    const start = entranceView(entrance, 0)
    assert.equal(start.angle, 0)
    assert.ok((center[0] - start.pose.x) * dx + (center[1] - start.pose.z) * dz > 0)
    assert.ok(Math.abs(-Math.sin(start.pose.yaw) - dx) < 1e-6)
    assert.ok(Math.abs(-Math.cos(start.pose.yaw) - dz) < 1e-6)
    const open = walkTest(floor, true, floor.openings[entrance.opening])
    assert.ok(!open(start.pose.x, start.pose.z))
    assert.ok(!walkTest(floor, true)(...center))
    assert.ok(open(...center))
    for (let i = 0; i <= 100; i++) {
      const { pose, angle } = entranceView(entrance, i / 100)
      const inside = (pose.x - center[0]) * dx + (pose.z - center[1]) * dz >= 0
      if (inside) {
        assert.equal(angle, Math.PI / 2)
        assert.ok(open(pose.x, pose.z))
      }
    }
    const end = entranceView(entrance, 1).pose
    assert.deepEqual([end.x, end.z], landing)
    assert.ok(walkTest(floor, true)(...landing))
    assert.deepEqual(entrance.path.at(-1), floor.rooms[0].slice(1, 3))
    assert.deepEqual(floor.routes, base.routes)
  }
  assert.equal(withRoutes(base).entrance, undefined)
  base.openings = [['entry', 9.84, 1, 10.16, 4]]
  assert.equal(withRoutes(base).entrance, undefined)
  base.openings = [['entry', -.16, 4, .16, 8]]
  base.items = [['chair', .2, 5, 2, 7]]
  assert.equal(withRoutes(base).entrance, undefined)
})

test('the entrance takes a shorter step when the nearest route cell would hit furniture', () => {
  const [base] = reviewHome().floors
  const floor = withRoutes({
    ...base, walls: [], openings: [['entry', -.16, 4, .16, 8]],
    rooms: [['Dining', 8, 6, 9, 6]], items: [['chair', 4.45, 5, 6, 7]]
  })
  const open = walkTest(floor, true)
  assert.ok(open(3.6875, 6) && !open(3.75, 6))
  assert.ok(floor.entrance)
  const [, landing, ...route] = floor.entrance.path
  assert.ok(landing[0] < 3.6875 && open(...landing))
  assert.ok(route.every(point => open(...point)))
  assert.deepEqual(route.at(-1), [8, 6])
})

test('an older generated tour gains the same entrance in review, buyer links and offline downloads', async t => {
  const { browser, store } = await fixture(t)
  const owner = browser()
  const builder = await owner('/signup', account(), 201)
  const site = await owner('/communities', community, 201)
  const source = await saveSource(store, builder.id, site.id, { file: null, links: [], title: 'Old drawing' })
  const home = reviewHome()
  const [floor] = home.floors
  floor.openings.push(['entry', 19.6, 4, 20, 8])
  floor.openings[0] = ['window', 19.6, 9, 20, 11]
  const { files } = await rebuild(home, [])
  // The old model has a door but no entrance route or camera information.
  files.compressed = await offlineTour(home, files.plan)
  const id = await savePreview(store, files, async write =>
    store.insertPlan(builder.id, site.id, source.id, await write(), home.info))
  const path = '/plans/' + id
  const asset = (await store.plan(builder.id, id)).asset
  const review = await owner(path + '/revision')
  const parseHome = (html: string): Home => JSON.parse(html.match(/<script id="data" type="application\/json">(.*?)<\/script>/)![1])
  const original = await owner(path + '/tour')
  const preview = parseHome(original)
  const entrance = preview.floors[0].entrance
  assert.deepEqual(entrance?.inward, [-1, 0])
  const frame = await owner(path + '/revision/assets/' + review.current + '/tour')
  assert.deepEqual(parseHome(frame).floors[0].entrance, entrance)
  assert.deepEqual((await rebuild(preview, [])).revised.floors[0].entrance, entrance)
  await owner(path + '/download', undefined, 403)
  await owner(path + '/review', { decision: 'approved', version: review.version })
  const share = await owner('/communities/' + site.id + '/share', { ids: [id] }, 201)
  assert.equal(await browser()('/s/' + share.token + path + '/tour'), original)
  assert.equal(await owner(path + '/download'), original)
  assert.equal((await store.plan(builder.id, id)).asset, asset)
})

async function privatePreview(t: TestContext) {
  const { browser, store } = await fixture(t)
  const owner = browser()
  const signup = account()
  const builder = await owner('/signup', signup, 201)
  const site = await owner('/communities', community, 201)
  const source = await saveSource(store, builder.id, site.id, { file: null, links: [], title: 'Test drawing' })
  const home = reviewHome()
  const { files } = await rebuild(home, [])
  const id = await savePreview(store, files, async write =>
    store.insertPlan(builder.id, site.id, source.id, await write(), home.info))
  const route = '/plans/' + id
  return { owner, signup, browser, store, site, id, route, review: route + '/revision' }
}

test('pins select the actual furnishing or opening and reject misplaced or obstructed dividers', () => {
  const home = reviewHome()
  const point = { level: 0, room: 0, pin: [2.5, 2.5] as [number, number] }
  const target = { target: 0, other: 0, position: 0 }
  const remove = propose(home, point, { ...target, kind: 'remove' })
  const slider = propose(home, { ...point, pin: [19.8, 7] }, { ...target, kind: 'slider' })
  assert.throws(() => propose(home, point, { ...target, kind: 'slider', target: 1 }), /Pin the exact/)
  const divider = { kind: 'partition' as const, target: 1, other: 2, position: 500 }
  assert.throws(() => propose(home, point, divider), /gap between/)
  const blocked = propose(home, { ...point, pin: [6, 6] }, divider)
  assert.throws(() => applyEdits(home, [blocked]), /crosses another object/)
  const changed = applyEdits(home, [remove, slider, propose(home, undefined, divider)])
  assert.equal(changed.floors[0].openings[0][0], 'slider')
  assert.deepEqual(changed.floors[0].items.map(item => item[0]), ['rug'])
  assert.equal(changed.floors[0].walls.length, 5)
  assert.deepEqual(home, reviewHome())
})

test('explicit divider rooms take precedence over room numbers printed on a drawing', async t => {
  const { store } = await fixture(t, false)
  const home = reviewHome()
  home.floors[0].rooms.unshift(['Living', 2, 8, 6, 8])
  store.gemini = {
    model: 'review-test',
    async generate() {
      return { reply: 'Sliding glass', suggestions: [{ kind: 'glass', target: 1, other: 3, position: 0 }] }
    }
  }
  const { edits } = await discuss(store, 'owner', 'plan', home, [], [], {
    message: 'Add sliding glass between the Dining and the Sit-Out at this pin.',
    point: { level: 0, room: 2, pin: [10, 6] }
  }, false)
  assert.equal(edits[0].key, '0:divider:2:3')
  assert.match(edits[0].label, /Dining and Sit Out/)
  assert.deepEqual(edits[0].region, [9.88, .4, 10.12, 11.6])
  home.floors[0].rooms.push(['Sit Out', 16, 9, 12, 9])
  for (const suffix of ['', ' please', ' where I pinned', ', and use warmer lighting']) {
    const ambiguous = await discuss(store, 'owner', 'plan', home, [], [], {
      message: 'Add sliding glass between Dining and Sit Out' + suffix + '.'
    }, false)
    assert.deepEqual(ambiguous.edits, [], suffix)
    assert.match(ambiguous.turn.reply, /Which two rooms/)
  }

  home.floors[0].rooms[2][0] = 'Study, East'
  home.floors[0].rooms[3][0] = 'Study'
  for (const suffix of [', and use warmer lighting.', ', then use warmer lighting.', '. Brighten the room.', ' and change the floor.']) {
    const fullName = await discuss(store, 'owner', 'plan', home, [], [], {
      message: 'Add sliding glass between Dining and Study, East' + suffix,
      point: { level: 0, room: 1, pin: [10, 6] }
    }, false)
    assert.equal(fullName.edits[0]?.key, '0:divider:2:3', suffix)
  }

  // The brochure calls the guest room Bedroom 2. A distinct room named
  // Bedroom must not override an otherwise correct suggestion for Guest.
  home.floors[0].rooms[2][0] = 'Guest'
  home.floors[0].rooms[3][0] = 'Bedroom'
  for (const name of ['Bedroom 2', 'Bedroom (2)', 'Bedroom East']) {
    const result = await discuss(store, 'owner', 'plan', home, [], [], {
      message: 'Add sliding glass between Living and ' + name + '.',
      point: { level: 0, room: 0, pin: [10, 6] }
    }, false)
    assert.equal(result.edits[0]?.key, '0:divider:1:3', name)
  }
})

test('shrinking a pinned toilet reduces its rendered width and depth by 20%', () => {
  const home = reviewHome()
  home.floors[0].items = [['toilet', 1, 1, 3.25, 3.5]]
  const point = { level: 0, room: 0, pin: [2, 2] as [number, number] }
  const shrink = propose(home, point, { kind: 'shrink', target: 0, other: 0, position: 0 })
  function size(model: Home) {
    const shapes = new Shapes()
    furnish(shapes, model.floors[0])
    return new Box3().setFromObject(shapes.group).getSize(new Vector3())
  }
  const before = size(home)
  const after = size(applyEdits(home, [shrink]))
  assert.ok(Math.abs(after.x / before.x - .8) < .001)
  assert.ok(Math.abs(after.z / before.z - .8) < .001)
})

test('an upstairs edit appears in both thumbnails and the offline floor plan', async () => {
  const home = reviewHome()
  home.floors.push({ ...structuredClone(home.floors[0]), label: 'Second floor' })
  const edit = propose(home, { level: 1, room: 0 }, { kind: 'stone', target: 0, other: 0, position: 0 })
  const original = await rebuild(home, [])
  const updated = await rebuild(home, [edit])
  for (const key of ['plan', 'doll'] as const) {
    assert.ok(!original.files[key].equals(updated.files[key]), key + ' must show the upstairs change')
  }
  const html = gunzipSync(updated.files.compressed).toString()
  assert.ok(html.includes('data:image/webp;base64,' + updated.files.plan.toString('base64')))
})

test('a private builder discussion persists across sign-ins and generates only one comparable, gated revision', async t => {
  const { owner, browser, signup, store, site, route, review, id } = await privatePreview(t)
  const other = browser()
  await other('/signup', account(), 201)
  await other(review, undefined, 404)
  await browser()(review, undefined, 401)
  const first = await owner(review)
  assert.equal(first.state, 'draft')
  assert.equal(first.version, 0)
  assert.deepEqual(first.floors[0].rooms, ['Dining', 'Sit Out'])
  const ask = review + '/ask'
  const generate = review + '/generate'
  const point = { level: 0, room: 0, pin: [10, 6] }
  const input = { version: 0, message: 'These rooms look connected.', point }
  await other(ask, input, 404)
  await owner(generate, { version: 0 }, 409)
  await owner(ask, { ...input, point: { ...point, pin: [-20, 50] } }, 400)
  await owner(ask, { ...input, point: { ...point, level: 1 } }, 400)
  const glass = { kind: 'glass', target: 1, other: 2, position: 0 }
  store.gemini = {
    model: 'review-test',
    async generate({ text }) {
      const { history, pin } = JSON.parse(text)
      assert.deepEqual(pin, point.pin)
      if (!history.length) return { reply: 'I assumed glass.', suggestions: [glass] }
      assert.equal(history[0].message, input.message)
      return { reply: 'Sliding glass', suggestions: [glass] }
    }
  }
  const question = await owner(ask, input)
  assert.deepEqual(question.turns[0].point, point)
  assert.match(question.turns[0].reply, /glass divider or a solid partition/)
  assert.equal(question.changes.length, 0)
  await owner(ask, input, 409)
  const answer = await owner(ask, { ...input, version: question.version, message: 'Add sliding glass where I pinned.' })
  assert.deepEqual(answer.changes[0].region, [9.88, .4, 10.12, 11.6])
  assert.match(answer.changes[0].label, /Dining and Sit Out/)
  const reconnected = browser()
  await reconnected('/login', signup)
  assert.deepEqual(await reconnected(review), answer)
  assert.equal((await owner('/workspace')).plans[0].tourReview, 'draft')
  const warm = await owner(ask, { version: answer.version, message: 'Warm lighting' })
  const soft = await owner(ask, { version: warm.version, message: 'Soft lighting' })
  assert.equal(soft.changes.length, 2)
  assert.match(soft.changes[1].label, /Soft/)
  const dropped = await owner(review + '/remove', { index: 1, version: soft.version })
  assert.deepEqual(dropped.changes, answer.changes)
  const draft = await owner(ask, { version: dropped.version, message: 'Oak flooring' })
  const version = draft.version
  await owner(route + '/review', { decision: 'approved', version }, 409)
  await owner(route + '/review', { decision: 'changes', version, feedback: 'Review the divider' })
  const sent = await owner(review)
  assert.equal(sent.state, 'submitted')
  await owner(generate, { version: sent.version }, 409)
  await owner(route + '/review', { decision: 'resume', version: sent.version })
  const resumed = await owner(review)
  assert.deepEqual(resumed.changes, draft.changes)
  assert.equal(resumed.feedback, '')
  await other(generate, { version: resumed.version }, 404)
  const batch = { version: resumed.version }
  const results = await Promise.all([owner(generate, batch, [200, 409]), reconnected(generate, batch, [200, 409])])
  assert.equal(results.filter(value => value.error).length, 1)
  const result = results.find(value => value.state === 'ready')
  assert.equal(result.original, first.current)
  assert.notEqual(result.current, first.current)
  assert.deepEqual(await owner(review), result)
  const workspace: Workspace = await owner('/workspace')
  assert.equal(workspace.plans[0].tourReview, 'ready')
  assert.equal(workspace.plans[0].status, 'preview')
  assert.equal(workspace.plans.length, 1)
  const asset = review + '/assets/'
  for (const key of [result.current, result.original]) {
    await other(asset + key + '/tour', undefined, 404)
    await browser()(asset + key + '/plan', undefined, 401)
    await owner(asset + key + '/download', undefined, 403)
  }
  await owner(asset + 'missing/tour', undefined, 404)
  const original = await owner(asset + result.original + '/tour')
  const revised = await owner(asset + result.current + '/tour')
  const readModel = (html: string) => JSON.parse(html.match(/<script id="data" type="application\/json">(.*?)<\/script>/)![1])
  assert.equal(readModel(original).review, true)
  assert.deepEqual(readModel(original).floors, reviewHome().floors)
  const floor = readModel(revised).floors[0] as Home['floors'][number]
  assert.equal(floor.finish, 'oak')
  assert.deepEqual(floor.openings.map(entry => entry[0]), ['window', 'slider', 'slider', 'door'])
  assert.ok(floor.routes[0].every(p => walkTest(floor, true)(...p)))
  assert.ok(!(await owner(asset + result.original + '/plan')).equals(await owner(route + '/plan')))
  const communityPath = '/communities/' + site.id
  const widget = { ids: [id], origin: 'https://example.test' }
  await owner(route + '/download', undefined, 403)
  await owner(communityPath + '/widget', widget, 404, 'PUT')
  await owner(communityPath + '/share', { ids: [id] }, 404)
  await owner(generate, { version: result.version }, 409)
  await owner(review + '/remove', { version: result.version, index: 0 }, 409)
  const followUp = await owner(ask, { ...input, version: result.version, message: 'Can we change the opening?' })
  assert.equal(followUp.turns.at(-1).followUp, true)
  assert.deepEqual(followUp.changes, result.changes)
  await owner(route + '/review', { decision: 'approved' }, 409)
  await owner(route + '/review', { decision: 'approved', version: result.version }, 409)
  await owner(route + '/review', { decision: 'approved', version: followUp.version })
  const download = await owner(route + '/download')
  assert.equal(readModel(download).review, false)
  assert.deepEqual(readModel(download).floors[0], floor)
  assert.doesNotMatch(download, /These rooms look connected/)
  assert.deepEqual((await owner(communityPath + '/widget', widget, 200, 'PUT')).ids, [id])
  const link = await owner(communityPath + '/share', { ids: [id] }, 201)
  assert.doesNotMatch(JSON.stringify(await browser()('/s/' + link.token)), /These rooms look connected|original_asset/)
  await owner(ask, { ...input, version: followUp.version }, 409)
})

test('failed and interrupted generation preserve the original and release the included revision for retry', async t => {
  const { owner, store, route, review, id } = await privatePreview(t)
  const first = await owner(review + '/ask', { version: 0, message: 'Warm lighting' })
  const original = await owner(route + '/tour')
  const run = store.run.bind(store)
  const failure = t.mock.method(store, 'run', async (sql: string, ...args: (string | number | null | Uint8Array)[]) => {
    if (sql.includes('UPDATE planstead.plans SET asset=')) throw new Problem(503, 'Test registration failure')
    return run(sql, ...args)
  })
  await owner(review + '/generate', { version: first.version }, 503)
  failure.mock.restore()
  const failed = await owner(review)
  assert.equal(failed.current, first.current)
  assert.equal(failed.state, 'draft')
  assert.deepEqual(failed.changes, first.changes)
  assert.ok((await owner(route + '/tour')) === original)
  const interrupt = 'UPDATE planstead.tour_reviews SET processing_since=? WHERE plan_id=?'
  await store.run(interrupt, Date.now(), id)
  assert.equal((await owner(review)).state, 'generating')
  assert.equal((await owner('/workspace')).plans[0].tourReview, 'generating')
  await owner(review + '/generate', { version: failed.version }, 409)
  await owner(route + '/review', { decision: 'approved', version: failed.version }, 409)
  await store.run(interrupt, Date.now() - generationTimeout - 1000, id)
  const retry = await owner(review + '/generate', { version: failed.version })
  assert.equal(retry.state, 'ready')
  assert.equal(retry.original, first.current)
  assert.notEqual(retry.current, first.current)
})

test('changed drawings invalidate prior reviews and a failed read is retryable', async t => {
  const { store, browser } = await fixture(t)
  const owner = browser()
  const builder = await owner('/signup', account(), 201)
  const { id } = await owner('/communities', community, 201)
  const save = (version: string) => saveSource(store, builder.id, id, {
    file: null, links: [], title: aspen,
    designs: [{ listing: newberry, sheets: [Buffer.from(version), Buffer.from('upstairs')] }]
  })
  await save('v1')
  const review = '/vision/' + (await owner('/workspace')).sources[0].designs[0].id
  const seen: string[] = []
  store.gemini = {
    model: 'test-reader',
    async generate({ files }) {
      assert.equal(files.length, 2)
      seen.push(Buffer.from(files[0].bytes).toString())
      if (seen.length === 1) return { levels: [] }
      const references = seen.length === 2 ? ['Drawing 2', 'Drawing 1'] : ['Drawing 1', 'Drawing 2']
      return { ...reading, levels: references.map(reference => ({ ...reading.levels[0], reference })) }
    }
  }
  await owner(review, {}, 422)
  await owner(review, {}, 422)
  const draft = await owner(review, {})
  await owner(review, { revision: draft.revision, notes: 'Entry', scope: 'submission' }, 200, 'PUT')
  await save('v1')
  assert.equal((await owner(review, {})).notes.submission, 'Entry')
  await save('v2')
  assert.deepEqual((await owner(review, {})).notes, {})
  assert.deepEqual(seen, ['v1','v1','v1','v2'])
})

test('widget scopes framing, messages, consent and advisor handoff to the right visitor and community', async t => {
  const { browser, builderWithPlans, store, origin } = await fixture(t)
  const { client: owner, workspace: { plans, communities } } = await builderWithPlans()
  const { client: other, workspace: second } = await builderWithPlans()
  const buyer = browser()
  const c = communities[0], id = plans[0].id
  const route = '/communities/' + c.id
  const install = { origin: 'https://www.builder.example/homes', ids: [id, plans[2].id] }
  await other(route + '/widget', install, 404, 'PUT')
  await owner(route + '/widget', { ...install, origin: 'javascript:alert(0)' }, 400, 'PUT')
  await owner(route + '/widget', { ...install, origin: 'https://*.example' }, 400, 'PUT')
  await owner(route + '/widget', { ...install, ids: [second.plans[0].id] }, 404, 'PUT')
  const widget = await owner(route + '/widget', install, 200, 'PUT')
  assert.equal((await owner(route + '/widget', install, 200, 'PUT')).token, widget.token)
  const frame = await fetch(origin + '/widget/' + widget.token)
  assert.match(frame.headers.get('content-security-policy')!, /frame-ancestors 'self'.*https:\/\/www.builder.example/)
  const dashboard = await fetch(origin + '/workspace')
  assert.doesNotMatch(dashboard.headers.get('content-security-policy')!, /www.builder.example/)
  const launcher = origin + '/widget.js?site=' + widget.token
  const script = await (await fetch(launcher)).text()
  assert.match(script, /location.origin === "https:\/\/www.builder.example"/)
  assert.doesNotMatch(script, /GEMINI_API_KEY|x-goog-api-key/)
  const path = '/s/' + widget.token
  const otherPath = '/s/' + (await owner(route + '/share', { ids: [id] }, 201)).token
  await owner(route, { ...c, advisor: 'Jamie' }, 200, 'PUT')
  assert.equal((await buyer(path)).advisor, 'Jamie')
  assert.equal((await buyer(otherPath)).advisor, c.advisor)
  const visit = session()
  const first = { id, question: 'How large is the living room?', session: visit, turnId: randomUUID() }
  const prompts: string[] = []
  store.gemini = {
    model: 'test-chat',
    async generate({ text, files }) {
      prompts.push(text)
      assert.deepEqual(files, [])
      const facts: {text:string}[] = JSON.parse(text).facts
      const index = facts.findIndex(item => item.text.startsWith('Living Room measures'))
      return { facts: [index] }
    }
  }
  await buyer(path + '/ask', { ...first, id: plans[1].id }, 404)
  await buyer(path + '/ask', { ...first, question: 'x'.repeat(501) }, 400)
  const reply = await buyer(path + '/ask', first)
  assert.match(reply.text, /Living Room measures/)
  assert.equal(reply.engine, 'gemini')
  assert.ok(!prompts[0].includes(plans[1].name))
  assert.deepEqual(await buyer(path + '/ask', first), reply)
  assert.equal(prompts.length, 1)
  const stranger = { ...visit, visitor: randomUUID() }
  await buyer(path + '/history', stranger, 404)
  await buyer(path + '/ask', { ...first, session: stranger }, 404)
  await buyer(otherPath + '/history', visit, 404)
  const ask = (question: string) => buyer(path + '/ask', { ...first, turnId: randomUUID(), question })
  await ask('And that room again?')
  assert.equal(JSON.parse(prompts[1]).recent[0].question, first.question)
  assert.equal((await ask('Can you quote the price of lot 3?')).engine, 'sales')
  assert.equal(prompts.length, 2)
  store.gemini.generate = async () => { throw new Error('Offline') }
  assert.equal((await ask('How large is the living room?')).engine, 'local')
  store.gemini.generate = async () => ({ facts: [100000] })
  assert.equal((await ask('Invent an answer')).source, null)
  const lead = { name: 'Test', email: 'guest@example.test', message: 'Can we visit?', consent: true, session: visit, planId: id }
  await buyer(path + '/contact', { ...lead, planId: plans[1].id }, 404)
  await buyer(path + '/contact', { ...lead, session: stranger }, 404)
  await buyer(path + '/contact', { ...lead, consent: false }, 400)
  await buyer(path + '/contact', lead, 201)
  await buyer(path + '/contact', lead, 201)
  await buyer(path + '/contact', { ...lead, email: 'other@example.test' }, 409)
  const { conversations, leads, communities: updated } = await owner('/workspace') as Workspace
  assert.equal(conversations[0].channel, 'Website')
  assert.equal(conversations[0].advisor, 'Jamie')
  assert.equal(leads[0].advisor, 'Jamie')
  assert.deepEqual(leads[0].plans, [plans[0].name])
  assert.equal(conversations[0].lastQuestion, 'Invent an answer')
  assert.equal(conversations[0].count, 5)
  assert.equal(conversations[0].unanswered, 2)
  assert.equal(conversations[0].leadId, leads[0].id)
  assert.equal(updated[0].answered, 3)
  assert.equal(leads.length, 1)
  assert.deepEqual((await other('/workspace')).conversations, [])
  const detail = '/conversations/' + visit.conversationId
  await other(detail, undefined, 404)
  await buyer(detail, undefined, 401)
  const history = await buyer(path + '/history', visit)
  assert.deepEqual(history, await owner(detail))
  assert.ok(!JSON.stringify(history).includes(lead.email))
  assert.ok(!JSON.stringify(await buyer(path)).includes(visit.conversationId))
  assert.deepEqual(await buyer(path + '/history', session()), [])
  const another = session()
  const otherBuyer = browser()
  await otherBuyer(path + '/ask', { ...first, session: another, turnId: randomUUID() })
  await otherBuyer(path + '/contact', {
    ...lead, session: another, message: 'Please change my number', phone: '555-0100', planId: plans[2].id
  }, 201)
  const after = await owner('/workspace') as Workspace
  assert.equal(after.leads.length, 2)
  assert.deepEqual(after.leads.find(item => item.id === leads[0].id), leads[0])
  const separate = after.leads.find(item => item.id !== leads[0].id)!
  assert.equal(separate.phone, '555-0100')
  assert.deepEqual(separate.plans, [plans[2].name])
  assert.equal(after.conversations.find(item => item.id === another.conversationId)?.leadId, separate.id)
  await owner(route, { ...c, hosted: false }, 200, 'PUT')
  await buyer(path + '/history', visit, 404)
  await buyer(path + '/ask', first, 404)
  await buyer(path + '/contact', lead, 404)
  assert.equal(await (await fetch(launcher)).text(), '')
  await owner(route, c, 200, 'PUT')
  const replacement = await owner(route + '/widget', { ...install, ids: [plans[1].id] }, 200, 'PUT')
  assert.notEqual(replacement.token, widget.token)
  await buyer(path, undefined, 404)
  await owner(route + '/widget', undefined, 200, 'DELETE')
  await buyer('/s/' + replacement.token, undefined, 404)
  assert.deepEqual(await owner(detail), history)
  assert.equal((await buyer(otherPath)).plans[0].id, id)
})

// Opt in to the live builder site so offline test runs don't depend on third-party content.
test('Aspen Ridge live import, concurrent conversion, review and approved download',
  { skip: process.env.PLANSTEAD_LIVE_TESTS !== '1' }, async t => {
    const { browser, dir, files } = await fixture(t)
    const owner = browser(), other = browser()
    const credentials = account()
    await owner('/signup', credentials, 201)
    await owner('/logout', {})
    await owner('/login', credentials)
    await other('/signup', account(), 201)
    const { id } = await owner('/communities', { ...community, name: 'Aspen Ridge', location: 'Lyon Township, MI' }, 201)
    const submission = await owner('/communities/' + id + '/sources', { url: aspen }, 201)
    assert.equal(submission.designs, 4)
    assert.equal(submission.convertible, 1)
    const { sources } = await owner('/workspace') as Workspace
    const designs = sources[0].designs
    assert.deepEqual(designs.map(d => d.name).sort(), ['Continental', 'Linwood', 'Newberry', 'Waverly'])
    for (const design of designs) {
      assert.equal(design.hasDrawings, true)
      for (const n of [1, 2]) {
        const path = '/designs/' + design.id + '/floors/' + n
        assert.equal((await owner(path)).readUInt16BE(), 0xffd8)
        await other(path, undefined, 404)
      }
    }
    const design = designs.find(d => d.convertible)!
    assert.equal(design.url, newberry.url)
    const convert = '/designs/' + design.id + '/convert'
    await other(convert, {}, 404)
    const [a, b] = await Promise.all([owner(convert, {}), owner(convert, {})])
    assert.equal(a.id, b.id)
    if (supabase) assert.equal([...files].filter(path => path.startsWith('models/')).length, 3)
    else assert.equal(readdirSync(join(dir, 'models')).length, 1)
    const workspace = await owner('/workspace') as Workspace
    assert.equal(workspace.plans.length, 1)
    assert.equal(workspace.plans[0].status, 'preview')
    assert.equal(workspace.sources[0].designs.find(d => d.id === design.id)?.planId, a.id)
    const path = '/plans/' + a.id
    for (const image of ['plan', 'doll']) {
      const expected = readFileSync(join(root, 'server/model/newberry', image + '.webp'))
      assert.deepEqual(await owner(path + '/' + image), expected)
    }
    const preview = await owner(path + '/tour')
    assert.doesNotMatch(preview, /<script[^>]*\ssrc=|<img[^>]*src="https?:/)
    const model: Home = JSON.parse(preview.match(/<script id="data" type="application\/json">(.*?)<\/script>/)[1])
    assert.equal(model.info.name, 'Newberry')
    assert.deepEqual(model.floors[0].entrance?.inward, [0, -1])
    assert.equal(model.floors[1].entrance, undefined)
    assert.deepEqual(model.floors.map(f => f.rooms.length), [8, 8])
    for (const floor of model.floors) {
      assert.equal(floor.routes.length, floor.rooms.length - 1)
      for (const furnished of [true, false]) {
        const clear = walkTest(floor, furnished)
        for (const [index, route] of floor.routes.entries()) {
          assert.deepEqual(route[0], floor.rooms[index].slice(1, 3))
          assert.deepEqual(route.at(-1), floor.rooms[index + 1].slice(1, 3))
          for (let i = 1; i < route.length; i++) {
            const [x, z] = route[i - 1], [u, v] = route[i]
            const steps = Math.ceil(Math.hypot(u - x, v - z) * 32)
            for (let j = 0; j <= steps; j++) {
              assert.ok(clear(x + (u - x) * j / steps, z + (v - z) * j / steps), floor.label + ' route ' + index)
            }
          }
        }
      }
    }
    await owner(path + '/download', undefined, 403)
    await other(path + '/review', { decision: 'approved' }, 404)
    await owner(path + '/review', { decision: 'approved' })
    assert.equal(await owner(path + '/download'), preview)
    assert.equal((await owner(convert, {})).id, a.id)
    for (const asset of ['plan', 'doll', 'tour', 'download']) await other(path + '/' + asset, undefined, 404)
  })
