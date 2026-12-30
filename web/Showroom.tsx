import { useEffect, useState } from 'react'
import {
  ArrowLeft, ArrowUpRight, Box, Columns2, Heart, MapPin, MessageCircle,
  QrCode, Send, Share2, X
} from 'lucide-react'
import { areaComparison, type Collection, type Plan, type SalesCollection } from '../shared.ts'
import { api, rootFor, useAction, useSalesFloor } from './api'
import { Contact, Handoff, ShareLink } from './Handoff'
import { Questions } from './Chat'
import { Alert, Brand, formatArea, Modal, ModelNotes, PlanSelect, Summary, Tour, Wait } from './ui'

type Selection = { data: Collection; path: string; community?: SalesCollection }

function Compare({ plans, base, start, close, walk }: {
  plans: Plan[]; base: string; start: Plan[]; close: () => void; walk: (plan: Plan) => void
}) {
  const [pair, setPair] = useState(start)
  const rows = [
    ['Area', (p: Plan) => formatArea(p.sqft)],
    ['Bedrooms', (p: Plan) => p.beds],
    ['Baths', (p: Plan) => p.baths],
    ['Facing', (p: Plan) => p.facing],
    ['RERA carpet', (p: Plan) => p.areas && formatArea(p.areas.carpet)],
    ['Balcony / sit-out', (p: Plan) => p.areas && formatArea(p.areas.balcony)],
    ['Common', (p: Plan) => p.areas && formatArea(p.areas.common)],
    ['External walls & shafts', (p: Plan) => p.areas && formatArea(p.areas.external)]
  ] as const
  const labels = [...new Set(pair.flatMap(plan => plan.rooms.map(room => room.label)))]
  return <Modal title={pair.length === 2 ? 'Compare floor plans' : 'Floor plan'} close={close} variant="compare">
    <div className="compare-scroll">
      <div className={'comparison ' + (pair.length === 1 ? 'single' : '')}>
        {pair.map((plan, index) => <div key={index}>
          <PlanSelect label={index ? 'Right plan' : 'Plan'} active={plan.id}
            plans={plans.filter(p => p.id !== pair[1-index]?.id)}
            onChange={id => setPair(pair.map((p, i) => index === i ? plans.find(opt => opt.id === id)! : p))}/>
          <img src={base + '/plans/' + plan.id + '/plan'} alt={plan.name + ' overhead view'}/>
          <button className="btn" onClick={() => walk(plan)}><Box/>Walk in 3D</button>
        </div>)}
      </div>
      {pair.length === 2 && <p className="notice">{areaComparison(pair)}</p>}
      <table className="spec">
        <thead><tr><th>Details</th>{pair.map(p => <th key={p.id}>{p.name}</th>)}</tr></thead>
        <tbody>
          {rows.map(([label, field]) => pair.some(p => field(p) !== undefined) && <tr key={label}>
            <td>{label}</td>{pair.map(p => <td key={p.id}>{field(p) ?? '—'}</td>)}
          </tr>)}
          {labels.map(label => <tr key={label}><td>{label}</td>{pair.map(plan => <td key={plan.id}>
            {plan.rooms.filter(r => r.label === label).map(r => r.value).join(' · ') || '—'}
          </td>)}</tr>)}
        </tbody>
      </table>
      <ModelNotes plans={pair}/>
    </div>
  </Modal>
}

type Panel = 'tour' | 'details' | 'compare' | 'share' | 'ask' | 'contact'

