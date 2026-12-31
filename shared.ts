export type Account = { id: string; company: string; email: string | null; demo: boolean }
export type FAQ = { question: string; answer: string }
export type Community = {
  id: string
  name: string
  location: string
  advisor: string
  hosted: boolean
  faqs: FAQ[]
  answered: number
}

export type Detail = { label: string; value: string }
export type Drawing = {
  name: string
  reference: string
  rooms: Detail[]
  layout: string
  openings: string
  planId?: string
  crop?: number[]
}
export type PlanReading = {
  summary: string
  levels: Drawing[]
  checks: string[]
}
export type Review = {
  id: string
  model: string
  analysis: PlanReading
  notes: Record<string, string>
  revision: number
}
export function layoutKey(index: number) {
  return 'layout:' + index
}

export function drawingPrefix(drawing: Drawing) {
  return drawing.name + ' · ' + drawing.reference + ' — '
}

export function roomLines(drawing: Drawing) {
  return drawing.rooms.map(room => drawingPrefix(drawing) + room.label +
    (room.value ? ' measures ' + room.value : '') + '.')
}

// Restoring missing rooms must not put a draft measurement back beside a
// correction. Older reviews can have two distinct rooms with the same name.
export function withoutSupersededDrafts(drawing: Drawing, notes: string) {
  const lines = notes.split(/\r?\n/)
  const superseded = new Set<string>()
  roomLines(drawing).forEach((draft, i) => {
    const { label } = drawing.rooms[i]
    if (drawing.rooms.some((room, j) => j !== i && room.label === label)) return
    const name = drawingPrefix(drawing) + label
    if (lines.some(line => line.trim() !== draft &&
      (line.trim() === name + '.' || line.trim().startsWith(name + ' measures ')))) {
      superseded.add(draft)
    }
  })
  return lines.filter(line => !superseded.has(line.trim())).join('\n')
}

// These measurements are embedded in the offline tour and its floor plan.
// Supplementary builder notes can be changed independently of that model.
export function modelNotes(drawing: Drawing, notes: string) {
  const sizes: string[] = []
  const extra: string[] = []
  const prefix = drawingPrefix(drawing)
  for (const line of notes.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (drawing.rooms.some(room => trimmed.startsWith(prefix + room.label + ' measures '))) sizes.push(trimmed)
    else extra.push(line)
  }
  return { sizes: sizes.join('\n'), extra: extra.join('\n').trim() }
}

export type ReadyLayout = { name: string; reference: string; index: number; revision: number }
export type ReviewStatus = { id: string; approved: boolean; ready?: ReadyLayout[] }
export type PlanInfo = {
  name: string
  sqft: number
  beds: number
  baths: number
  facing?: string
  rooms: Detail[]
  modelNote?: string
  tourVersion?: number
  page?: number
  areas?: { carpet: number; balcony: number; common: number; external: number; saleable: number }
}

export type Plan = PlanInfo & { id: string }
export function areaComparison(plans: Plan[]) {
  if (plans.length !== 2 || plans.some(plan => !plan.sqft)) return
  const [smaller, larger] = [...plans].sort((a, b) => a.sqft - b.sqft)
  if (smaller.sqft === larger.sqft) {
    return 'Both homes are listed at ' + smaller.sqft.toLocaleString('en-US') + ' sq ft.'
  }
  const difference = larger.sqft - smaller.sqft
  const summary = larger.name + ' has ' + difference.toLocaleString('en-US') +
    ' more sq ft than ' + smaller.name + '.'
  const a = smaller.areas
  const b = larger.areas
  if (!a || !b) return summary
  if (smaller.page === 25 && larger.page === 26) {
    return summary + ' Both have ' + a.carpet.toLocaleString('en-US') +
      ' sq ft of RERA carpet area. The schedule adds ' + (b.balcony - a.balcony) +
      ' sq ft outdoors and ' + (b.common - a.common) +
      ' sq ft of common area. Look for the extra balcony by Bedroom 3 in Flat 6.'
  }
  return summary + ' Their RERA carpet areas are ' + b.carpet.toLocaleString('en-US') +
    ' and ' + a.carpet.toLocaleString('en-US') + ' sq ft respectively.'
}

export type BuilderPlan = Plan & {
  drawingNotes?: string
  communityIds: string[]
  sourceId: string | null
  status: 'preview' | 'changes' | 'approved'
  feedback: string
  tourReview?: 'draft' | 'generating' | 'ready'
}

export type ReviewPoint = { level: number; room: number; pin?: [x: number, z: number] }
export type ReviewTurn = {
  point?: ReviewPoint
  location: string
  message: string
  reply: string
  reference?: string
  followUp?: boolean
}
export type ReviewChange = {
  label: string
  level: number
  room?: number
  region?: [number, number, number, number]
}
export type TourReview = {
  version: number
  state: 'draft' | 'generating' | 'ready' | 'submitted' | 'approved'
  current: string
  original?: string
  floors: { label: string; rooms: string[] }[]
  turns: ReviewTurn[]
  changes: ReviewChange[]
  feedback: string
}
export type Listing = {
  name: string
  url: string
  area: string
  beds: string
  baths: string
  garage: string
}
export type Design = Listing & {
  id: string
  planId: string | null
  hasDrawings: boolean
  convertible: boolean
}
export type Source = {
  id: string
  communityId: string
  title: string
  kind: 'pdf' | 'url'
  links: string[]
  designs: Design[]
  createdAt: number
}

export const leadStatuses = ['New', 'Contacted', 'Visit booked', 'Closed'] as const
export type Lead = {
  id: string
  communityId: string
  advisor: string
  name: string
  email: string
  phone: string
  message: string
  plans: string[]
  status: typeof leadStatuses[number]
  createdAt: number
}
export type ChatSession = { conversationId: string; visitor: string }
export type Answer = { text: string; source: string | null }
export type Turn = Answer & {
  id: string
  planId: string
  planName: string
  question: string
  engine: 'gemini' | 'local' | 'sales' | 'limit'
  createdAt: number
}
export type Conversation = {
  id: string
  communityId: string
  advisor: string
  channel: 'Website' | 'Buyer link' | 'Showroom'
  leadId: string | null
  lastQuestion: string
  plan: string
  lastAt: number
  count: number
  unanswered: number
}
export type Widget = {
  token: string
  communityId: string
  origin: string
  ids: string[]
}
export type Workspace = {
  account: Account
  communities: Community[]
  plans: BuilderPlan[]
  sources: Source[]
  leads: Lead[]
  model: string | null
  reviews: ReviewStatus[]
  conversations: Conversation[]
  widgets: Widget[]
}

export type Collection = {
  name: string
  location: string
  company: string
  demo: boolean
  advisor: string
  suggestions?: string[]
  plans: Plan[]
}
export type SalesCollection = Collection & { id: string; hosted: boolean; sampleToken?: string }
export const sampleName = 'Planstead Heights'
export const monthlyQuestions = 500
export const maxPdfBytes = 40 * 1024 * 1024
export const firstPlanPrice = 199
export const additionalPlanPrice = 149
export const monthlyPrice = 20
