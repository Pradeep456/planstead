import { drawingPrefix, layoutKey, roomLines, withoutSupersededDrafts, type Drawing, type PlanReading, type Review } from '../shared.ts'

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

// A schedule may list several rooms simply as "Bedroom". The viewer,
// comparison table and notes all use the label to look up dimensions.
export function distinctRooms(rooms: Drawing['rooms']) {
  const labels = new Set(rooms.map(room => room.label))
  const counts = new Map<string, number>()
  return rooms.map(room => {
    if (rooms.filter(r => r.label === room.label).length === 1) return room
    let number = counts.get(room.label) || 0
    let label: string
    do {
      label = room.label + ' (' + ++number + ')'
    } while (labels.has(label))
    counts.set(room.label, number)
    return { ...room, label }
  })
}

// Only the room rows the builder kept can supply dimensions. Free-form
// modeling instructions and removed measurements must stay out of buyer facts.
export function verifiedDrawing(drawing: Drawing, notes: string): Drawing {
  const lines = withoutSupersededDrafts(drawing, notes).split('\n').map(line => line.trim())
  // Older reviews can have identical labels. Match surviving original rows
  // first, then consume each edited row once, in drawing order.
  const original = roomLines(drawing).map(line => {
    const index = lines.indexOf(line)
    if (index >= 0) return lines.splice(index, 1)[0]
  })
  const rooms = drawing.rooms.map(({ label }, i) => {
    const prefix = drawingPrefix(drawing) + label + ' measures '
    const index = lines.findIndex(line => line.startsWith(prefix))
    const line = original[i] ?? (index >= 0 ? lines.splice(index, 1)[0] : undefined)
    const value = line?.slice(prefix.length).trim().replace(/\.$/, '') || ''
    return { label, value: value.length <= 120 ? value : '' }
  })
  return { ...drawing, rooms: distinctRooms(rooms) }
}