function Showroom({ data, path, community }: Selection) {
  const params = new URLSearchParams(location.search)
  const first = data.plans.find(p => p.id === params.get('plan') || p.page && String(p.page) === params.get('tour'))
  const [active, setActive] = useState<Plan>(first || data.plans[0])
  const [panel, setPanel] = useState<Panel | null>(first ? 'tour' : null)
  const [message, setMessage] = useState('')
  const [favorites, setFavorites] = useState<string[]>([])
  const buyer = !community
  const builder = community && !community.demo
  const chat = useAction()
  const samplePath = community?.sampleToken ? '/s/' + community.sampleToken : ''
  const [chatPath, setChatPath] = useState(buyer ? path : samplePath)
  const chatPlans = data.plans.slice(0, 12)
  function openChat() {
    void chat.run(async () => {
      if (builder && !chatPath) {
        const share = await api<{token: string}>(path + '/communities/' + community.id + '/share',
          { ids: chatPlans.map(p => p.id) })
        setChatPath('/s/' + share.token)
      }
      setPanel('ask')
    })
  }
  const back = rootFor(data.demo) + '/workspace?c=' + community?.id
  const base = '/api' + path
  const close = () => setPanel(null)
  const open = (name: Panel, plan: Plan) => { setActive(plan); setPanel(name) }
  function toggle(id: string) {
    setFavorites(list => list.includes(id) ? list.filter(item => item !== id) : [...list, id])
  }
  function favorite(plan: Plan) {
    const saved = favorites.includes(plan.id)
    return <button className="icon save" aria-pressed={saved}
      title={saved ? 'Remove from shortlist' : 'Add to shortlist'}
      aria-label={(saved ? 'Remove ' : 'Add ') + plan.name + (saved ? ' from shortlist' : ' to shortlist')}
      onClick={() => toggle(plan.id)}>
      <Heart fill={saved ? 'currentColor' : 'none'}/>
    </button>
  }
  const pair = favorites.map(id => data.plans.find(p => p.id === id)!)
  const compare = pair.length >= 2 ? pair.slice(0, 2) :
    [...pair, ...data.plans.filter(p => !favorites.includes(p.id))].slice(0, 2)
  const contact = (text: string) => { setMessage(text); setPanel('contact') }
  const share = <button className="btn" onClick={() => setPanel('share')}>
    {buyer ? <><Share2/>Share</> : <><QrCode/>Create QR<span className="wide-label"> code</span></>}
  </button>
  return <div className="showroom">
    <header className="portal-nav">
      <div className="wrap row spread">
        <Brand/>
        <div className="row">
          {!buyer && <a className="link-btn" href={back}><ArrowLeft/>Builder dashboard</a>}
          {buyer && <button className="link-btn" onClick={() => setPanel('share')}><Share2/>Share plans</button>}
        </div>
      </div>
    </header>
    <main className="wrap">
      <div className="showroom-head">
        <div>
          <div className="eyebrow">{buyer ? data.company + ' · Your saved homes' : data.demo ? 'Sample showroom' : 'Model home showroom'}</div>
          <h1>{data.name}</h1>
          <p className="row location"><MapPin/>{data.location}<span>·</span>{data.plans.length} {data.plans.length === 1 ? 'plan' : 'plans'}</p>
        </div>
        <div className="row actions">
          {data.plans.length > 1 && <button className="btn outline" onClick={() => setPanel('compare')}><Columns2/>Compare</button>}
          {(chatPath || (builder && community.hosted)) && <button className={buyer ? 'btn' : 'btn outline'} disabled={chat.busy}
            onClick={openChat}><MessageCircle/>Ask a question</button>}
          {samplePath && <a className="btn" href={samplePath}>Open buyer view <ArrowUpRight/></a>}
          {builder && (community.hosted ? share : <a className="btn" href={back + '&tab=settings'}>Enable sharing</a>)}
        </div>
      </div>
      <Alert message={chat.error}/>
      <div className={'plan-grid ' + (data.plans.length === 1 ? 'one-home' : '')}>
        {data.plans.map(plan => <article key={plan.id} className="plan-card">
          <div className="cover">
            <button className="model-img" onClick={() => open('details', plan)} aria-label={'Inspect ' + plan.name}>
              <img src={base + '/plans/' + plan.id + '/doll'} loading="lazy" alt={plan.name + ' furnished model'}/>
            </button>
            {community?.hosted && favorite(plan)}
          </div>
          <div className="card-description">
            <h2>{plan.name}</h2><Summary plan={plan}/>
            <div className="row spread">
              <button className="btn" onClick={() => open('tour', plan)}><Box/>Walk in 3D</button>
              <button className="link-btn" onClick={() => open('details', plan)}>Floor plan <ArrowUpRight/></button>
            </div>
          </div>
        </article>)}
      </div>
      {buyer && <div className="advisor row spread">
        <div><div className="eyebrow">Your sales contact</div><h2>{data.advisor}</h2></div>
        <button className="btn" onClick={() => contact('')}><Send/>Request follow-up</button>
      </div>}
      <ModelNotes plans={data.plans}/>
    </main>
    {favorites.length > 0 && <div className="selection-dock">
      <button className="icon" onClick={() => setFavorites([])} aria-label="Clear shortlist"><X/></button>
      <strong>{favorites.length} selected</strong>
      {favorites.length >= 2 && <button className="link-btn" onClick={() => setPanel('compare')}>Compare</button>}
      {builder && share}
    </div>}
    {panel === 'tour' && <Tour plans={data.plans} base={base} current={active} close={close}
      action={plan => buyer ? <button aria-label="Ask about this plan" className="icon" onClick={() => open('ask', plan)}><MessageCircle/></button> :
        community.hosted ? favorite(plan) : null}/>}
    {(panel === 'details' || panel === 'compare') && <Compare plans={data.plans} base={base}
      start={panel === 'compare' ? compare : [active]} close={close} walk={plan => open('tour', plan)}/>}
    {panel === 'share' && (builder ?
      <Handoff data={data} communityId={community.id} chosen={favorites} close={close}/> :
      <Modal title="Share your homes" close={close}><ShareLink url={location.origin + location.pathname} demo={data.demo}/></Modal>)}
    {panel === 'ask' && <Questions path={chatPath} data={{...data, plans: chatPlans}} showroom={!buyer}
      selected={chatPlans.includes(active) ? active : chatPlans[0]} close={close}/>}
    {panel === 'contact' && <Contact path={path} data={data} message={message} close={close}/>}
  </div>
}

export function SalesFloor({ demo, id }: { demo: boolean; id?: string }) {
  const { data, error } = useSalesFloor(demo, id)
  if (!data) return <Wait error={error}/>
  if (!data.plans.length) return <div className="wait"><p>Approve a plan to open the showroom.</p>
    <a className="btn" href={rootFor(demo) + '/workspace'}>Builder dashboard</a></div>
  return <Showroom path={rootFor(demo)} community={data} data={data}/>
}

export function Buyer({ token }: { token: string }) {
  const [data, setData] = useState<Collection>()
  const { run, error } = useAction()
  const path = '/s/' + encodeURIComponent(token)
  useEffect(() => { void run(async () => setData(await api<Collection>(path))) }, [path])
  return data ? <Showroom data={data} path={path}/> : <Wait error={error}/>
}
