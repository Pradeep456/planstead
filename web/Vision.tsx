import { useState } from 'react'
import { ArrowUpRight, Box, Check, FileSearch, LoaderCircle, ScanLine } from 'lucide-react'
import { drawingPrefix, layoutKey, modelNotes, roomLines, withoutSupersededDrafts, type BuilderPlan, type Design, type ReadyLayout,
  type Review, type Source, type Workspace } from '../shared.ts'
import { api, useAction } from './api'
import { Alert, Modal } from './ui'

type Props = {
  path: string
  source: Source
  workspace: Workspace
  refresh: () => Promise<unknown>
  design?: Design
  convert?: () => Promise<void>
  prepare?: (source: Source, layout: ReadyLayout) => void
}

function ReviewEditor({ path, source, design, workspace, convert, prepare, refresh, initial, close }: Props & {
  initial: Review; close: () => void
}) {
  const [review, setReview] = useState(initial)
  const { analysis } = review
  const plans = workspace.plans.filter(p => !design && p.sourceId === source.id)
  // Keep the original plan selector for bundled or manually staged tours.
  const automatic = prepare && (!plans.length || analysis.levels.some(level => level.planId))
  const selected = analysis.levels.findIndex((item, i) => !item.planId && review.notes[layoutKey(i)])
  const [level, choose] = useState(Math.max(0, selected))
  const floor = analysis.levels[level]
  const [assignment, select] = useState('submission')
  const scope = automatic ? floor.planId || layoutKey(level) : assignment
  const newLayout = automatic && !floor.planId
  const modeled = plans.find(plan => plan.id === floor.planId)
  const sheet = level + 1
  const [zoom, enlarge] = useState(false)
  const [drafts, edit] = useState<Record<string, string>>({})
  const rooms = roomLines(floor)
  const approved = review.notes[scope]
  const { sizes, extra } = modeled ? modelNotes(floor, approved ?? '') : { sizes: '', extra: approved }
  const notes = drafts[scope] ?? extra ?? (newLayout ? rooms.join('\n') : '')
  const maxLength = Math.max(0, 8000 - (sizes ? sizes.length + 1 : 0))
  const assigned = design || scope !== 'submission'
  const action = useAction()
  const [saved, setSaved] = useState('')
  const page = floor.reference.match(/\d+/)?.[0] || 1
  const original = '/api' + path + (design ? '/designs/' + design.id + '/floors/' + sheet :
    '/sources/' + source.id + '?view=1#page=' + page)
  function prepareLayout(revision: number) {
    close()
    prepare?.(source, { index: level, name: floor.name, reference: floor.reference, revision })
  }
  function update(text: string) {
    edit({ ...drafts, [scope]: text })
    setSaved('')
  }
  function include(lines: string[]) {
    const combined = [...new Set([...notes.split('\n'), ...lines])].filter(Boolean).join('\n')
    update(newLayout ? withoutSupersededDrafts(floor, combined) : combined)
  }
  function save(text: string, startTour = false) {
    void action.run(async () => {
      if (newLayout && text && text === review.notes[scope]) return prepareLayout(review.revision)
      const result = await api<Review>(path + '/vision/' + review.id, {
        notes: [sizes, text.trim()].filter(Boolean).join('\n'), scope, revision: review.revision
      }, 'PUT')
      setReview(result)
      update(text.trim())
      if (newLayout && text) return prepareLayout(result.revision)
      setSaved(text ? 'Notes approved.' : modeled ? 'Additional notes removed.' : 'Approval removed.')
      await refresh()
      if (startTour && convert) {
        await convert()
        close()
      }
    })
  }
  return <Modal title={design ? design.name + ' drawings' : 'PDF review'} close={close} variant="vision">
    <div className="vision-grid">
      <div className="sheet">
        {design && <div className="segments">
          {analysis.levels.map((item, i) => <button key={item.reference} aria-pressed={i === level} onClick={() => choose(i)}>
            {i === 0 ? 'First floor' : 'Second floor'}
          </button>)}
        </div>}
        {design ? <div className="drawing-zoom">
          <button className={zoom ? 'enlarged' : ''} aria-label="Toggle drawing zoom" onClick={() => enlarge(!zoom)}>
            <img src={original} alt={design.name + ' drawing ' + sheet}/>
          </button>
        </div> : (
          // Chromium reads the PDF page fragment when creating the viewer.
          <iframe key={page} title="Original PDF" src={original + '&view=Fit&navpanes=0'}/>
        )}
        <a className="link-btn" target="_blank" rel="noreferrer" href={original}>Open original <ArrowUpRight/></a>
      </div>
      <div className="stack reading">
        <div>
          <small>Gemini draft · {review.model}</small>
          <p>{analysis.summary}</p>
        </div>
        <label>{automatic ? 'Layout to prepare' : 'Extracted floor'}
          <select value={level} disabled={action.busy} onChange={e => {
            choose(Number(e.target.value))
            setSaved('')
            action.clear()
          }}>
            {analysis.levels.map((item, i) =>
              <option key={i} value={i}>{item.name} · {item.reference}{item.planId ? ' · Modeled' : ''}</option>)}
          </select>
        </label>
        <div>
          {modeled && <strong>Measurements in this tour</strong>}
          {(modeled?.rooms ?? floor.rooms).map((room, i) => <div className="read-room" key={i}>
            <span>{room.label}</span><span>{room.value || 'Check size'}</span>
          </div>)}
          {modeled && <p>{modeled.status === 'preview' ?
            'To correct a measurement, open the tour in Floor plans and choose Review → Request changes.' :
            'For revised measurements, submit a corrected PDF.'}</p>}
          <p>{floor.layout}</p>
          <p><strong>Possible openings</strong> {floor.openings}</p>
        </div>
        {analysis.checks.length > 0 && <div className="checks">
          <strong>Verify against the source</strong>
          <ul>{analysis.checks.map((text, i) => <li key={i}>{text}</li>)}</ul>
        </div>}
        {automatic && review.notes.submission && <details className="drawing-notes">
          <summary>Earlier submission notes</summary><p>{review.notes.submission}</p>
        </details>}
        {!automatic && plans.length > 0 && <label>Save notes for
          <select value={scope} disabled={action.busy} onChange={event => { select(event.target.value); setSaved('') }}>
            <option value="submission">Modeling team only</option>
            {plans.map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
          </select>
        </label>}
        <div>
          <h3>{modeled ? 'Additional builder notes' : 'Builder notes'}</h3>
          {newLayout && <p>Approve just <strong>{floor.name} · {floor.reference}</strong> to start a single-floor 3D preview.
            Check room sizes and units against the PDF first.</p>}
          <p>{assigned ? 'Chat can use these notes once the tour is approved in this community.' :
            'The modeling team can use these notes to prepare a preview.'} Check each line and remove uncertain details.</p>
          <div className="row">
            {!modeled && <button className="link-btn" disabled={action.busy} onClick={() => include(rooms)}>+ Rooms on this floor</button>}
            <button className="link-btn" disabled={action.busy || !floor.layout}
              onClick={() => include([drawingPrefix(floor) + floor.layout])}>+ Layout</button>
          </div>
          <textarea rows={5} value={notes} aria-label="Builder notes" maxLength={maxLength} disabled={action.busy}
            placeholder="Add verified details here, one per line." onChange={e => update(e.target.value)}/>
          {notes.length > maxLength && <Alert message="Keep measurements and notes under 8,000 characters."/>}
        </div>
        <Alert message={action.error}/>
        {saved && <p className="notice" role="status">{saved}</p>}
        <div className="row">
          <button className={'btn' + (convert ? ' outline' : '')} onClick={() => save(notes)}
            disabled={action.busy || !notes.trim() || notes.length > maxLength}>
            {newLayout ? <><Box/>{notes === review.notes[scope] ? 'Prepare 3D preview' : 'Approve layout & prepare 3D'}</> :
              <><Check/>Approve notes</>}
          </button>
          {convert && <button className="btn" onClick={() => save(notes, true)}
            disabled={action.busy || !notes.trim() || notes.length > 8000}><Box/>Approve &amp; convert to 3D</button>}
          {extra && <button className="link-btn" disabled={action.busy}
            onClick={() => save('')}>{modeled ? 'Remove additional notes' : 'Remove approval'}</button>}
        </div>
        {design && <small>{design.convertible ?
          'The tour uses calibrated wall positions. Approved notes accompany the model review.' :
          'This layout needs scale and opening checks before 3D conversion.'}</small>}
      </div>
    </div>
  </Modal>
}

export function Vision(props: Props) {
  const id = props.design?.id || props.source.id
  const status = props.workspace.reviews.find(r => r.id === id)
  const [review, setReview] = useState<Review>()
  const { busy, error, run } = useAction()
  if (!props.workspace.model && !status) return <small>Configure Gemini on the server for drawing review.</small>
  return <div className="vision-trigger">
    {status?.ready?.map(layout => <div className="ready-layout" key={layout.index}>
      <div><strong>{layout.name}</strong><small>{layout.reference} · Layout approved</small></div>
      <button className="btn" disabled={busy} onClick={() => props.prepare?.(props.source, layout)}>
        <Box/>Prepare 3D preview
      </button>
    </div>)}
    <button className="link-btn" disabled={busy} onClick={() => run(async () => {
      const data = await api<Review>(props.path + '/vision/' + id, {})
      setReview(data)
      if (!status) await props.refresh()
    })}>
      {busy ? <><LoaderCircle className="spinner"/>Reading with Gemini…</> :
        status ? <><FileSearch/>{status.approved ? 'Review approved notes' : 'Review Gemini draft'}</> :
          <><ScanLine/>{props.design ? 'Read drawings with Gemini' : 'Read PDF with Gemini'}</>}
    </button>
    <Alert message={error}/>
    {review && <ReviewEditor {...props} initial={review} close={() => setReview(undefined)}/>}
  </div>
}

export function DrawingNotes({ plan }: { plan: BuilderPlan }) {
  return plan.drawingNotes ? <details className="drawing-notes">
    <summary>Approved drawing notes</summary><p>{plan.drawingNotes}</p>
  </details> : null
}
