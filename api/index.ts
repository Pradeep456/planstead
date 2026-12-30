import { createApp } from '../server/app.ts'
import { Store } from '../server/store.ts'

// Vercel overwrites X-Forwarded-For with the visitor's IP at its edge.
const app = createApp(new Store())
app.set('trust proxy', 1)
export default app
