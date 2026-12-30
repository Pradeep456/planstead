import { randomUUID } from 'node:crypto'
import type { Router } from 'express'
import { z } from 'zod'
import { monthlyQuestions, type ChatSession, type Collection, type FAQ, type Turn } from '../shared.ts'
import { signedIn } from './auth.ts'
import { respond } from './assistant.ts'
import { digest, month, Problem, required, type Store } from './store.ts'

export const chatSession = z.object({ conversationId: z.uuid(), visitor: z.uuid() })
const ask = z.object({
  id: z.uuid(),
  question: z.string().trim().min(1).max(500),
  session: chatSession.default(() => ({ conversationId: randomUUID(), visitor: randomUUID() })),
  turnId: z.uuid().default(() => randomUUID()),
  showroom: z.boolean().optional()
})
type Share = { communityId: string; data: Collection; faqs: FAQ[]; website: boolean }
type Resolve = (key: string) => Promise<Share>

// The link is shared by a whole household or website. Only a browser holding
// the separate visitor credential can resume an individual conversation.
export async function verifySession(store: Store, key: string, session: ChatSession) {
  const row = await store.get<{ token: string; visitor: string; leadId: string | null }>(
    'SELECT token,visitor_hash AS visitor,lead_id AS "leadId" FROM planstead.conversations WHERE id=?', session.conversationId)
  if (row && (row.token !== key || row.visitor !== digest(session.visitor))) {
    throw new Problem(404, 'This conversation is unavailable.')
  }
  return row
}

function history(store: Store, conversationId: string) {
  return store.all<Turn>(
    `SELECT id,plan_id AS "planId",plan_name AS "planName",question,answer AS text,source,engine,created_at AS "createdAt"
     FROM planstead.turns WHERE conversation_id=? ORDER BY rowid`, conversationId)
}

const paused = {
  text: 'Automatic answers are paused. Your sales team can help with this question.',
  engine: 'limit' as const, source: null
}

async function consumeAnswer(store: Store, communityId: string) {
  const result = await store.run(
    `INSERT INTO planstead.usage VALUES(?,?,1) ON CONFLICT(community_id,month) DO UPDATE
     SET answers=usage.answers+1 WHERE usage.answers<?`, communityId, month(), monthlyQuestions)
  return result.changes
}

async function answer(store: Store, key: string, input: z.infer<typeof ask>, resolve: Resolve): Promise<Turn> {
  const { session, id, question, turnId } = input
  const { conversationId, visitor } = session
  const { communityId, data, faqs, website } = await resolve(key)
  const plan = required(data.plans.find(p => p.id === id))
  const previous = await verifySession(store, key, session) ? await history(store, conversationId) : []
  const existing = previous.find(turn => turn.id === turnId)
  if (existing) {
    if (existing.planId !== id || existing.question !== question) throw new Problem(409, 'This message ID is in use.')
    return existing
  }
  if (previous.length >= 100) throw new Problem(409, 'Start a new chat to ask more questions.')
  const used = await store.get<{answers: number}>(
    'SELECT answers FROM planstead.usage WHERE community_id=? AND month=?', communityId, month())
  const notes = await store.drawingNotes(communityId, id)
  const reply = (used?.answers || 0) >= monthlyQuestions ? paused :
    await respond(store.gemini, data, plan, faqs, notes, previous, question)
  return store.transaction(async () => {
    await store.lock('conversation:' + conversationId)
    await store.lock('community:' + communityId)
    // A builder can suspend hosting, change the approved facts or revoke
    // an installation while the model is answering.
    const fresh = await resolve(key)
    if (JSON.stringify([fresh.data, fresh.faqs]) !== JSON.stringify([data, faqs]) ||
        await store.drawingNotes(communityId, id) !== notes) {
      throw new Problem(409, 'The plan information changed. Please reload and ask again.')
    }
    if (!await verifySession(store, key, session)) {
      await store.run('INSERT INTO planstead.conversations(id,token,visitor_hash,channel) VALUES(?,?,?,?)',
        conversationId, key, digest(visitor), website ? 'Website' : input.showroom ? 'Showroom' : 'Buyer link')
    } else {
      const current = await history(store, conversationId)
      const duplicate = current.find(turn => turn.id === turnId)
      if (duplicate && duplicate.question === question && duplicate.planId === id) return duplicate
      if (current.length !== previous.length) throw new Problem(409, 'This conversation changed. Please reopen it.')
    }
    const result = reply.source && !await consumeAnswer(store, communityId) ? paused : reply
    const createdAt = Date.now()
    await store.run(`INSERT INTO planstead.turns(conversation_id,id,plan_id,plan_name,question,answer,source,engine,created_at)
                     VALUES(?,?,?,?,?,?,?,?,?)`,
      conversationId, turnId, id, plan.name, question, result.text, result.source, result.engine, createdAt)
    return { ...result, id: turnId, planId: id, planName: plan.name, question, createdAt }
  })
}

export function chatRoutes(router: Router, store: Store, resolve: Resolve) {
  const sending = new Map<string, { request: string; promise: Promise<Turn> }>()
  router.post('/s/:key/ask', async (req, res) => {
    const input = ask.parse(req.body)
    const id = input.session.conversationId
    const request = digest(JSON.stringify([req.params.key, input]))
    const pending = sending.get(id)
    if (pending && pending.request !== request) throw new Problem(409, 'Please wait for the previous reply.')
    if (!pending && sending.size >= 32) throw new Problem(429, 'Chat is busy. Please try again shortly.')
    const promise = pending?.promise ?? answer(store, req.params.key, input, resolve).finally(() => sending.delete(id))
    sending.set(id, { request, promise })
    res.json(await promise)
  })

  router.post('/s/:key/history', async (req, res) => {
    const session = chatSession.parse(req.body)
    await resolve(req.params.key)
    const found = await verifySession(store, req.params.key, session)
    res.json(found ? await history(store, session.conversationId) : [])
  })

  router.get('/conversations/:id', async (req, res) => {
    const owner = (await signedIn(store, req)).id
    required(await store.get(
      `SELECT 1 FROM planstead.conversations v JOIN planstead.shortlists s ON s.token=v.token
       JOIN planstead.communities c ON c.id=s.community_id WHERE v.id=? AND c.account_id=?`, req.params.id, owner))
    res.json(await history(store, req.params.id))
  })
}
