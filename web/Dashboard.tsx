import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowUpRight, Box, Building2, ChevronDown, CircleCheck, Clock, Download, FileText,
  FolderOpen, Inbox, Layers, LogOut, Mail, MessageCircle, Phone, Plus, QrCode, Settings2, X
} from 'lucide-react'
import { leadStatuses, type BuilderPlan, type Lead, type Source, type Workspace } from '../shared.ts'
import { Vision } from './Vision'
import { api, rootFor, useAction, useWorkspace } from './api'
import { Alert, Brand, Modal, ModelNotes, Summary, Tour, Wait } from './ui'
import { AddPlan, CommunityForm, Review } from './WorkspaceForms'
import { Handoff } from './Handoff'
import { Designs } from './Designs'
import { Conversations, WebsiteChat } from './WebsiteChat'

function Empty({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return <div className="empty">
    <div className="empty-icon">{icon}</div>
    <h2>{title}</h2>
    <div>{children}</div>
  </div>
}

function InboxList({ leads, path, refresh }: { leads: Lead[]; path: string; refresh?: () => Promise<unknown> }) {
  const { busy, run, error } = useAction()
  if (!leads.length) return <Empty icon={<Inbox/>} title="No inquiries yet">
    <p>When buyers request a visit or ask for follow-up from their shared plans, their details will appear here.</p>
  </Empty>
  return <div className="stack">
    <Alert message={error}/>
    {leads.map(lead => <article className="surface lead" key={lead.id}>
      <div className="row spread">
        <div><h3>{lead.name}</h3><small>{new Date(lead.createdAt).toLocaleString()} · {lead.advisor}</small></div>
        {refresh ? <div className="select">
          <select value={lead.status} disabled={busy} aria-label={'Inquiry status for ' + lead.name}
            onChange={e => {
              const status = e.target.value
              void run(async () => {
                await api(path + '/leads/' + lead.id, { status }, 'PATCH')
                await refresh()
              })
            }}>
            {leadStatuses.map(status => <option key={status}>{status}</option>)}
          </select><ChevronDown/>
        </div> : <small>{lead.status}</small>}
      </div>
      <div className="pills">{lead.plans.map((name, i) => <span key={i}>{name}</span>)}</div>
      <p className="inquiry">{lead.message}</p>
      <div className="row">
        <a className="link-btn" href={'mailto:' + encodeURIComponent(lead.email)}><Mail/>{lead.email}</a>
        {lead.phone && <a className="link-btn" href={'tel:' + lead.phone}><Phone/>{lead.phone}</a>}
      </div>
    </article>)}
  </div>
}

function Submissions({ path, sources, plans, communityId, finish, workspace, refresh }: {
  workspace: Workspace; refresh: () => Promise<unknown>
  path: string; sources: Source[]; plans: BuilderPlan[]; communityId: string; finish: (text: string) => Promise<void>
}) {
  const { busy, run, error } = useAction()
  if (!sources.length) return <Empty icon={<FolderOpen/>} title="No submissions">
    <p>Add a floor plan to submit a PDF or project page for review.</p>
  </Empty>
  return <div className="stack">
    <Alert message={error}/>
    {sources.map(source => {
      const prepared = plans.filter(plan => plan.sourceId === source.id)
      return <article className="surface source" key={source.id}>
        <div className="row">
          <FileText/>
          <div className="grow">
            <h3>{source.title}</h3>
            <small>{new Date(source.createdAt).toLocaleDateString()} · {source.designs.length ?
              source.designs.length + ' floor plans · ' + prepared.length + ' modeled' : prepared.length ?
              prepared.length + ' modeled' : source.links.length ? 'Choose a PDF below' : 'Pending manual review'}</small>
          </div>
          {source.kind === 'pdf' && <a className="icon" aria-label="Download submitted PDF" href={'/api' + path + '/sources/' + source.id}><Download/></a>}
        </div>
        {source.kind === 'pdf' && <Vision path={path} workspace={workspace} refresh={refresh} source={source}/>}
        {source.links.map(url => <div className="source-link row" key={url}>
          <a className="grow" target="_blank" rel="noreferrer" href={url}>{url}</a>
          <button className="btn outline" disabled={busy} onClick={() => run(async () => {
            await api(path + '/communities/' + communityId + '/sources', { url })
            await finish('Selected PDF saved for modeling.')
          })}>Add PDF</button>
        </div>)}
      </article>
    })}
  </div>
}

const nav = [
  { id: 'plans', text: 'Floor plans', short: 'Plans', icon: Layers },
  { id: 'sources', text: 'Submissions', short: 'Sources', icon: FolderOpen },
  { id: 'leads', text: 'Buyer inbox', short: 'Inbox', icon: Inbox },
  { id: 'chat', text: 'Website chat', short: 'Chat', icon: MessageCircle },
  { id: 'settings', text: 'Hosting & FAQs', short: 'Settings', icon: Settings2 }
] as const
type Tab = typeof nav[number]['id']
type Dialog = 'community' | 'add' | 'share' | 'review' | 'tour' | 'conversion'

export function Dashboard({ demo }: {demo: boolean}) {
  const path = rootFor(demo)
  const tabs = demo ? nav.filter(item => item.id === 'plans' || item.id === 'leads') : nav
  const params = new URLSearchParams(location.search)
  const [selected, setSelected] = useState(params.get('c'))
  const [tab, choose] = useState<Tab>(tabs.find(t => t.id === params.get('tab'))?.id || 'plans')
  const [dialog, open] = useState<Dialog | null>(null)
  const [current, setCurrent] = useState<BuilderPlan>()
  const [notice, notify] = useState('')
  const { data, error, load } = useWorkspace(demo)
  const action = useAction()
  const community = data?.communities.find(c => c.id === selected) || data?.communities[0]
  useEffect(() => {
    if (!community) return
    window.history.replaceState(null, '', path + '/workspace?c=' + community.id + '&tab=' + tab)
  }, [community, path, tab])
  useEffect(() => {
    function update() {
      if (!dialog && tab !== 'settings' && tab !== 'chat') void action.run(load)
    }
    window.addEventListener('focus', update)
    return () => window.removeEventListener('focus', update)
  }, [dialog, tab, load])
  if (!data) return <Wait error={error}/>
  const plans = data.plans.filter(p => community && p.communityIds.includes(community.id))
  const approved = plans.filter(p => p.status === 'approved')
  const existing = data.plans.filter(p => p.status === 'approved' && !plans.includes(p))
  const leads = data.leads.filter(lead => lead.communityId === community?.id)
  const conversations = data.conversations.filter(thread => thread.communityId === community?.id)
  const unread = leads.filter(lead => lead.status === 'New').length
  const sources = data.sources.filter(source => source.communityId === community?.id)
  const catalogs = sources.filter(source => source.designs.length)
  const planTab = tab === 'plans' || tab === 'sources'
  const close = () => open(null)
  function changeTab(next: Tab) {
    choose(next)
    notify('')
    action.clear()
  }
  async function finish(next: Tab, text: string) {
    await load()
    close()
    changeTab(next)
    notify(text)
  }
  async function created(id: string) {
    setSelected(id)
    await finish('plans', 'Community created. Add your first floor plan.')
  }
  function canReview(plan: BuilderPlan) {
    return !demo && plan.status === 'preview'
  }
  async function preview(id: string) {
    const fresh = await load()
    const plan = fresh?.plans.find(p => p.id === id)
    if (!plan) throw new Error('Refresh the dashboard to view your model.')
    setCurrent(plan)
    notify('')
    open(canReview(plan) ? 'conversion' : 'tour')
  }
  const builderPrompt = <div className="notice row">
    <span className="grow">This sample is read-only. Sign in to add communities and floor plans.</span>
    <a className="link-btn" href="/workspace">Builder login <ArrowUpRight/></a>
  </div>

  return <div className="dashboard">
    <header className="portal-nav">
      <div className="wrap row spread">
        <Brand/>
        <div className="row">
          <span className="account-label">{demo ? 'Sample workspace' : data.account.company}</span>
          {demo ?
            <a className="btn" href="/signup">Create account <ArrowUpRight/></a> :
            <button className="link-btn" onClick={() => action.run(async () => {
              await api('/logout', {})
              window.location.assign('/')
            })}><LogOut/>Sign out</button>}
        </div>
      </div>
    </header>
    <main className="wrap">
      <Alert message={action.error}/>
      {!community && demo && builderPrompt}
      {!community && !demo && <div className="first-run">
        <div>
          <div className="eyebrow">Builder dashboard</div>
          <h1>Your first community</h1>
          <p>Start with a name and sales contact. Next, upload a floor plan or find one on your website.</p>
          <a href="/demo/workspace" className="link-btn">Explore a sample workspace <ArrowUpRight/></a>
        </div>
        <div className="surface"><CommunityForm path={path} saved={created}/></div>
      </div>}
      {community && <>
        <div className="community-bar row spread">
          <div className="row">
            <div className="select">
              <Building2/>
              <select aria-label="Change community" value={community.id} onChange={e => {
                setSelected(e.target.value); changeTab('plans')
              }}>
                {data.communities.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select><ChevronDown/>
            </div>
            {!demo && <button className="link-btn" onClick={() => open('community')}><Plus/>Community</button>}
          </div>
          {approved.length > 0 && <div className="row">
            {!demo && community.hosted && <button className="btn outline" onClick={() => open('share')}><QrCode/>Create QR</button>}
            <a className="btn" href={path + '/showroom/' + community.id}>Open showroom <ArrowUpRight/></a>
          </div>}
        </div>
        <nav className="section-tabs" aria-label="Community">
          {tabs.map(item => <button key={item.id} aria-pressed={item.id === tab}
            onClick={() => { changeTab(item.id); if (item.id === 'leads') void action.run(load) }}>
            <item.icon/><span className="wide-label">{item.text}</span><span className="short-label">{item.short}</span>
            {item.id === 'leads' && unread > 0 && <b>{unread}</b>}
          </button>)}
        </nav>
        <div className="row spread board-title">
          <div>
            <h1>{nav.find(t => t.id === tab)?.text}</h1>
            <p>{community.name} · {community.location}</p>
          </div>
          {!demo && planTab &&
            <button className="btn" onClick={() => open('add')}><Plus/>Add plan</button>}
          {tab === 'leads' && <button className="btn outline" disabled={action.busy} onClick={() => action.run(load)}>Refresh</button>}
        </div>
        {demo && builderPrompt}
        {notice && <div className="notice row" role="status"><CircleCheck/><span className="grow">{notice}</span>
          <button onClick={() => notify('')} aria-label="Dismiss" className="icon"><X/></button></div>}
        {!demo && tab === 'plans' && !plans.length && !catalogs.length &&
          <Empty icon={sources.length ? <Clock/> : <Layers/>} title={sources.length ? 'Waiting for previews' : 'Add your first plan'}>
            {sources.length ? <><p>The modeling team will review your submissions.</p>
              <button className="link-btn" onClick={() => changeTab('sources')}>Check submissions <ArrowUpRight/></button></> :
              <p>Submit a PDF or a project URL. Your 3D models will appear here for review and download.</p>}
          </Empty>}
        {tab === 'plans' && plans.length > 0 && <>
            <div className="library">{plans.map(plan => <article className="plan-row surface" key={plan.id}>
              <img src={'/api' + path + '/plans/' + plan.id + '/doll'} alt=""/>
              <div className="grow">
                <h3>{plan.name}</h3>
                <Summary plan={plan}/>
                {plan.feedback && <p className="muted">{plan.feedback}</p>}
              </div>
              <span className={'state ' + plan.status}>
                {plan.status === 'approved' ? 'Ready' : plan.status === 'changes' ? 'Changes requested' : 'In review'}
              </span>
              <div className="row">
                <button className="link-btn" onClick={() => {
                  setCurrent(plan); open(canReview(plan) ? 'review' : 'tour')
                }}><Box/>{canReview(plan) ? 'Review' : 'Preview'}</button>
                {!demo && plan.status === 'approved' && <a className="btn outline" href={'/api' + path + '/plans/' + plan.id + '/download'}>
                  <Download/>Download
                </a>}
              </div>
            </article>)}</div>
            <ModelNotes plans={plans}/>
          </>}
        {!demo && tab === 'plans' && catalogs.map(source =>
          <Designs key={source.id} path={path} source={source} refresh={load} preview={preview} workspace={data}/>)}
        {tab === 'sources' && <Submissions path={path} sources={sources} plans={plans} communityId={community.id}
          workspace={data} refresh={load} finish={text => finish('sources', text)}/>}
        {tab === 'leads' && <>
          <Conversations key={community.id} path={path} conversations={conversations} leads={leads}/>
          {conversations.length > 0 && <h3 className="follow-ups">Follow-up requests · {leads.length}</h3>}
          {(leads.length > 0 || !conversations.length) && <InboxList leads={leads} path={path} refresh={demo ? undefined : load}/>}
        </>}
        {tab === 'chat' && <WebsiteChat key={community.id} path={path} community={community} plans={approved}
          refresh={load} model={data.model} settings={() => changeTab('settings')}
          widget={data.widgets.find(widget => widget.communityId === community.id)}/>}
        {tab === 'settings' && <div className="surface settings">
          <CommunityForm key={community.id} path={path} current={community} saved={() => finish('settings', 'Community settings saved.')}/>
        </div>}

        {!demo && <>
          {dialog === 'share' && <Handoff close={close} data={{ ...community, demo, company: data.account.company, plans: approved }}
            chosen={[]} communityId={community.id}/>}
          {dialog === 'community' && <Modal title="New community" close={close}><CommunityForm path={path} saved={created}/></Modal>}
          {dialog === 'add' && <AddPlan path={path + '/communities/' + community.id} finish={finish} close={close} existing={existing}/>}
          {(dialog === 'review' || dialog === 'conversion') && current &&
            <Review plan={current} path={path} close={close} startInTour={dialog === 'conversion'}
              finish={text => finish('plans', text)}/>}
        </>}
        {dialog === 'tour' && current && <Tour current={current} base={'/api' + path} plans={[current]} close={close}/>}
      </>}
    </main>
  </div>
}
