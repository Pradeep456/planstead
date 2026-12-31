import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, Check, ChevronRight, LoaderCircle, MapPin, Send, Trash2, X } from 'lucide-react'
import type { BuilderPlan, ReviewChange, ReviewPoint, TourReview } from '../shared.ts'
import { api, useAction } from './api'
import { Alert, formatArea, Modal, ModelNotes, Summary } from './ui'
import { DrawingNotes } from './Vision'
import './review.css'

type Panel = 'chat' | 'changes' | 'details' | 'feedback' | 'approve'
type Focus = { point: ReviewPoint; region?: ReviewChange['region'] }

function roomName(review: TourReview, point?: ReviewPoint) {
  if (!point) return 'Whole plan'
  const floor = review.floors[point.level]
  return (review.floors.length > 1 ? floor.label + ' · ' : '') + floor.rooms[point.room]
}

function Walkthrough({ base, review, focus, point, select }: {
  base: string; review: TourReview; focus?: Focus; point?: ReviewPoint
  select: (point?: ReviewPoint, fromTour?: boolean) => void
}) {
  const original = useRef<HTMLIFrameElement>(null)
  const current = useRef<HTMLIFrameElement>(null)
  const [pinning, setPinning] = useState(false)
  const [side, setSide] = useState<'original' | 'current' | 'both'>('both')
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 1161px)').matches)
  const [viewer, setViewer] = useState<{ hasEntrance: boolean }>()
  const [atEntrance, setAtEntrance] = useState(false)
  const interactive = review.floors.length > 0
  const canPin = interactive && (review.state === 'draft' || review.state === 'ready')
  const compare = Boolean(review.original)
  const displayed = !compare || (!wide && side === 'both') ? 'current' : side
  const selection = point ? point.level + '-' + point.room : atEntrance ? 'entrance' : ''

  function showEntrance(sender?: MessageEventSource) {
    setPinning(false)
    setAtEntrance(true)
    select(undefined, true)
    for (const frame of [current.current, original.current]) {
      if (frame?.contentWindow && frame.contentWindow !== sender) {
        frame.contentWindow.postMessage({ type: 'review:entrance' }, '*')
      }
    }
  }

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1161px)')
    const update = () => setWide(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  // A sandboxed tour has an opaque origin. Messages contain only display
  // controls. Accept replies exclusively from the two frames mounted here.
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (!event.source || event.origin !== 'null') return
      const sender = event.source
      if (sender !== current.current?.contentWindow && sender !== original.current?.contentWindow) return
      const data = event.data
      if (data?.type === 'review:ready') {
        if (sender === current.current?.contentWindow) {
          setViewer({ hasEntrance: data.atDoor === true })
          setAtEntrance(data.atDoor === true)
        }
        if (focus || point) sender.postMessage({ type: 'review:focus', ...(focus || { point }) }, '*')
        return
      }
      if (data?.type === 'review:entrance') return showEntrance(sender)
      const other = sender === current.current?.contentWindow ? original : current
      // Changing cameras keeps the selected pin or highlighted edit in place.
      if (data?.type === 'review:mode') {
        setAtEntrance(data.atDoor === true)
        other.current?.contentWindow?.postMessage({ type: 'review:mode', mode: data.mode }, '*')
        return
      }
      const next = data?.point
      if (!next || !Number.isInteger(next.level) || !Number.isInteger(next.room) ||
          !review.floors[next.level]?.rooms[next.room]) return
      if (data.type === 'review:pin' && canPin && sender === current.current?.contentWindow &&
          Array.isArray(next.pin) && next.pin.length === 2 && next.pin.every(Number.isFinite)) {
        setPinning(false)
        select(next, true)
      } else if (data.type === 'review:room') {
        const room = { level: next.level, room: next.room }
        select(room, true)
        other.current?.contentWindow?.postMessage({ type: 'review:focus', point: room, mode: data.mode }, '*')
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [canPin, focus, point, review.floors, select])

  useEffect(() => {
    if (!focus && point) return
    setPinning(false)
    for (const frame of [current.current, original.current]) {
      frame?.contentWindow?.postMessage(focus ? { type: 'review:focus', ...focus } : { type: 'review:clear' }, '*')
    }
  }, [focus, point])
  useEffect(() => {
    if (displayed === 'original' || !canPin) setPinning(false)
    current.current?.contentWindow?.postMessage({ type: 'review:pin-mode', active: pinning && canPin }, '*')
  }, [pinning, displayed, canPin])

  function frame(key: string, before: boolean) {
    const title = before ? 'Original' : compare ? 'Revised' : 'Preview'
    return <div className={'review-scene ' + (before ? 'before' : 'after')}>
      <iframe ref={before ? original : current} title={title + ' walkthrough'}
        sandbox="allow-scripts allow-pointer-lock" allowFullScreen src={base + '/assets/' + key + '/tour'}/>
      {displayed === 'both' && <span>{title}</span>}
    </div>
  }
  return <section className="review-view" aria-label="Walkthrough">
    <div className="review-tools">
      {interactive && <select aria-label="Review room" value={selection}
        onChange={e => {
          if (e.target.value === 'entrance') return showEntrance()
          setAtEntrance(false)
          const [level, room] = e.target.value.split('-').map(Number)
          select(e.target.value ? { level, room } : undefined)
        }}>
        <option value="">Whole plan</option>
        {viewer?.hasEntrance && <option value="entrance">Main entrance</option>}
        {review.floors.map((floor, level) => <optgroup key={level} label={floor.label}>
          {floor.rooms.map((name, room) => <option key={room} value={level + '-' + room}>{name}</option>)}
        </optgroup>)}
      </select>}
      {canPin && displayed !== 'original' && <button className="link-btn" disabled={!viewer} aria-pressed={pinning}
        onClick={() => setPinning(!pinning)}><MapPin/>{pinning ? (displayed === 'both' ? 'Tap revised tour' : 'Tap a spot') : 'Add pin'}</button>}
      {compare && <div className="review-tabs versions" role="group" aria-label="Compare versions">
        <button aria-pressed={displayed === 'original'} onClick={() => setSide('original')}>Original</button>
        {wide && <button aria-pressed={displayed === 'both'} onClick={() => setSide('both')}>Compare</button>}
        <button aria-pressed={displayed === 'current'} onClick={() => setSide('current')}>Revised</button>
      </div>}
    </div>
    <div className={'review-scenes ' + displayed}>
      {review.original && frame(review.original, true)}
      {frame(review.current, false)}
    </div>
  </section>
}

