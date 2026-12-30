import { createApp } from './app.ts'
import { Store } from './store.ts'

const port = Number(process.env.PORT || 4317)
const store = new Store()
const server = createApp(store).listen(port, '127.0.0.1', () => {
  console.log('Planstead is listening on port', port, store.storage ? '(Supabase)' : '(local SQLite)')
})

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => server.close(() => store.close()))
}
