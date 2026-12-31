import { drawingPrefix, layoutKey, roomLines, type Drawing, type PlanReading, type Review } from '../shared.ts'

// Earlier dashboards saved every PDF selection under "submission". Recover a
// selection only when every line identifies the same, unique drawing. Mixed or
// handwritten submission notes stay private and require an explicit selection.
export function pdfNotes(analysis: PlanReading, notes: Review['notes']) {
  if (!notes.submission) return notes
  const lines = notes.submission.trim().split(/\r?\n/)
  const matches = analysis.levels.flatMap((level, index) => {
    const generated = new Set([...roomLines(level), drawingPrefix(level) + level.layout])
    return lines.every(line => generated.has(line)) ? [index] : []
  })
  if (matches.length !== 1 || analysis.levels[matches[0]].planId || notes[layoutKey(matches[0])]) return notes
  const { submission, ...rest } = notes
  return { ...rest, [layoutKey(matches[0])]: submission }
}

export function readyLayouts(analysis: PlanReading, notes: Review['notes'], revision: number) {
  const approved = pdfNotes(analysis, notes)
  return analysis.levels.flatMap(({ name, reference, planId }, index) =>
    !planId && approved[layoutKey(index)] ? [{ name, reference, index, revision }] : [])
}

// Only the room rows the builder kept can supply dimensions. Free-form
// modeling instructions and removed measurements must stay out of buyer facts.
export function verifiedDrawing(drawing: Drawing, notes: string): Drawing {
  const lines = notes.split(/\r?\n/)
  const rooms = drawing.rooms.map(({ label }) => {
    const prefix = drawingPrefix(drawing) + label + ' measures '
    const line = lines.find(line => line.startsWith(prefix))
    const value = line?.slice(prefix.length).trim().replace(/\.$/, '') || ''
    return { label, value: value.length <= 120 ? value : '' }
  })
  return { ...drawing, rooms }
}
