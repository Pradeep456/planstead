import { useState } from 'react'
import { ArrowUpRight, Box, Expand, LoaderCircle, RefreshCw } from 'lucide-react'
import type { Design, Source, Workspace } from '../shared.ts'
import { Vision } from './Vision'
import { api, useAction } from './api'
import { Alert, Modal } from './ui'

type CatalogProps = {
  path: string
  source: Source
  workspace: Workspace
  refresh: () => Promise<unknown>
  preview: (id: string) => Promise<void>
}

function DesignCard({ design, path, source, refresh, preview, workspace }: CatalogProps & { design: Design }) {
  const [floor, setFloor] = useState(1)
  const [expanded, setExpanded] = useState(false)
  const { busy, run, error } = useAction()
  const endpoint = path + '/designs/' + design.id
  const sheet = <img src={'/api' + endpoint + '/floors/' + floor} alt={design.name + ', floor ' + floor}/>
  const switcher = <div className="segments" aria-label={design.name + ' floor'}>
    {['First floor', 'Second floor'].map((label, index) =>
      <button key={label} aria-pressed={floor === index + 1} onClick={() => setFloor(index + 1)}>{label}</button>)}
  </div>
  const origin = <a className="link-btn" href={design.url + '#InteractiveFloorPlan'} target="_blank" rel="noreferrer">
    Source <ArrowUpRight/>
  </a>
  async function openModel() {
    const id = design.planId || (await api<{ id: string }>(endpoint + '/convert', {})).id
    await preview(id)
    setExpanded(false)
  }
  const action = design.convertible || design.planId ?
    <button className="btn" disabled={busy} onClick={() => run(openModel)}>
      {busy ? <><LoaderCircle className="spinner"/>Opening 3D…</> :
        <><Box/>{design.planId ? 'Open 3D tour' : 'Convert to 3D'}</>}
    </button> : null
  return <article className="design-card" aria-label={design.name}>
    {design.hasDrawings ? <button className="drawing-preview" onClick={() => setExpanded(true)}
      aria-label={'Enlarge ' + design.name + ' drawing'}>{sheet}<span className="icon"><Expand/></span>
    </button> : <div className="drawing-preview"><p>Drawings unavailable</p></div>}
    <div className="design-body">
      <div className="row spread"><h3>{design.name}</h3>{origin}</div>
      <div className="summary"><span>{design.area} sq ft</span><span>{design.beds} bed</span><span>{design.baths} bath</span></div>
      {design.hasDrawings && switcher}
      {design.hasDrawings && <Vision path={path} design={design} source={source} workspace={workspace}
        refresh={refresh} convert={design.convertible && !design.planId ? openModel : undefined}/>}
      {action || (design.hasDrawings ?
        <button className="btn outline" onClick={() => setExpanded(true)}>View drawings</button> :
        <button className="btn outline" disabled={busy} onClick={() => run(async () => {
          await api(path + '/communities/' + source.communityId + '/sources', { url: source.title })
          await refresh()
        })}><RefreshCw/> {busy ? 'Checking…' : 'Retry import'}</button>)}
      {!expanded && <Alert message={error}/>}
    </div>
    {expanded && <Modal title={design.name} variant="drawing-modal" close={() => setExpanded(false)}>
      {switcher}
      <div className="drawing-full">{sheet}</div>
      <div className="row spread">
        <small>{design.area} sq ft · {design.beds} bed · {design.baths} bath{design.garage && ' · ' + design.garage + ' car garage'}</small>
        {action || origin}
      </div>
      {!action && <small>These drawings need a scale and opening review before 3D conversion.</small>}
      <Alert message={error}/>
    </Modal>}
  </article>
}

export function Designs(props: CatalogProps) {
  return <section className="designs">
    <div className="row spread">
      <h3>Imported floor plans</h3>
      <a className="link-btn" target="_blank" rel="noreferrer" href={props.source.title}>
        {new URL(props.source.title).hostname.replace(/^www\./, '')}<ArrowUpRight/>
      </a>
    </div>
    <div className="design-grid">
      {props.source.designs.map(design => <DesignCard key={design.id} design={design} {...props}/>)}
    </div>
  </section>
}
