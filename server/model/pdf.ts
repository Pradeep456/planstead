import type { Drawing, PlanInfo } from '../../shared.ts'
import type { Gemini } from '../gemini.ts'
import { offlineTour } from './archive.ts'
import { locateDrawing, renderSheet } from './pdfSheet.ts'
import { tracePdf } from './pdfFloor.ts'
import { thumbnail } from './thumbnail.ts'

// Count the reviewed room schedule rather than trusting an independent
// estimate of bedroom/bath counts from the full, possibly multi-unit page.
function counts(drawing: Drawing) {
  const labels = drawing.rooms.map(room => room.label)
  const beds = labels.filter(label => /\b(?:bed\s*room|bed|br)\b/i.test(label) &&
    !/\b(?:bath|toilet|closet|balcony|dressing)\b/i.test(label)).length
  let baths = 0
  for (const label of labels) {
    if (/\b(?:powder|half[- ]?bath|staff toilet|wc)\b/i.test(label)) baths += .5
    else if (/\b(?:bath(?:room)?|toilet|ensuite)\b/i.test(label)) baths++
  }
  return { beds, baths }
}

export async function pdfPreview(gemini: Gemini, pdf: Buffer, drawing: Drawing) {
  const image = await renderSheet(pdf, drawing.reference)
  const sheet = await locateDrawing(gemini, image, drawing)
  const floor = await tracePdf(image, sheet, drawing)
  const { sqft, schedule } = sheet
  const sum = Object.values(schedule).reduce((total, area) => total + area, 0)
  const areas = schedule.carpet && sum === sqft ? { ...schedule, saleable: sqft } : undefined
  const variant = sheet.variant.trim()
  const identifier = variant && !drawing.name.toLowerCase().includes(variant.toLowerCase()) ? variant + ' · ' : ''
  const info: PlanInfo = {
    tourVersion: 2,
    name: drawing.name, sqft: schedule.carpet && !areas ? 0 : sqft, areas, ...counts(drawing),
    facing: drawing.name.match(/\b(north|south|east|west)[ -]facing\b/i)?.[1],
    rooms: drawing.rooms.filter(room => room.value),
    modelNote: identifier + drawing.reference + ' of the submitted PDF. This single-floor preview uses ' +
      'approximate scale, wall thickness, openings, room positions and furnishings, with 9 ft ceilings.'
  }
  const [plan, doll] = await Promise.all([thumbnail([floor], false), thumbnail([floor], true)])
  const compressed = await offlineTour({ info, floors: [floor] }, plan)
  return { info, files: { plan, doll, compressed }, crop: sheet.box_2d }
}
