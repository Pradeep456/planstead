import { newberry } from './newberry.ts'

// Each scale and opening schedule belongs to a particular pair of plan sheets.
// A changed drawing must be rechecked before measurements can be applied to it.
export const newberryKey = '44f347beeacd24d4968e89636d5b50399caedb3d27c6d37be11cdf5cfe2b786f'

export function profileFor(key: string | null) {
  if (key === newberryKey) return { ...newberry, previews: 'newberry' }
}

// One earlier PDF trace classified its verified corridor door as a window.
// Match the exact slabs, walls and ordered openings before applying that
// annotation. A facing or room name alone cannot identify a door.
export function verifiedEntry(key: string) {
  if (key === '999756b195c5deb5cb372845c6a4e864b0555db47c752f54de3a04e501052b0b') return 15
}