const statuses = {
  draft: 'Private preview', submitted: 'Changes requested', generating: 'Generating revision',
  ready: 'Revision ready', approved: 'Approved'
}

export function Review({ plan, path, finish, close }: {
  plan: BuilderPlan; path: string; finish: (message: string) => Promise<void>; close: () => void
}) {
  const base = path + '/plans/' + plan.id
  const url = base + '/revision'
  const { run, busy, error, clear } = useAction()
  const [review, setReview] = useState<TourReview>()
  const [panel, setPanel] = useState<Panel>('chat')
  const [point, setPoint] = useState<ReviewPoint>()
  const [focus, setFocus] = useState<Focus>()
  const [message, setMessage] = useState('')
  const [feedback, setFeedback] = useState('')
  const [generating, setGenerating] = useState(false)
  const transcript = useRef<HTMLDivElement>(null)
  const state = review?.state
  const revised = Boolean(review?.original)
  const changes = review?.changes || []
  const pending = state === 'generating' || generating
  const editable = state === 'draft' && Boolean(review?.floors.length)
  const active = state === 'draft' || state === 'ready'
  const discussion = active && Boolean(review?.floors.length)
  const draftCount = editable ? changes.length : 0

  async function load() {
    const data = await api<TourReview>(url)
    setReview(data)
    setPanel(data.state === 'submitted' ? 'feedback' : data.original ? 'changes' : data.floors.length ? 'chat' : 'details')
  }
  useEffect(() => { void run(load) }, [url])
  useEffect(() => {
    if (state !== 'generating' || busy || error) return
    const timer = window.setTimeout(() => void run(load), 3000)
    return () => window.clearTimeout(timer)
  }, [state, busy, error])
  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight
  }, [review?.turns.length, panel, busy])

  function select(value?: ReviewPoint, region?: ReviewChange['region']) {
    setPoint(value)
    setFocus(value ? { point: value, region } : undefined)
  }
  function changePanel(next: Panel) {
    clear()
    setPanel(next)
  }
  function ask(text: string) {
    if (!text.trim() || !review) return
    void run(async () => {
      const updated = await api<TourReview>(url + '/ask', { version: review.version, message: text, point })
      setReview(updated)
      setMessage('')
      const marked = updated.changes.find(change => change.region &&
        !review.changes.some(old => old.label === change.label && old.region?.every((v, i) => v === change.region?.[i])))
      if (marked) select({ level: marked.level, room: marked.room ?? 0 }, marked.region)
    })
  }
  function generate() {
    void run(async () => {
      setGenerating(true)
      try {
        const result = await api<TourReview>(url + '/generate', { version: review!.version })
        setReview(result)
        const first = result.changes.find(change => change.region)
        if (first) select({ level: first.level, room: first.room ?? 0 }, first.region)
        else if (point) select({ level: point.level, room: point.room })
      } catch (cause) {
        await load()
        throw cause
      } finally {
        setGenerating(false)
      }
    })
  }
  function save(decision: 'approved' | 'changes' | 'resume') {
    void run(async () => {
      await api(base + '/review', { decision, feedback, version: review!.version })
      if (decision === 'resume') {
        setMessage(review!.feedback)
        await load()
      } else await finish(decision === 'approved' ? 'Plan approved. Your tour is ready to download.' :
        'Feedback sent to the studio. Open Review to see your request or resume editing.')
    })
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    ask(message)
  }
  const issue = error && <div className="review-issue">
    <Alert message={error}/><button className="link-btn" disabled={busy} onClick={() => run(load)}>Reload review</button>
  </div>
  return <Modal variant="fullscreen" title={'Review ' + plan.name} close={close}>
    <div className="review-heading">
      <button className="icon" onClick={close} aria-label="Back to plans"><ArrowLeft/></button>
      <div className="grow"><strong>{plan.name}</strong><small>{state && statuses[state]}</small></div>
      {active && !pending && (draftCount ?
        <button className="btn" disabled={busy} onClick={() => changePanel('changes')}>Review changes ({draftCount})</button> :
        <button className="btn" disabled={busy} onClick={() => changePanel('approve')}><Check/>Approve{revised ? ' revision' : ''}</button>)}
    </div>
    {!review && (issue || <div className="review-wait" role="status"><LoaderCircle className="spinner"/>Opening review…</div>)}
    {review && <div className="review-layout">
      <Walkthrough key={review.current} base={'/api' + url} review={review} point={point} focus={focus}
        select={(next, fromTour) => {
          if (!fromTour) return select(next)
          setPoint(next)
          setFocus(undefined)
          if (next?.pin) changePanel('chat')
        }}/>
      <section className="review-sidebar" aria-label="Builder review">
        <div className="review-tabs">
          {(discussion || review.turns.length > 0) &&
            <button aria-pressed={panel === 'chat'} onClick={() => changePanel('chat')}>Chat</button>}
          {(editable || revised) && <button aria-pressed={panel === 'changes'} onClick={() => changePanel('changes')}>
            Changes{changes.length ? ' (' + changes.length + ')' : ''}
          </button>}
          <button aria-pressed={panel === 'details'} onClick={() => changePanel('details')}>Plan details</button>
          {state === 'submitted' && <button aria-pressed={panel === 'feedback'} onClick={() => changePanel('feedback')}>Request</button>}
        </div>
        {issue}
        {pending ? <div className="review-wait" role="status">
          <LoaderCircle className="spinner"/><h2>Building your revision</h2>
          <p>Checking walking routes and saving both versions. You can reopen Review from Floor plans.</p>
        </div> : panel === 'chat' ? <>
          <div className="review-scroll chat-log" ref={transcript} role="log" aria-label="Private review conversation">
            {editable && <p>Choose a room or tap <b>Add pin</b> on the walkthrough. Describe what you want to change, then review the draft before generating.</p>}
            {review.turns.map((turn, i) => <div className="review-turn" key={i}>
              <div className="review-message">
                <button disabled={!turn.point || !review.floors[turn.point.level]?.rooms[turn.point.room]} onClick={() => select(turn.point)}>
                  {turn.point?.pin && <MapPin size={13}/>} {turn.location}
                </button>
                <p>{turn.message}</p>
              </div>
              <div><small>Planstead{turn.reference && ' · ' + turn.reference}</small><p>{turn.reply}</p></div>
            </div>)}
            {revised && discussion && <p className="muted">Ask about the revision or describe further changes to send to the studio.</p>}
            {busy && <p role="status">Checking your request…</p>}
          </div>
          {discussion && <form className="review-compose" onSubmit={submit}>
            {point?.pin && <button type="button" className="review-pin" onClick={() => select({ level: point.level, room: point.room })}>
              <MapPin size={14}/>Near {roomName(review, point)}<X size={15}/>
            </button>}
            {editable && !message && !review.turns.length && <div className="review-examples">
              {(point?.pin ? ['Remove this furnishing', 'Shrink this furnishing'] : ['Warm lighting', 'Stone flooring']).map(example =>
                <button type="button" key={example} disabled={busy} onClick={() => ask(example)}>{example}</button>)}
            </div>}
            <div>
              <textarea aria-label="Describe a change" rows={2} disabled={busy} maxLength={1500}
                placeholder="What should look different?" value={message} onChange={e => setMessage(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    ask(message)
                  }
                }}/>
              <button className="icon" aria-label="Send message" disabled={busy || !message.trim()}><Send/></button>
            </div>
          </form>}
        </> : panel === 'changes' ? <div className="review-scroll stack">
          <h2>{revised ? 'Revised preview' : 'Your changes'}</h2>
          {revised ? <p>Compare both tours before approving the revision. The included revision has been used.</p>
            : changes.length ? <p>Generate these changes together to use your one included revision. Select a marked change to locate it in the plan.</p>
            : <p>Add a correction in chat to start your included revision.</p>}
          {changes.map((change, index) => <div className="review-change" key={index}>
            <button disabled={!change.region} onClick={() => select({ level: change.level, room: change.room ?? 0 }, change.region)}>
              {change.region && <MapPin size={16}/>}{change.label}
            </button>
            {editable && <button className="icon" disabled={busy} aria-label={'Remove ' + change.label}
              onClick={() => run(async () => {
                setReview(await api<TourReview>(url + '/remove', { version: review.version, index }))
                select({ level: change.level, room: change.room ?? 0 })
              })}><Trash2/></button>}
          </div>)}
          {draftCount > 0 && <button className="btn" disabled={busy} onClick={generate}>Generate revised preview<ChevronRight/></button>}
          {discussion && <button className="link-btn" onClick={() => changePanel('chat')}>{revised ? 'Discuss further changes' : 'Continue editing'}</button>}
        </div> : panel === 'details' ? <div className="review-scroll stack">
          <img className="review-image" alt="Current floor plan" src={'/api' + url + '/assets/' + review.current + '/plan'}/>
          <Summary plan={plan}/>
          {plan.areas && <small>{formatArea(plan.areas.carpet)} RERA carpet area · {formatArea(plan.areas.balcony)} outdoors</small>}
          {plan.modelNote && <p>{plan.modelNote}</p>}
          <DrawingNotes plan={plan}/>
          {plan.page && <ModelNotes plans={[plan]}/>}
        </div> : panel === 'approve' ? <div className="review-scroll stack">
          <h2>Approve {revised ? 'revision' : 'tour'}?</h2>
          <p>Check the dimensions, doors, furnishings and finishes. Approval unlocks download, sharing and website chat setup.</p>
          <button className="btn" disabled={busy || !active || Boolean(draftCount)} onClick={() => save('approved')}>
            Approve {revised ? 'revised tour' : 'tour'}</button>
          <button className="link-btn" onClick={() => changePanel(revised ? 'changes' : editable ? 'chat' : 'details')}>Keep reviewing</button>
        </div> : <div className="review-scroll stack">
          {state === 'submitted' ? <>
            <h2>Sent to the studio</h2><p>{review.feedback}</p>
            <p>The tour stays private during studio review. Resume editing to withdraw this request.</p>
            <button className="btn outline" disabled={busy} onClick={() => save('resume')}>Resume review</button>
          </> : <>
            <h2>Request changes</h2>
            <p>{revised ? 'Your included revision is complete. ' : ''}Send corrections to the studio for manual review.</p>
            <label>Requested changes<textarea value={feedback} rows={4} maxLength={1500}
              onChange={e => setFeedback(e.target.value)} placeholder="What should the modeling team change?"/></label>
            <button className="btn" disabled={busy || !feedback.trim()} onClick={() => save('changes')}>Send feedback</button>
          </>}
        </div>}
        {active && !pending && panel !== 'feedback' && panel !== 'approve' &&
          <button className="review-manual" disabled={busy} onClick={() => {
            const followUps = review.turns.filter(turn => turn.followUp).map(turn => turn.location + ' · ' + turn.message)
            const notes = revised ? followUps.join('\n') : review.turns.at(-1)?.message
            if (!feedback) setFeedback((message || notes || '').slice(0, 1500))
            changePanel('feedback')
          }}>Request changes from the studio<ChevronRight size={15}/></button>}
      </section>
    </div>}
  </Modal>
}
