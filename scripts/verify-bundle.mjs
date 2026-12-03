import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(process.argv[2])
const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
await access(resolve(root, manifest.dsh.bundle.patch))
const { apply } = await import(pathToFileURL(resolve(root, manifest.main)).href)
assert.equal(typeof apply, 'function')

const events = new Map()
const tools = new Map()
apply({
  on(name, handler) { events.set(name, handler) },
  tools: { register(tool) { tools.set(tool.name, tool) } },
})

assert.equal(typeof events.get('session/event'), 'function')
assert.equal(typeof tools.get('insights_timeline')?.run, 'function')
assert.equal(typeof tools.get('insights_search')?.run, 'function')
events.get('session/event')(
  { id: 'bundle-smoke' },
  { type: 'user', seq: 1, timestamp: 1000, text: '决定采用 SQLite 保存档案。' },
)
const timeline = await tools.get('insights_timeline').run({ sessionId: 'bundle-smoke' })
assert.equal(timeline.stats.total, 1)
assert.match(timeline.items[0].detail, /SQLite/)
const knowledge = await tools.get('insights_search').run({ q: 'SQLite' })
assert.ok(knowledge.length > 0)
console.log('Packed Insights host loaded, processed an event, and answered both tool queries.')
