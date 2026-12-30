// A hosted preview can run under a trusted top-level site. Keep its cookies
// partitioned so that sessions cannot be shared between embedding sites.
const embed = process.env.PLANSTEAD_EMBED_ORIGIN
const origin = embed ? new URL(embed).origin : undefined
if (origin && !/^https?:\/\//.test(origin)) throw new Error('Expected a web origin for embedding.')

export const frameAncestors = origin ? "frame-ancestors 'self' " + origin : "frame-ancestors 'self'"
export const embedded = Boolean(origin)
