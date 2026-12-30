import { createApp } from '../server/app.ts'
import { Store } from '../server/store.ts'

// Reuse one connection pool per warm function instance.
export default createApp(new Store())
