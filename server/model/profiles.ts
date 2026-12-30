import { newberry } from './newberry.ts'

// Each scale and opening schedule belongs to a particular pair of plan sheets.
// A changed drawing must be rechecked before measurements can be applied to it.
export const newberryKey = '44f347beeacd24d4968e89636d5b50399caedb3d27c6d37be11cdf5cfe2b786f'

export function profileFor(key: string | null) {
  if (key === newberryKey) return { ...newberry, previews: 'newberry' }
}
