import { useState } from 'react'
import { ArrowUpRight, Box, Check, FileSearch, LoaderCircle, ScanLine } from 'lucide-react'
import type { BuilderPlan, Design, Review, Source, Workspace } from '../shared.ts'
import { api, useAction } from './api'
import { Alert, Modal } from './ui'

type Props = {
  path: string
  source: Source
  workspace: Workspace
  refresh: () => Promise<unknown>
  design?: Design
  convert?: () => Promise<void>
}

function ReviewEditor({ path, source, design, workspace, convert, refresh, initial, close }: Props & {
  initial: Review; close: () => void
}) {
  const [review, setReview] = useState(initial)
  const { analysis } = review
  const plans = workspace.plans.filter(p => !design && p.sourceId === source.id)
  const [scope, select] = useState('submission')
  const [level, choose] = useState(0)
  const floor = analysis.levels[level]
  const sheet = level + 1
  const [zoom, enlarge] = useState(false)
  const [drafts, edit] = useState(review.notes)
  const notes = drafts[scope] ?? ''
  const assigned = design || scope !== 'submission'
  const action = useAction()
  const [saved, setSaved] = useState('')
  const page = floor.reference.match(/\d+/)?.[0] || 1
  const original = '/api' + path + (design ? '/designs/' + design.id + '/floors/' + sheet :
    '/sources/' + source.id + '?view=1#page=' + page)
  const rooms = floor.rooms.map(room => floor.name + ' · ' + floor.reference + ' — ' + room.label +
    (room.value ? ' measures ' + room.value : '') + '.')
  function update(text: string) {
    edit({ ...drafts, [scope]: text })
    setSaved('')
  }
  function include(lines: string[]) {
    update([...new Set([...notes.split('\n'), ...lines])].filter(Boolean).join('\n'))
  }
  function save(text: string, startTour = false) {
    void action.run(async () => {
      const result = await api<Review>(path + '/vision/' + review.id, {
        notes: text, scope, revision: review.revision
      }, 'PUT')
      setReview(result)
      update(result.notes[scope] ?? '')
      setSaved(text ? 'Notes approved.' : 'Approval removed.')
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
        <label>Extracted floor
          <select value={level} onChange={e => choose(Number(e.target.value))}>
            {analysis.levels.map((item, i) =>
              <option key={i} value={i}>{item.name} · {item.reference}</option>)}
          </select>
        </label>
        <div>
          {floor.rooms.map((room, i) => <div className="read-room" key={i}>
            <span>{room.label}</span><span>{room.value || 'Check size'}</span>
          </div>)}
          <p>{floor.layout}</p>
          <p><strong>Possible openings</strong> {floor.openings}</p>
        </div>
        {analysis.checks.length > 0 && <div className="checks">
          <strong>Verify against the source</strong>
          <ul>{analysis.checks.map((text, i) => <li key={i}>{text}</li>)}</ul>
        </div>}
        {plans.length > 0 && <label>Save notes for
          <select value={scope} disabled={action.busy} onChange={event => { select(event.target.value); setSaved('') }}>
            <option value="submission">Modeling team only</option>
            {plans.map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
          </select>
        </label>}
        <div>
          <h3>Builder notes</h3>
          <p>{assigned ? 'Chat can use these notes once the tour is approved in this community.' :
            'The modeling team can use these notes to prepare a preview.'} Check each line and remove uncertain details.</p>
          <div className="row">
            <button className="link-btn" disabled={action.busy} onClick={() => include(rooms)}>+ Rooms on this floor</button>
            <button className="link-btn" disabled={action.busy || !floor.layout}
              onClick={() => include([floor.name + ' · ' + floor.reference + ' — ' + floor.layout])}>+ Layout</button>
          </div>
          <textarea rows={5} value={notes} aria-label="Builder notes" maxLength={8000} disabled={action.busy}
            placeholder="Add verified details here, one per line." onChange={e => update(e.target.value)}/>
          {notes.length > 8000 && <Alert message="Shorten these notes to 8,000 characters."/>}
        </div>
        <Alert message={action.error}/>
        {saved && <p className="notice" role="status">{saved}</p>}
        <div className="row">
          <button className={'btn' + (convert ? ' outline' : '')} onClick={() => save(notes)}
            disabled={action.busy || !notes.trim() || notes.length > 8000}><Check/>Approve notes</button>
          {convert && <button className="btn" onClick={() => save(notes, true)}
            disabled={action.busy || !notes.trim() || notes.length > 8000}><Box/>Approve &amp; convert to 3D</button>}
          {review.notes[scope] && <button className="link-btn" disabled={action.busy}
            onClick={() => save('')}>Remove approval</button>}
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
