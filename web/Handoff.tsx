import { useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight, Check, CheckCircle2, Copy, MessageCircle, QrCode, Send, Share2
} from 'lucide-react'
import QRCode from 'qrcode'
import type { Answer, Collection, Plan } from '../shared.ts'
import { api, rootFor, useAction } from './api'
import { Alert, formatArea, Modal, PlanSelect } from './ui'

export function ShareLink({ url, demo }: { url: string; demo: boolean }) {
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const { busy, error, run } = useAction()
  useEffect(() => {
    void run(async () => setQr(await QRCode.toDataURL(url, {
      width: 600, margin: 4, errorCorrectionLevel: 'M',
      color: { dark: '#122f2a', light: '#ffffff' }
    })))
  }, [url])
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      input.current?.select()
      setManual(true)
    }
  }
  return <div className="qr-result">
    {qr ? <img width="212" height="212" src={qr} alt="Scan to open this shortlist"/> : <div className="qr-space"/>}
    <p>Scan to open these homes on a phone.</p>
    <div className="copy-row">
      <input ref={input} type="text" readOnly value={url} aria-label="Shortlist URL" onFocus={e => e.target.select()}/>
      <button className="btn" onClick={copy}>{copied ? <Check/> : <Copy/>}{copied ? 'Copied' : 'Copy link'}</button>
    </div>
    {manual && <small>Copy the highlighted link from the field above.</small>}
    <div className="row spread">
      <a className="link-btn" target="_blank" rel="noreferrer" href={url}>Open buyer view <ArrowUpRight/></a>
      {navigator.share && <button className="link-btn" disabled={busy} onClick={() => run(async () => {
        try { await navigator.share({ title: 'Your saved homes', url }) }
        catch (err) { if (!(err instanceof DOMException) || err.name !== 'AbortError') throw err }
      })}><Share2/>Share</button>}
    </div>
    <Alert message={error}/>
    {demo && <small>These sample links are temporary. Use fictional contact details.</small>}
  </div>
}

export function Handoff({ data, communityId, chosen, close }: {
  data: Collection; communityId: string; chosen: string[]; close: () => void
}) {
  const [ids, setIds] = useState(chosen)
  const [url, setURL] = useState('')
  const { run, busy, error } = useAction()

  return <Modal close={close} title={url ? 'Take these homes with you' : 'Share with a buyer'}>
    {url ? <ShareLink url={url} demo={data.demo}/> : <form className="stack" onSubmit={e => {
      e.preventDefault()
      const advisor = new FormData(e.currentTarget).get('advisor')
      void run(async () => {
        const path = rootFor(data.demo) + '/communities/' + communityId + '/share'
        const result = await api<{token: string}>(path, { ids, advisor })
        setURL(window.location.origin + '/s/' + result.token)
      })
    }}>
      <div className="check-list">
        {data.plans.map(plan => <label key={plan.id} className="check">
          <input type="checkbox" checked={ids.includes(plan.id)}
            disabled={ids.length >= 12 && !ids.includes(plan.id)}
            onChange={e => setIds(e.target.checked ? [...ids, plan.id] : ids.filter(id => id !== plan.id))}/>
          {plan.name}<small>{formatArea(plan.sqft)}</small>
        </label>)}
      </div>
      <label>Sales contact shown to buyers
        <input name="advisor" required maxLength={90} defaultValue={data.advisor}/>
      </label>
      <Alert message={error}/>
      <button className="btn" disabled={busy || !ids.length}><QrCode/>Create QR code {ids.length > 0 && '· ' + ids.length}</button>
    </form>}
  </Modal>
}

export function Questions({ data, selected, path, close, contact }: {
  data: Collection; selected: Plan; path: string; close: () => void; contact: (message: string) => void
}) {
  const [active, setActive] = useState(selected.id)
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<(Answer & { question: string })>()
  const { run, busy, error, clear } = useAction()
  const plan = data.plans.find(p => p.id === active)!
  const suggestions = ['How large is this plan?', 'How many bedrooms and bathrooms?']
  if (data.plans.length === 2) suggestions.push('What’s the difference in area?')
  if (plan.page) suggestions.splice(1, 1, 'How big is the living room?', 'Is the kitchen included?')
  if (data.suggestions?.length) suggestions.push(...data.suggestions.slice(0, 3))
  function ask(query: string) {
    if (!query.trim()) return
    void run(async () => {
      const result = await api<Answer>(path + '/ask', { id: active, question: query })
      setAnswer({ ...result, question: query })
      setQuestion('')
    })
  }
  return <Modal title="Ask about a plan" close={close}>
    <div className="stack">
      <fieldset disabled={busy}>
        <PlanSelect plans={data.plans} active={active} label="Ask about" onChange={id => {
          setActive(id); setAnswer(undefined); setQuestion(''); clear()
        }}/>
      </fieldset>
      {answer && <div className="reply" aria-live="polite">
        <strong>{answer.question}</strong>
        <p>{answer.text}</p>
        {answer.source && <small>{answer.source}</small>}
      </div>}
      <div className="pills">
        {suggestions.map(item => <button key={item} className="suggestion" disabled={busy} onClick={() => ask(item)}>{item}</button>)}
      </div>
      <form className="copy-row" onSubmit={event => { event.preventDefault(); ask(question) }}>
        <input value={question} onChange={e => setQuestion(e.target.value)} maxLength={500}
          placeholder="What would you like to know?" aria-label="Question"/>
        <button className="btn" aria-label="Send question" disabled={busy || !question.trim()}><Send/></button>
      </form>
      <Alert message={error}/>
      <button className="link-btn" onClick={() => contact(plan.name + ' — ' + (question || answer?.question || ''))}>
        <MessageCircle/>Ask {data.advisor}
      </button>
    </div>
  </Modal>
}

export function Contact({ data, path, message, close }: {
  data: Collection; path: string; message: string; close: () => void
}) {
  const { run, error, busy } = useAction()
  const [done, setDone] = useState(false)
  return <Modal title={done ? 'Request received' : 'Talk to the sales team'} close={close}>
    {done ? <div className="stack success">
      <CheckCircle2 size={38}/>
      <p>Your question and selected plans are in the {data.name} inbox for {data.advisor}.</p>
      <button className="btn" onClick={close}>Back to your homes</button>
    </div> : <form className="stack" onSubmit={e => {
      e.preventDefault()
      const fields = Object.fromEntries(new FormData(e.currentTarget))
      void run(async () => {
        await api(path + '/contact', { ...fields, consent: fields.consent === 'on' })
        setDone(true)
      })
    }}>
      {data.demo && <p className="notice">Sample inbox only. Use fictional contact details.</p>}
      <label>Name<input name="name" autoComplete="name" required maxLength={90}/></label>
      <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254}/></label>
      <label>Phone (optional)<input name="phone" type="tel" autoComplete="tel" maxLength={32}/></label>
      <label>Question or visit request
        <textarea name="message" required defaultValue={message} minLength={2} maxLength={2000}
          rows={3} placeholder="Can we visit this weekend?"/>
      </label>
      <label className="check align-start"><input type="checkbox" name="consent" required/>
        <span>I agree to share these plans and my details with {data.advisor} for follow-up.</span>
      </label>
      <Alert message={error}/>
      <button className="btn" disabled={busy}>Send request <Send/></button>
    </form>}
  </Modal>
}
