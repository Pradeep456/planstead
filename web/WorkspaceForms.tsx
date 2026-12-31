import { useState, type FormEvent } from 'react'
import { ArrowRight, CheckCircle2, CloudUpload, FileText, Library, Link2, Plus, Trash2 } from 'lucide-react'
import type { BuilderPlan, Community, FAQ } from '../shared.ts'
import { maxPdfBytes, monthlyPrice, monthlyQuestions } from '../shared.ts'
import { Alert, formatArea, Modal, ModelNotes, Summary, Tour } from './ui'
import { api, uploadPdf, useAction } from './api'
import { DrawingNotes } from './Vision'

export function CommunityForm({ current, path, saved }: {
  current?: Community; path: string; saved: (id: string) => Promise<void>
}) {
  const [hosted, setHosted] = useState(current?.hosted || false)
  const [faqs, setFaqs] = useState<FAQ[]>(current?.faqs || [])
  const { busy, run, error } = useAction()
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    void run(async () => {
      const name = path + '/communities' + (current ? '/' + current.id : '')
      const response = await api<{ id: string }>(name, { ...fields, hosted, faqs }, current ? 'PUT' : 'POST')
      await saved(response.id)
    })
  }
  function update(index: number, changes: Partial<FAQ>) {
    setFaqs(list => list.map((item, i) => i === index ? { ...item, ...changes } : item))
  }
  return <form className="stack" onSubmit={submit}>
    <label>Community name<input name="name" defaultValue={current?.name} required maxLength={90} placeholder="Oakwood Crossing"/></label>
    <label>Location<input name="location" defaultValue={current?.location} required maxLength={90} placeholder="Austin, TX"/></label>
    <label>Sales contact<input name="advisor" defaultValue={current?.advisor} required maxLength={90} placeholder="Your name or sales team"/></label>
    <div className="option-box">
      <label className="check"><input type="checkbox" checked={hosted} onChange={e => setHosted(e.target.checked)}/>
        Personalized hosting · ${monthlyPrice}/month per community</label>
      <p>Includes buyer links, QR codes, website chat, an inbox and {monthlyQuestions} automatic answers each month.
        This preview simulates billing. Turning hosting off pauses shared links and chat.</p>
      {current && <small>{current.answered} of {monthlyQuestions} answers used this month</small>}
    </div>
    {current && <>
      <div><h3>Community FAQs</h3>
        <p className="muted">Add answers approved for buyers in this community.</p>
      </div>
      {faqs.map((faq, i) => <div className="stack faq" key={i}>
        <label>Question<input value={faq.question} required minLength={3} maxLength={200}
          onChange={e => update(i, { question: e.target.value })} placeholder="Is a covered patio included?"/></label>
        <label>Answer<textarea value={faq.answer} rows={3} required minLength={2} maxLength={1200}
          onChange={e => update(i, { answer: e.target.value })}/></label>
        <button className="link-btn" type="button" onClick={() => setFaqs(list => list.filter((_, index) => index !== i))}>
          <Trash2/>Remove
        </button>
      </div>)}
      <button type="button" disabled={faqs.length >= 40} className="link-btn"
        onClick={() => setFaqs(list => [...list, { question: '', answer: '' }])}><Plus/>Add question</button>
    </>}
    <Alert message={error}/>
    <button className="btn" disabled={busy}>{current ? 'Save changes' : 'Create community'}<ArrowRight/></button>
  </form>
}

