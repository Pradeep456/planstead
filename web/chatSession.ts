import type { ChatSession } from '../shared.ts'

const sessions = new Map<string, ChatSession>()

export function chatId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // Non-secure browser contexts still provide getRandomValues.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

// A shortlist URL can be passed around. Keep chat access separate from the URL,
// scoped to one tab, and usable even if third-party storage is blocked.
export function getSession(path: string, reset = false): ChatSession {
  const key = 'planstead:chat:' + path
  let active = sessions.get(key)
  if (!active) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) || 'null')
      if (saved?.visitor && saved?.conversationId) active = saved
    } catch { /* Use memory in restricted frames. */ }
  }
  if (active && !reset) return active
  // New chat starts an empty transcript for the same visitor in this tab.
  const next = { visitor: active?.visitor ?? chatId(), conversationId: chatId() }
  sessions.set(key, next)
  try { sessionStorage.setItem(key, JSON.stringify(next)) } catch { /* Memory only. */ }
  return next
}
