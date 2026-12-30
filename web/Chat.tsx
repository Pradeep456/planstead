import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, LoaderCircle, MessageCircle, Plus, Send, X } from 'lucide-react'
import type { ChatSession, Collection, Plan, Turn } from '../shared.ts'
import { api, useAction } from './api'
import { Contact } from './Handoff'
import { Alert, Modal, PlanSelect } from './ui'

const sessions = new Map<string, ChatSession>()

function chatId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // Non-secure browser contexts still provide getRandomValues.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

// A shortlist URL can be passed around. Keep chat access separate from the URL,
// scoped to one tab, and usable even if third-party storage is blocked.
function getSession(path: string, reset = false): ChatSession {
  const key = 'planstead:chat:' + path
  if (!reset) {
    const active = sessions.get(key)
    if (active) return active
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) || 'null')
      if (saved?.visitor && saved?.conversationId) return saved
    } catch { /* Use memory in restricted frames. */ }
  }
  const next = { visitor: chatId(), conversationId: chatId() }
  sessions.set(key, next)
  try { sessionStorage.setItem(key, JSON.stringify(next)) } catch { /* Memory only. */ }
  return next
}

export function Transcript({ turns }: { turns: Turn[] }) {
  return turns.map(turn => <div className="exchange" key={turn.id}>
    <div className="bubble buyer-question"><small>{turn.planName}</small>{turn.question}</div>
    <div className="bubble answer">
      <p>{turn.text}</p>
      <small>{turn.source ? (turn.engine === 'gemini' ? 'Gemini' : 'Planstead') + ' · ' + turn.source : 'Sales follow-up'}</small>
    </div>
  </div>)
}

type ChatProps = {
  data: Collection
  selected: Plan
  path: string
  showroom?: boolean
  embedded?: boolean
}

function Chat({ data, path, selected, showroom, embedded }: ChatProps) {
  const [session, setSession] = useState(() => getSession(path))
  const [active, setActive] = useState(selected.id)
  const [turns, setTurns] = useState<Turn[]>([])
  const [question, setQuestion] = useState('')
  const [sending, setSending] = useState('')
  const [contact, setContact] = useState<string>()
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const retry = useRef<{ id: string; question: string; turnId: string } | null>(null)
  const { busy, error, run, clear } = useAction()
  const plan = data.plans.find(p => p.id === active)!
  const last = turns.at(-1)
  const handoff = last && !last.source && last.planId === active
  const suggestions = ['How large is this plan?', plan.page ? 'Is the kitchen included?' : 'How many bedrooms?']
  if (data.plans.length === 2) suggestions.push('What’s the difference in area?')
  if (data.suggestions?.length) suggestions.push(...data.suggestions.slice(0, 2))

  useEffect(() => {
    void run(async () => {
      const history = await api<Turn[]>(path + '/history', session)
      setTurns(history)
      if (embedded && history.length) setActive(history.at(-1)!.planId)
    })
  }, [path, session])
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [turns, sending])

  function ask(value: string) {
    const query = value.trim()
    if (!query || busy) return
    void run(async () => {
      const message = retry.current?.question === query && retry.current.id === active ?
        retry.current : { id: active, question: query, turnId: chatId() }
      retry.current = message
      setSending(query)
      setQuestion('')
      try {
        const result = await api<Turn>(path + '/ask', { ...message, session, showroom })
        setTurns(list => [...list, result])
        retry.current = null
      } catch (err) {
        setQuestion(query)
        throw err
      } finally {
        setSending('')
        input.current?.focus()
      }
    })
  }

  return <div className="chat">
    <div className="chat-controls">
      {data.plans.length > 1 ? <fieldset disabled={busy}>
        <PlanSelect plans={data.plans} active={active} label="Ask about" onChange={id => {
          setActive(id); setQuestion(''); clear()
        }}/>
      </fieldset> : <strong>{plan.name}</strong>}
      {(turns.length > 0 || error) && <button className="link-btn" disabled={busy} onClick={() => {
        setTurns([])
        setQuestion('')
        retry.current = null
        setSession(getSession(path, true))
      }}><Plus/>New chat</button>}
      {embedded && <a className="link-btn" href={path + '?plan=' + active} target="_blank" rel="noreferrer">
        3D tour <ArrowUpRight/>
      </a>}
    </div>
    <div ref={log} className="chat-log" role="log" aria-label="Messages" aria-live="polite">
      <div className="bubble answer welcome">
        <strong>Welcome to {data.name}.</strong>
        <p>Ask about room sizes, layouts or included features. I’ll use the builder’s approved information.</p>
        <small>AI-assisted chat. {data.advisor} can review this conversation.</small>
      </div>
      <Transcript turns={turns}/>
      {sending && <><div className="bubble buyer-question">{sending}</div>
        <div className="bubble answer"><LoaderCircle size={16} className="spinner"/> Checking plan details…</div></>}
      {!turns.length && !sending && <div className="pills">
        {[...new Set(suggestions)].map(item => <button key={item} className="suggestion" disabled={busy}
          onClick={() => ask(item)}>{item}</button>)}
      </div>}
    </div>
    <div className="chat-compose">
      <Alert message={error}/>
      <form className="copy-row" onSubmit={e => { e.preventDefault(); ask(question) }}>
        <input ref={input} value={question} onChange={e => setQuestion(e.target.value)} maxLength={500}
          readOnly={Boolean(sending)} placeholder="Ask about this home…" aria-label="Question"/>
        <button className="btn" aria-label="Send question" disabled={busy || !question.trim()}><Send/></button>
      </form>
      <button className={handoff ? 'btn' : 'link-btn'} disabled={busy} onClick={() => {
        const message = question.trim() || (last?.planId === active ? last.question : '')
        setContact(message ? plan.name + ' — ' + message : '')
      }}><MessageCircle/>{handoff ? 'Send question to ' : 'Contact '}{data.advisor}</button>
    </div>
    {contact !== undefined && <Contact data={data} path={path} message={contact}
      plan={embedded || showroom ? plan : undefined}
      session={turns.length ? session : undefined} close={() => setContact(undefined)}/>}
  </div>
}

export function Questions({ close, ...props }: ChatProps & { close: () => void }) {
  return <Modal title="Ask about a plan" variant="chat-modal" close={close}>
    <Chat {...props}/>
  </Modal>
}

export function ChatFrame({ token }: { token: string }) {
  const [data, setData] = useState<Collection>()
  const { error, run } = useAction()
  const path = '/s/' + encodeURIComponent(token)
  const preview = new URLSearchParams(location.search).has('preview')
  function close() {
    window.parent.postMessage({ type: 'planstead:close' }, '*')
  }
  useEffect(() => {
    void run(async () => setData(await api<Collection>(path)))
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) close()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [path])
  return <main className="chat-frame">
    <div className="frame-heading">
      <div><small>{data?.company || 'Planstead'}</small><h1>{data?.name || 'Ask about a plan'}</h1></div>
      {window.parent !== window && !preview && <button className="icon" aria-label="Close chat" onClick={close}><X/></button>}
    </div>
    {data && <Chat path={path} data={data} selected={data.plans[0]} embedded/>}
    {!data && !error && <p role="status">Opening chat…</p>}
    <Alert message={error}/>
  </main>
}