export function AddPlan({ path, existing, close, finish }: {
  path: string; existing: BuilderPlan[]; close: () => void
  finish: (tab: 'plans' | 'sources', message: string) => Promise<void>
}) {
  const [mode, setMode] = useState<'pdf' | 'url' | 'library'>('pdf')
  const [file, setFile] = useState<File>()
  const [url, setUrl] = useState('')
  const [choice, setChoice] = useState(existing[0]?.id)
  const { busy, run, error, clear } = useAction()
  const options = [
    { id: 'pdf', name: 'Upload PDF', icon: FileText },
    { id: 'url', name: 'Project URL', icon: Link2 },
    { id: 'library', name: 'Reuse plan', icon: Library }
  ] as const
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void run(async () => {
      if (mode === 'library') {
        await api(path + '/plans', { id: choice })
        await finish('plans', 'Approved plan added to the community.')
        return
      }
      if (mode === 'pdf' && (!file || file.size > maxPdfBytes)) throw new Error('Choose a PDF up to 40 MB.')
      const destination = path + '/sources' + (mode === 'pdf' ? '?name=' + encodeURIComponent(file!.name) : '')
      const result = await api<{ matched: boolean; links: number; designs: number; convertible: number }>(
        destination, mode === 'pdf' ? await uploadPdf(path, file!) : { url })
      if (result.matched) await finish('plans', 'Your brochure matches seven existing models. Review the previews below.')
      else if (result.designs) {
        const count = result.designs + (result.designs === 1 ? ' floor plan.' : ' floor plans.')
        const ready = result.convertible ? result.convertible + ' ready for 3D.' : 'Drawings need review before 3D conversion.'
        await finish('plans', 'Found ' + count + ' ' + ready)
      }
      else if (result.links) await finish('sources', 'Found PDF links on this page. Choose a PDF to review.')
      else await finish('sources', 'Open your PDF with Gemini, then approve one layout to prepare its 3D preview.')
    })
  }
  return <Modal title="Add a floor plan" close={close}>
    <div className="segments">
      {options.map(option => (option.id !== 'library' || existing.length > 0) &&
        <button key={option.id} aria-pressed={mode === option.id} onClick={() => { setMode(option.id); clear() }}>
          <option.icon/>{option.name}
        </button>)}
    </div>
    <form className="stack" onSubmit={submit}>
      {mode === 'pdf' && <label className="dropzone"
        onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); setFile(e.dataTransfer.files[0]) }}>
        <CloudUpload size={36}/>
        <strong>{file?.name || 'Choose a PDF or drop it here'}</strong>
        <small>Floor plan or brochure · Up to 40 MB</small>
        <input type="file" accept="application/pdf,.pdf" onChange={e => setFile(e.target.files?.[0])}/>
      </label>}
      {mode === 'url' && <>
        <label>Community page or direct PDF
          <input type="url" maxLength={2000} placeholder="https://builder.com/community" value={url} required onChange={e => setUrl(e.target.value)}/>
        </label>
        <small>{busy ? 'Checking the community page and loading any floor drawings. This can take up to a minute.' :
          'We’ll look for linked PDFs and supported Pulte designs. Reviewed drawings can be converted to 3D here.'}</small>
      </>}
      {mode === 'library' ? <label>Approved plans
        <select value={choice} onChange={e => setChoice(e.target.value)}>
          {existing.map(p => <option value={p.id} key={p.id}>{p.name} · {formatArea(p.sqft)}</option>)}
        </select>
      </label> : mode === 'pdf' && <p className="muted">Review each layout against the PDF. Approving a layout starts a 3D preview for you to check before download.</p>}
      <Alert message={error}/>
      <button className="btn" disabled={busy || (mode === 'pdf' && !file)}>
        {busy ? (mode === 'url' ? 'Finding floor plans…' : 'Working…') : mode === 'pdf' ? 'Submit for review' : mode === 'url' ? 'Find floor plans' : 'Add to community'}<ArrowRight/>
      </button>
    </form>
  </Modal>
}

export function Review({ plan, path, finish, close, startInTour }: {
  plan: BuilderPlan; path: string; finish: (message: string) => Promise<void>; close: () => void
  startInTour?: boolean
}) {
  const { error, run, busy } = useAction()
  const [tour, setTour] = useState(Boolean(startInTour))
  const [editing, setEditing] = useState(false)
  const [feedback, setFeedback] = useState('')
  function save(decision: 'approved' | 'changes') {
    void run(async () => {
      await api(path + '/plans/' + plan.id + '/review', { decision, feedback })
      await finish(decision === 'approved' ? 'Plan approved. Your tour is ready to download.' : 'Change request saved.')
    })
  }
  if (tour) return <Tour current={plan} plans={[plan]} base={'/api' + path} close={() => setTour(false)}
    action={() => <button className="link-btn" onClick={() => setTour(false)}>Review <ArrowRight/></button>}/>
  return <Modal title={plan.name} close={close}>
    <div className="stack">
      <img className="review-image" src={'/api' + path + '/plans/' + plan.id + '/plan'} alt="Floor plan"/>
      <Summary plan={plan}/>
      {plan.areas && <small>{formatArea(plan.areas.carpet)} RERA carpet area · {formatArea(plan.areas.balcony)} outdoors</small>}
      {plan.modelNote && <p className="muted">{plan.modelNote}</p>}
      <DrawingNotes plan={plan}/>
      <button className="btn outline" onClick={() => setTour(true)}>Preview walkthrough <ArrowRight/></button>
      {plan.page && <ModelNotes plans={[plan]}/>}
      {editing ? <>
        <label>Requested changes<textarea value={feedback} rows={3} maxLength={1500}
          onChange={e => setFeedback(e.target.value)} placeholder="What should the modeling team change?"/></label>
        <button className="btn" disabled={busy || !feedback.trim()} onClick={() => save('changes')}>Send feedback</button>
      </> : <>
        <small>Check measurements, openings and finishes. Approval unlocks download and makes the tour eligible for sharing and website chat.</small>
        <div className="row spread">
          <button className="link-btn" disabled={busy} onClick={() => setEditing(true)}>Request changes</button>
          <button className="btn" disabled={busy} onClick={() => save('approved')}><CheckCircle2/>Approve</button>
        </div>
      </>}
      <Alert message={error}/>
    </div>
  </Modal>
}
