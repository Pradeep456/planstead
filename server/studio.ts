import { writeFileSync } from 'node:fs'
import type { StoredFile } from './storage.ts'
import { stage } from './files.ts'
import { required, Store } from './store.ts'

const store = new Store()
const [command, id, target] = process.argv.slice(2)
try {
  if (command === 'pending') {
    console.table(await store.all(
      `SELECT s.id AS source,c.name AS community,a.company,s.kind,s.title,
              p.id AS revision,p.feedback
       FROM planstead.sources s JOIN planstead.communities c ON c.id=s.community_id JOIN planstead.accounts a ON a.id=c.account_id
       LEFT JOIN planstead.plans p ON p.source_id=s.id WHERE p.id IS NULL OR p.status='changes'`))
  } else if (command === 'notes' && id) {
    for (const row of await store.all<{target: string; notes: string}>(
      'SELECT target,notes FROM planstead.plan_reviews WHERE source_id=?', id)) {
      console.log(row.target, JSON.parse(row.notes))
    }
  } else if (command === 'export' && id && target) {
    const source = required(await store.get<{ document: StoredFile }>(
      "SELECT document FROM planstead.sources WHERE id=? AND kind='pdf'", id))
    writeFileSync(target, await store.readFile(source.document), { flag: 'wx', mode: 0o600 })
  } else if (command === 'stage' && id && target) {
    console.log('Preview ready:', await stage(store, id, target))
  } else {
    throw new Error('Use pending, notes <source>, export <source> <file.pdf>, or stage <source> <model-directory>.')
  }
} finally {
  await store.close()
}
