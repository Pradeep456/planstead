import { areaComparison, type Answer, type FAQ, type Plan } from '../shared.ts'

const ignore = new Set([
  'the', 'a', 'an', 'of', 'in', 'for', 'on', 'it', 'and', 'with', 'my', 'do', 'does', 'have',
  'what', 'when', 'how', 'is', 'can', 'we', 'this', 'has', 'are', 'there', 'you', 'please', 'to'
])

function words(text: string) {
  return new Set((text.toLowerCase().match(/[a-z0-9]+/g) || [])
    .filter(word => !ignore.has(word)).map(word => word.replace(/s$/, '')))
}

function findFAQ(faqs: FAQ[], question: string) {
  const query = words(question)
  if (!query.size) return
  let best: FAQ | undefined
  let score = 0
  for (const item of faqs) {
    const tokens = words(item.question)
    const common = [...tokens].filter(word => query.has(word)).length
    const match = common / Math.max(query.size, tokens.size)
    if (match >= 0.65 && match > score) {
      best = item
      score = match
    }
  }
  return best
}

export const handoff: Answer = {
  text: 'I don’t have a confirmed answer for that. Send this question to the sales team with your plans.',
  source: null
}

export function needsSales(question: string) {
  const pricing = /[$₹€£]|\b(pric\w*|costs?|tax\w*|fees?|financ\w*|rates?|mortgages?|rent\w*|hoa|incentives?|discounts?|offers?|payments?|loans?|afford\w*|deposit\w*|how much(?! (bigger|larger|smaller|space|room|area)))\b/i
  const sales = /\b(availab\w*|lots?|completion|possession|closing|reserv\w*|book\w*|schedul\w*|move.in|appointments?|contracts?|agreements?|negotiat\w*|warrant\w*)\b/i
  const advice = /\b(schools?|insurance|zoning|legal|demographics?|crime|investment\w*)\b/i
  return pricing.test(question) || sales.test(question) || advice.test(question)
}

// All answers are local to this one community and the plan the buyer selected.
export function answerFor(plan: Plan, faqs: FAQ[], question: string, shortlist: Plan[]): Answer {
  const restricted = needsSales(question)
  const faq = restricted ? faqs.find(item => item.question.toLowerCase() === question.toLowerCase()) : findFAQ(faqs, question)
  if (faq) return { text: faq.answer, source: 'Community FAQs' }
  const source = plan.page ? 'Source brochure · p. ' + plan.page : plan.name
  const answer = (text: string) => ({ text, source })
  const fallback = handoff
  const text = question.toLowerCase().replace('primary', 'master')
  if (restricted) return fallback
  if (/extra|difference|compare|larger|smaller|bigger/.test(text) &&
      /sq|size|area|foot|feet|bigger|larger|smaller/.test(text)) {
    const comparison = areaComparison(shortlist)
    if (!comparison) return fallback
    const pages = shortlist.map(item => item.page).filter(Boolean)
    return { text: comparison, source: pages.length === 2 ? 'Source brochure · pp. ' + pages.join(', ') : 'Selected floor plans' }
  }
  if (plan.page && /kitchen/.test(text) && /include|come with|fittings|design|provided|furnished|suppl|platform|accessories/.test(text)) {
    return { text: 'The buyer installs the kitchen platform, fittings and accessories. The kitchen in the tour is an illustration.', source: 'Source brochure · p. 29' }
  }
  if (plan.page && /furnish|furniture|decor/.test(text)) {
    return { text: 'Furniture, finishes, lighting and views are illustrative. Switch to Shell in the tour to see the empty rooms.', source: 'Model notes' }
  }
  if (/\b(included|upgrade|provide|options?|standard|material|appliance|install|allowed|change|fit)\b/.test(text)) return fallback
  if (plan.page && /ceiling/.test(text)) {
    return { text: 'This model uses a 10 ft ceiling. Ask the sales team to confirm the built height.', source: 'Model notes' }
  }
  if (plan.facing && /\bfac(e|es|ing)|direction|orientation/.test(text)) {
    return answer(plan.name + ' faces ' + plan.facing.toLowerCase() + '.')
  }
  if (plan.areas && /balcon|sit.out|outdoor/.test(text) && !/dimensions|width|length|wide|long/.test(text)) {
    const spaces = plan.rooms.filter(room => /balcony|sit[- ]?out/i.test(room.label))
    const dimensions = spaces.map(room => room.label + ' ' + room.value).join(', ')
    const note = plan.page ? ' The printed rectangles total less than the schedule. Confirm the boundaries with the builder.' : ''
    return answer('The area schedule lists ' + plan.areas.balcony + ' sq ft outdoors.' +
      (dimensions ? ' ' + dimensions + '.' : '') + note)
  }
  if (/\b(bedrooms?|beds?|baths?|bathrooms?)\b/.test(text) && /how many|count|number|bedrooms|bathrooms/.test(text)) {
    return answer(plan.name + ' has ' + plan.beds + ' bedrooms and ' + plan.baths + ' baths.')
  }
  if (/size|big|dimensions|large|sq|foot|feet|area|measure|width|length|wide|long/.test(text)) {
    const rooms = plan.rooms.filter(room => text.includes(room.label.toLowerCase()) ||
      (/ Room$/.test(room.label) && text.includes(room.label.replace(/ Room$/, '').toLowerCase())))
    if (rooms.length) return answer(rooms.map(room => room.label + ' measures ' + room.value + '.').join(' '))
    if (!plan.sqft || /room|garage|closet|pantry|office|garden|patio|porch/.test(text)) return fallback
    const size = plan.sqft.toLocaleString('en-US') + ' sq ft'
    return answer(plan.areas ? size + ' saleable, including ' + plan.areas.carpet.toLocaleString('en-US') +
      ' sq ft of RERA carpet area, ' + plan.areas.balcony + ' sq ft outdoors, ' +
      plan.areas.external + ' sq ft of external walls and shafts and ' + plan.areas.common +
      ' sq ft of common area.' : plan.name + ' is listed at ' + size + '.')
  }
  return fallback
}
