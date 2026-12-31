import { useRef, useState } from 'react'
import { Check, Code2, Copy, MessageCircle, MessagesSquare } from 'lucide-react'
import type { Community, Conversation, Lead, Plan, Turn, Widget } from '../shared.ts'
import { api, useAction } from './api'
import { Transcript } from './Chat'
import { Alert, Modal } from './ui'

function Installation({ widget }: { widget: Widget }) {
  const snippet = '<script defer src="' + location.origin + '/widget.js?site=' + widget.token + '"></script>'
  const [copied, setCopied] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(snippet)
      setCopied('Copied')
    } catch {
      input.current?.select()
      setCopied('Copy the selected code')
    }
  }
  return <section className="stack installation">
    <div>
      <h3>Install on your website</h3>
      <p>Paste this script once before the closing <code>&lt;/body&gt;</code> tag on {widget.origin}.
        The chat button opens in the bottom right.</p>
    </div>
    <textarea aria-label="Embed code" value={snippet} readOnly ref={input} rows={3} onFocus={e => e.target.select()}/>
    <button className="btn" type="button" onClick={copy}>
      {copied ? <Check/> : <Copy/>}{copied || 'Copy embed code'}
    </button>
    {location.hostname.endsWith('.preview.devinapps.com') && <small>
      This private preview requires Devin sign-in. Use a publicly accessible Planstead address for your buyers.
    </small>}
  </section>
}

export function WebsiteChat({ community, path, widget, plans, refresh, settings, floorPlans, model }: {
  community: Community; path: string; widget?: Widget; plans: Plan[]
  refresh: () => Promise<unknown>; settings: () => void; floorPlans: () => void; model: string | null
}) {
  const [ids, select] = useState(widget?.ids ?? plans.slice(0, 12).map(p => p.id))
  const [origin, change] = useState(widget?.origin || '')
  const { busy, error, run } = useAction()
  const route = path + '/communities/' + community.id + '/widget'
  if (!community.hosted || !plans.length) return <div className="surface settings stack">
    <h3>Chat with buyers after hours</h3>
    {!community.hosted ? <>
      <p>Enable personalized hosting to give buyers a chat button on your website and let them contact {community.advisor}.</p>
      <button className="btn" onClick={settings}>Hosting &amp; FAQs</button>
    </> : <>
      <p>Review and approve a 3D tour to include it in your website chat.</p>
      <button className="btn" onClick={floorPlans}>Open floor plans</button>
    </>}
  </div>
  return <div className="widget-setup">
    <div className="surface stack">
      <form className="stack" onSubmit={event => {
        event.preventDefault()
        void run(async () => {
          const saved = await api<Widget>(route, { origin, ids }, 'PUT')
          change(saved.origin)
          await refresh()
        })
      }}>
        <div>
          <h3>Connect your website</h3>
          <p>Buyers can ask about selected homes, open a tour or request a visit with {community.advisor}.
            Conversations appear in your Buyer inbox.</p>
        </div>
        <label>Website URL
          <input type="url" required placeholder="https://www.example.com" value={origin}
            maxLength={2048} onChange={e => change(e.target.value)}/>
        </label>
        <fieldset className="check-list">
          <legend>Approved plans · Choose up to 12</legend>
          {plans.map(plan => <label key={plan.id} className="check">
            <input type="checkbox" checked={ids.includes(plan.id)} disabled={!ids.includes(plan.id) && ids.length >= 12}
              onChange={e => select(e.target.checked ? [...ids, plan.id] : ids.filter(id => id !== plan.id))}/>
            {plan.name}
          </label>)}
        </fieldset>
        <small>{model ? 'Uses ' + model + ' with approved plan details and FAQs.' : 'Using local plan and FAQ matching.'}
          {widget && ' Changing the website or plan list replaces your current embed code.'}</small>
        <Alert message={error}/>
        <div className="row spread">
          <button className="btn outline" disabled={busy || !ids.length}><Code2/>{widget ? 'Update embed code' : 'Create embed code'}</button>
          {widget && <button className="link-btn" type="button" disabled={busy} onClick={() => run(async () => {
            await api(route, undefined, 'DELETE')
            await refresh()
          })}>Disable website chat</button>}
        </div>
      </form>
      {widget && <Installation key={widget.token} widget={widget}/>}
    </div>
    <div className="widget-preview">
      {widget ? <>
        <h3>Live preview</h3>
        <p>Test messages are saved to your inbox.</p>
        <iframe title="Website chat preview" src={'/widget/' + widget.token + '?preview'}/>
      </> : <>
        <MessagesSquare size={34} strokeWidth={1.5}/>
        <h3>Preview your chat here</h3>
        <p>Enter your website and create the embed code to try it.</p>
      </>}
    </div>
  </div>
}

export function Conversations({ path, conversations, leads }: {
  path: string; conversations: Conversation[]; leads: Lead[]
}) {
  const [selected, setSelected] = useState<Conversation>()
  const [turns, setTurns] = useState<Turn[]>([])
  const { busy, error, run } = useAction()
  const lead = leads.find(l => l.id === selected?.leadId)
  if (!conversations.length) return null
  return <section className="inbox-threads stack">
    <h3>Conversations · {conversations.length}</h3>
    <Alert message={error}/>
    <div className="surface">
      {conversations.map(thread => {
        const contact = leads.find(l => l.id === thread.leadId)
        return <button key={thread.id} className="thread" disabled={busy} onClick={() => run(async () => {
          setTurns(await api<Turn[]>(path + '/conversations/' + thread.id))
          setSelected(thread)
        })}>
          <MessageCircle size={21}/>
          <div className="grow">
            <strong>{contact?.name || 'Visitor'} · {thread.plan}</strong>
            <span>{thread.lastQuestion}</span>
            <small>{thread.channel} · {new Date(thread.lastAt).toLocaleString()} · {thread.count} {thread.count === 1 ? 'question' : 'questions'}</small>
          </div>
          <small>{contact ? contact.status : thread.unanswered ? 'Needs an answer' : 'Answered'}</small>
        </button>
      })}
    </div>
    {selected && <Modal title={lead?.name || 'Visitor conversation'} close={() => setSelected(undefined)}>
      <div className="stack">
        <small>{selected.channel} · {selected.advisor} · {new Date(selected.lastAt).toLocaleString()}</small>
        {lead && <div className="notice">
          <strong>{lead.status} · {lead.name}</strong>
          <p>{lead.message}</p>
          <a className="link-btn" href={'mailto:' + encodeURIComponent(lead.email)}>{lead.email}</a>
        </div>}
        <Transcript turns={turns}/>
      </div>
    </Modal>}
  </section>
}
