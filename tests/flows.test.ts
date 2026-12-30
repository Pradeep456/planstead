import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import { parse } from 'parse5'
import { createApp } from '../server/app.ts'
import { saveSource } from '../server/builder.ts'
import { drawingUrls, listings } from '../server/catalog.ts'
import { walkTest } from '../server/model/walk.ts'
import type { Home } from '../server/model/types.ts'
import { Store, root } from '../server/store.ts'
import { stage } from '../server/files.ts'
import { discoverLinks, projectUrl, publicAddress } from '../server/intake.ts'
import type { Workspace } from '../shared.ts'

async function fixture(t: TestContext) {
  // Mirror the hidden parent of the default ~/.local/share/planstead directory.
  const dir = mkdtempSync(join(tmpdir(), '.planstead-test-'))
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
      if (result.headers.get('content-type')?.startsWith('image/')) {
        assert.equal(result.status, status, path)
        return Buffer.from(await result.arrayBuffer())
      }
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
  const source = save([])
  const design = (await owner('/workspace')).sources[0].designs[0]
  const path = '/designs/' + design.id
  assert.equal(design.hasDrawings, false)
  await owner(path + '/floors/1', undefined, 404)
  const sheets = [Buffer.from('first'), Buffer.from('second')]
  assert.equal(save(sheets).id, source.id)
  save([])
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

// Opt in to the live builder site so offline test runs don't depend on third-party content.
test('Aspen Ridge live import, concurrent conversion, review and approved download',
  { skip: process.env.PLANSTEAD_LIVE_TESTS !== '1' }, async t => {
    const { browser, dir } = await fixture(t)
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
    assert.equal(readdirSync(join(dir, 'models')).length, 1)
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
