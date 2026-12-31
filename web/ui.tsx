import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Box, ChevronDown, LoaderCircle, X } from 'lucide-react'
import { sampleName, type Plan } from '../shared.ts'

export function Brand() {
  return <a className="brand" href="/" aria-label="Planstead home">
    <svg viewBox="0 0 36 36" width="36" height="36" fill="none" aria-hidden="true">
      <path d="M3 31V14L18 3l15 11v17H22V20l-4-3-4 3v11H3Z" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round"/>
      <path d="M8.5 31V17L18 10l9.5 7v14" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round"/>
    </svg>
    Planstead
  </a>
}

export function Alert({ message }: { message?: string }) {
  return message ? <p role="alert" className="alert">{message}</p> : null
}

export function Wait({ error }: { error?: string }) {
  return <div className="wait">{error ? <>
    <Brand/><h1>We couldn’t open this page</h1><p>{error}</p>
    <button className="btn" onClick={() => window.location.reload()}>Try again</button>
  </> : <><LoaderCircle className="spinner" aria-hidden="true"/><span role="status">Opening Planstead…</span></>}</div>
}

type OverlayProps = {
  title: string
  close: () => void
  children: ReactNode
  variant?: string
}

export function Modal({ title, close, children, variant = '' }: OverlayProps) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-label={title} className={'modal ' + variant}
    onCancel={e => { e.preventDefault(); close() }}
    onClick={e => { if (e.target === ref.current) close() }}>
    <div className="modal-inner">
      {variant !== 'fullscreen' && <div className="modal-head">
        <h2>{title}</h2><button className="icon" onClick={close} aria-label="Close"><X/></button>
      </div>}
      {children}
    </div>
  </dialog>
}

export function PlanSelect({ plans, active, onChange, label }: {
  plans: Plan[]; active: string; onChange: (id: string) => void; label: string
}) {
  return <div className="select">
    <select aria-label={label} value={active} onChange={e => onChange(e.target.value)}>
      {plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select><ChevronDown size={18}/>
  </div>
}

export const formatArea = (sqft: number) => sqft ? sqft.toLocaleString('en-US') + ' sq ft' : 'Area unlisted'

export function Summary({ plan }: {plan: Plan}) {
  return <div className="summary">
    <span>{formatArea(plan.sqft)}{plan.areas && ' saleable'}</span><span>{plan.beds} bed</span><span>{plan.baths} bath</span>
    {plan.facing && <span>{plan.facing}</span>}
  </div>
}

export function Tour({ plans, current, base, close, action }: {
  plans: Plan[]; current: Plan; base: string; close: () => void; action?: (plan: Plan) => ReactNode
}) {
  const [active, setActive] = useState(current.id)
  const [loading, setLoading] = useState(true)
  const plan = plans.find(p => p.id === active) || current
  return <Modal variant="fullscreen" title="3D walkthrough" close={close}>
    <div className="tour-bar">
      <button className="link-btn" onClick={close} aria-label="Back to plans">
        <ArrowLeft/><span className="wide-label">Back</span>
      </button>
      {plans.length > 1 ? <PlanSelect plans={plans} label="Switch tour" active={plan.id}
        onChange={id => { setLoading(true); setActive(id) }}/> : <strong>{plan.name}</strong>}
      {action?.(plan) || <Box size={20}/>}
    </div>
    <div className="viewport">
      {loading && <div className="tour-loading" role="status"><LoaderCircle className="spinner"/>Opening tour…</div>}
      <iframe key={plan.id} title={plan.name + ' 3D tour'} src={base + '/plans/' + plan.id + '/tour'}
        onLoad={() => setLoading(false)} sandbox="allow-scripts allow-pointer-lock" allowFullScreen/>
    </div>
  </Modal>
}

export function ModelNotes({ plans }: { plans: Plan[] }) {
  const fromBrochure = plans.some(p => p.page)
  if (!fromBrochure && !plans.some(p => p.modelNote)) return null
  return <details className="model-note">
    <summary>About these illustrations and dimensions</summary>
    {plans.filter(p => p.modelNote).map(p => <p key={p.id}><strong>{p.name}.</strong> {p.modelNote}</p>)}
    {fromBrochure && <>
    <p>{sampleName} is a fictional name for this sample community.
      Room sizes and area schedules come from pages 22–28 of the source brochure.
      All seven balcony schedules exceed their printed rectangles. For Tower A, Flats 2 & 3,
      the drawings give 146.67 sq ft and the schedule lists 154 sq ft. Models follow the printed dimensions.
      Please confirm the boundaries with the architect.</p>
    <p>Furniture, finishes, views, lighting and kitchen are illustrative. Buyers install the kitchen
      platform, fittings and accessories. These tours assume a 10 ft ceiling and an 8 ft entrance corridor.
      Wall thicknesses, openings and services are estimated. Some bathroom doors open about 173°.
      AC ledges are visible overhead and excluded from the walk.</p>
    <p>Minor overlaps remain at trim, railing and service joints. In the model checks, the closest
      eye-level surface was 6.05 inches from the camera after accounting for curtains and handles.
      On software renderers the tour simplifies details during movement.</p>
    </>}
  </details>
}
