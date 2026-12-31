const feetPerUnit = { ft: 1, in: 1 / 12, mm: 1 / 304.8, cm: 1 / 30.48, m: 1 / .3048 }
type Unit = keyof typeof feetPerUnit

// Inch fractions have an inch mark, a mixed number after feet, or a
// compact proper fraction after feet. A spaced slash in 6′6 / 4 separates
// two widths sharing the foot unit, even when the first omits its inch mark.
function spans(axis: string) {
  const mixed = /(ft\s*-?\s*)?(?:(\d+)[\s-]+)?(\d+)(\s*[/⁄]\s*)(\d+)(?:\s*(in)\b\.?|(?=\s*$))/g
  return axis.replace(/[¼½¾⅛⅜⅝⅞]/g, fraction => ' ' + fraction.normalize('NFKC'))
    .replace(mixed, (text, feet, whole, numerator, slash, denominator, inches) => {
      const fraction = Number(numerator) / Number(denominator)
      const compact = slash.length === 1 && fraction < 1
      if (!inches && !(feet && (whole || compact))) return text
      if (!(fraction > 0 && fraction < 1)) return 'invalid'
      return (feet || '') + (Number(whole || 0) + fraction) + ' in'
    }).split('/')
}

// Parse both axes together because a single trailing unit can apply to the
// whole dimension. Preserve alternate widths and depths in printed order.
export function dimensionsInFeet(size: string) {
  const normalized = size.toLowerCase().replace(/[’′']/g, ' ft ').replace(/[”″"]/g, ' in ')
    .replace(/\b(?:feet|foot)\b/g, 'ft').replace(/\binch(?:es)?\b/g, 'in')
  const axes = normalized.split(/x|×|\bby\b/).map(spans)
  if (axes.length !== 2) return
  const parts = axes.flat().map(raw =>
    raw.trim().match(/^(\d+(?:\.\d+)?)\s*(?:(ft|in|mm|cm|m)(?:\s*-?\s*(\d+(?:\.\d+)?)\s*(?:in)?)?)?$/))
  const units = new Set(parts.flatMap(part => part?.[2] ? [part[2]] : []))
  const shared = units.size === 1 ? [...units][0] : undefined
  const values: number[] = []
  for (const part of parts) {
    if (!part) return
    const unit = (part[2] || shared) as Unit | undefined
    if (!unit || (part[3] && (unit !== 'ft' || Number(part[3]) >= 12))) return
    const feet = Number(part[1]) * feetPerUnit[unit] + Number(part[3] || 0) / 12
    if (!Number.isFinite(feet) || feet <= 0) return
    values.push(feet)
  }
  const split = axes[0].length
  return [values.slice(0, split), values.slice(split)]
}

export function distinguishesVariant(approved: string, selected: string, alternative: string) {
  const expected = dimensionsInFeet(approved)
  const first = dimensionsInFeet(selected)
  const second = dimensionsInFeet(alternative)
  if (!expected || !first || !second) return false
  const matches = (size: number[][]) => expected.every((axis, i) =>
    axis.length === size[i].length && axis.every((feet, j) => Math.abs(feet - size[i][j]) < .0001))
  return matches(first) && !matches(second)
}
