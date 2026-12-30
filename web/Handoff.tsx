import { useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight, Check, CheckCircle2, Copy, QrCode, Send, Share2
} from 'lucide-react'
import QRCode from 'qrcode'
import type { ChatSession, Collection, Plan } from '../shared.ts'
import { api, rootFor, useAction } from './api'
import { getSession } from './chatSession'
import { Alert, formatArea, Modal } from './ui'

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

export function Contact({ data, path, message, close, session, plan }: {
  data: Collection; path: string; message: string; close: () => void
  session?: ChatSession
  plan?: Plan
}) {
  const { run, error, busy } = useAction()
  const [done, setDone] = useState(false)
  return <Modal title={done ? 'Request received' : 'Talk to the sales team'} close={close}>
    {done ? <div className="stack success">
      <CheckCircle2 size={38}/>
      <p>Your request is in the {data.name} inbox for {data.advisor}.</p>
      <button className="btn" onClick={close}>Back to your homes</button>
    </div> : <form className="stack" onSubmit={e => {
      e.preventDefault()
      const fields = Object.fromEntries(new FormData(e.currentTarget))
      void run(async () => {
        const identity = session ? { session } : { visitor: getSession(path).visitor }
        await api(path + '/contact', { ...fields, consent: fields.consent === 'on', ...identity, planId: plan?.id })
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
        <span>I agree to share {session ? 'my conversation, ' : ''}{plan ? 'my interest in ' + plan.name : 'these plans'} and my details with {data.advisor} for follow-up.</span>
      </label>
      <Alert message={error}/>
      <button className="btn" disabled={busy}>Send request <Send/></button>
    </form>}
  </Modal>
}
