import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import { createApp } from '../server/app.ts'
import { Store, root } from '../server/store.ts'
import { stage } from '../server/files.ts'
import { discoverLinks, projectUrl, publicAddress } from '../server/intake.ts'
import type { Workspace } from '../shared.ts'

async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'planstead-test-'))
  const store = new Store(dir)
  const server = createApp(store).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  t.after(() => {
    server.close()
    store.db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  function browser(prefix = '/api') {
    let cookie = ''
    return async (path: string, body?: unknown, status = 200, method = body ? 'POST' : 'GET') => {
      const pdf = Buffer.isBuffer(body)
      const result = await fetch(origin + prefix + path, {
        headers: { cookie, 'X-Planstead': '1', 'Content-Type': pdf ? 'application/pdf' : 'application/json' },
        method, body: pdf ? new Uint8Array(body) : JSON.stringify(body)
      })
      const value = result.headers.get('set-cookie')
      if (value) cookie = value.split(';')[0]
      const text = await result.text()
      assert.equal(result.status, status, path + ' ' + text.slice(0, 120))
      return result.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text
    }
  }
  return { store, browser, dir, origin }
}

const community = { name: 'Oak Grove', location: 'Tempe, AZ', advisor: 'Jamie', hosted: true,
  faqs: [{ question: 'Is a patio included?', answer: 'A covered patio is standard.' }] }
const account = () => ({ email: randomUUID() + '@example.test', company: 'Example', password: randomUUID() })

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
  await other(intake, pdf, 404)
  await owner(intake, Buffer.from('hello'), 400)
  const source = await owner(intake, pdf, 201)
  await owner(intake, pdf, 409)
  assert.equal(await owner('/sources/' + source.id), pdf.toString())
  await other('/sources/' + source.id, undefined, 404)
  const details = { name: 'The Ash', sqft: 2300, beds: 3, baths: 2 }
  writeFileSync(join(dir, 'plan.json'), JSON.stringify(details))
  writeFileSync(join(dir, 'tour.html'), '<html><body>Initial</body></html>')
  for (const image of ['plan.webp','doll.webp']) {
    writeFileSync(join(dir, image), readFileSync(join(root, 'public/images/heights-22.webp')))
  }
  const plan = stage(store, source.id, dir)
  const route = '/plans/' + plan
  const share = '/communities/' + id + '/share'
  const showroom = '/workspace?view=showroom&community=' + id
  assert.deepEqual((await owner(showroom)).plans, [])
  await other(showroom, undefined, 404)
  await other(route + '/tour', undefined, 404)
  await owner(route + '/download', undefined, 403)
  await owner(share, { ids: [plan] }, 404)
  await owner(route + '/review', { decision: 'changes', feedback: 'Update the porch.' })
  writeFileSync(join(dir, 'plan.json'), JSON.stringify({ ...details, replace: plan }))
  writeFileSync(join(dir, 'tour.html'), '<html>Updated</html>')
  assert.equal(stage(store, source.id, dir), plan)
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

test('individual sample sessions, scoped links, after-hours answers and private lead handoff', async t => {
  const { browser, store } = await fixture(t)
  const sample = browser('/api/demo'), other = browser('/api/demo'), buyer = browser()
  const first: Workspace = await sample('/start', {})
  const second: Workspace = await other('/start', {})
  assert.equal(first.communities[0].name, 'Planstead Heights')
  assert.equal(first.communities[0].advisor, 'Demo sales team')
  assert.notEqual(first.account.id, second.account.id)
  assert.equal((await sample('/start', {})).account.id, first.account.id)
  assert.equal(first.plans.length, 7)
  const [a, b, c] = first.plans
  const url = '/communities/' + first.communities[0].id + '/share'
  const ids = [b.id, a.id]
  await other(url, { ids }, 404)
  await sample(url, { ids: [second.plans[0].id] }, 404)
  const link = '/s/' + (await sample(url, { ids, advisor: 'Alex' }, 201)).token
  assert.deepEqual((await buyer(link)).plans.map((p: { id: string }) => p.id), ids)
  await buyer(link + '/plans/' + c.id + '/tour', undefined, 404)
  await buyer(link + '/plans/' + b.id + '/download', undefined, 403)
  assert.match(await buyer(link + '/plans/' + b.id + '/tour'), /Planstead Heights · Tower A · Flats 2/)
  assert.match((await buyer(link + '/ask', { id: b.id, question: 'How big is the living room?' })).text, /21′8″/)
  const [flat5, flat6] = first.plans.slice(3, 5)
  const pair = '/s/' + (await sample(url, { ids: [flat6.id, flat5.id] }, 201)).token
  const comparison = await buyer(pair + '/ask', { id: flat5.id, question: 'What do I get for 112 extra sq ft?' })
  assert.match(comparison.text, /112.*1,568.*82.*30.*Bedroom 3/)
  assert.match((await buyer(pair + '/ask', { id: flat6.id, question: 'Is the kitchen included?' })).source, /29/)
  assert.equal((await buyer(link + '/ask', { id: a.id, question: 'What is the price?' })).source, null)
  await buyer(link + '/ask', { id: c.id, question: 'Which way does it face?' }, 404)
  store.run('UPDATE usage SET answers=500')
  assert.equal((await buyer(link + '/ask', { id: b.id, question: 'How big is the kitchen?' })).source, null)
  const lead = { name: 'Taylor', email: 'taylor@example.test', message: 'May I visit?', consent: true }
  await buyer(link + '/contact', { ...lead, consent: false }, 400)
  await buyer(link + '/contact', lead, 201)
  await buyer(link + '/contact', lead, 201)
  await buyer(link + '/contact', { ...lead, message: 'Is Monday open?' }, 201)
  const { leads } = await sample('/workspace') as Workspace
  assert.equal(leads.length, 1)
  assert.equal(leads[0].advisor, 'Alex')
  assert.deepEqual(leads[0].plans, [b.name, a.name])
  assert.equal(leads[0].message, 'May I visit?\nIs Monday open?')
  const showroom = await sample('/start?view=showroom', {})
  assert.equal(showroom.plans.length, 7)
  assert.ok(!('leads' in showroom || 'sources' in showroom || 'account' in showroom || 'faqs' in showroom))
  assert.equal((await other('/workspace')).leads.length, 0)
  assert.ok(!JSON.stringify(await buyer(link)).includes(lead.email))
  await other('/leads/' + leads[0].id, { status: 'Contacted' }, 404, 'PATCH')
  await sample('/leads/' + leads[0].id, { status: 'Contacted' }, 200, 'PATCH')
  assert.equal((await sample('/workspace')).leads[0].status, 'Contacted')
})

test('existing sample QR codes keep their plans and custom contacts through the rename', async t => {
  const { browser, store, dir } = await fixture(t)
  const sample = browser('/api/demo')
  const buyer = browser()
  const { communities, plans } = await sample('/start', {}) as Workspace
  const share = '/communities/' + communities[0].id + '/share'
  const ids = [plans[0].id]
  const original = await sample(share, { ids, advisor: 'Palma sales team' }, 201)
  const custom = await sample(share, { ids, advisor: 'Jamie' }, 201)
  const builder = browser()
  await builder('/signup', { ...account(), company: 'Myscape' }, 201)
  await builder('/communities', { ...community, name: 'Myscape Palma' }, 201)
  store.db.exec(`
    UPDATE accounts SET company='Myscape' WHERE email IS NULL;
    UPDATE communities SET name='Myscape Palma',advisor='Palma sales team'
      WHERE account_id IN (SELECT id FROM accounts WHERE email IS NULL);
    UPDATE plans SET asset='palma-22' WHERE asset='heights-22';
    PRAGMA user_version=0;
  `)
  const upgraded = new Store(dir)
  upgraded.db.close()

  const link = '/s/' + original.token
  const saved = await buyer(link)
  assert.equal(saved.name, 'Planstead Heights')
  assert.equal(saved.company, 'Planstead demo')
  assert.equal(saved.advisor, 'Demo sales team')
  assert.equal((await buyer('/s/' + custom.token)).advisor, 'Jamie')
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
