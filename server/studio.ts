import { writeFileSync } from 'node:fs'
import { stage } from './files.ts'
import { required, Store } from './store.ts'

const store = new Store()
const [command, id, target] = process.argv.slice(2)
try {
  if (command === 'pending') {
    console.table(store.all(
      `SELECT s.id AS source,c.name AS community,a.company,s.kind,s.title,
              p.id AS revision,p.feedback
       FROM sources s JOIN communities c ON c.id=s.community_id JOIN accounts a ON a.id=c.account_id
       LEFT JOIN plans p ON p.source_id=s.id WHERE p.id IS NULL OR p.status='changes'`))
  } else if (command === 'notes' && id) {
    for (const row of store.all<{target: string; notes: string}>(
      'SELECT target,notes FROM plan_reviews WHERE source_id=?', id)) {
      console.log(row.target, JSON.parse(row.notes))
    }
  } else if (command === 'export' && id && target) {
    const source = required(store.get<{ document: Uint8Array }>(
      "SELECT document FROM sources WHERE id=? AND kind='pdf'", id))
    writeFileSync(target, source.document, { flag: 'wx', mode: 0o600 })
  } else if (command === 'stage' && id && target) {
    console.log('Preview ready:', stage(store, id, target))
  } else {
    throw new Error('Use pending, notes <source>, export <source> <file.pdf>, or stage <source> <model-directory>.')
  }
} finally {
  store.db.close()
}
