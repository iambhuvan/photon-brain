/**
 * Agent router tests — mocks sdk.send() AND classifyIntent
 * so no iMessage or Claude API calls needed.
 */
import { handleMessage } from './agent.ts'
import { db } from './memory/db.ts'

// ─── Patch classifyIntent to avoid live API calls ─────────────────────────────
import { $claude } from './claude.ts'

function cleanup() {
  db.run('DELETE FROM note_vectors')
  db.run('DELETE FROM note_links')
  db.run('DELETE FROM notes')
  db.run('DELETE FROM person_notes')
  db.run('DELETE FROM people')
  db.run('DELETE FROM decisions')
}
cleanup()

// ─── Mock SDK ─────────────────────────────────────────────────────────────────
const replies: string[] = []
const mockSdk = {
  send: async (_to: string, text: string) => { replies.push(text); return { sentAt: new Date() } },
  message: (msg: any) => ({
    ifFromOthers:  function() { return this },
    ifNotReaction: function() { return this },
    do:            function(fn: () => void) { fn(); return this },
    execute:       async function() {},
  }),
} as any

const MY_NUMBER = process.env.MY_PHONE_NUMBER!

function makeMsg(text: string | null, overrides: Partial<any> = {}): any {
  return {
    id: crypto.randomUUID(),
    text,
    sender: MY_NUMBER,
    isFromMe: false,
    isReaction: false,
    isGroupChat: false,
    chatId: `iMessage;${MY_NUMBER}`,
    date: new Date(),
    attachments: [],
    ...overrides,
  }
}

let passed = 0
let failed = 0
function assert(label: string, cond: boolean, extra = '') {
  if (cond) { console.log(`  ✓ ${label}`); passed++ }
  else       { console.error(`  ✗ ${label}${extra ? ' — ' + extra : ''}`); failed++ }
}

// ─── Guard: null text ─────────────────────────────────────────────────────────
console.log('\n── Guards ──')

replies.length = 0
await handleMessage(makeMsg(null), mockSdk)
assert('null text — no reply', replies.length === 0)

replies.length = 0
await handleMessage(makeMsg('   '), mockSdk)
assert('whitespace text — no reply', replies.length === 0)

replies.length = 0
await handleMessage(makeMsg('hello', { sender: '+19999999999' }), mockSdk)
assert('wrong sender — no reply', replies.length === 0)

// ─── Route: capture ───────────────────────────────────────────────────────────
console.log('\n── Routing ──')

// Stub classifyIntent for deterministic routing
const orig = $claude.classifyIntent
$claude.classifyIntent = async (text: string) => {
  if (text === 'CAPTURE')       return { type: 'capture', tags: ['test'] }
  if (text === 'RECALL')        return { type: 'recall', query: 'test' }
  if (text === 'PEOPLE_SAVE')   return { type: 'people_save', personName: 'Alice', noteText: 'builds robots' }
  if (text === 'PEOPLE_RECALL') return { type: 'people_recall', personName: 'Alice' }
  if (text === 'DIGEST')        return { type: 'digest' }
  if (text === 'HELP')          return { type: 'help' }
  if (text === 'UNKNOWN')       return { type: 'unknown' }
  return orig(text)
}

replies.length = 0
await handleMessage(makeMsg('CAPTURE'), mockSdk)
assert('capture route — replies', replies.length === 1)
assert('capture route — saved to store', db.query('SELECT id FROM notes LIMIT 1').get() !== null)

replies.length = 0
await handleMessage(makeMsg('RECALL'), mockSdk)
assert('recall route — replies', replies.length === 1)

replies.length = 0
await handleMessage(makeMsg('PEOPLE_SAVE'), mockSdk)
assert('people_save route — replies', replies.length === 1)
assert('people_save route — saved to store', db.query('SELECT name_key FROM people LIMIT 1').get() !== null)

replies.length = 0
await handleMessage(makeMsg('PEOPLE_RECALL'), mockSdk)
assert('people_recall route — replies', replies.length === 1)

replies.length = 0
await handleMessage(makeMsg('DIGEST'), mockSdk)
assert('digest route — replies', replies.length === 1)

replies.length = 0
await handleMessage(makeMsg('HELP'), mockSdk)
assert('help route — returns help text', replies[0]?.includes("what I can do") ?? false)

replies.length = 0
await handleMessage(makeMsg('UNKNOWN'), mockSdk)
assert('unknown route — returns help text', replies[0]?.includes("what I can do") ?? false)

// ─── Error handling ───────────────────────────────────────────────────────────
console.log('\n── Error handling ──')

const errSdk = {
  ...mockSdk,
  send: async () => { throw new Error('Simulated handler error') },
  message: mockSdk.message,
} as any

replies.length = 0
// Use a real sdk.send so error reply can land in replies[]
const errorReplies: string[] = []
const recoverySdk = {
  send: async (_: string, text: string) => {
    // first call throws, second (error reply) succeeds
    if (errorReplies.length === 0) {
      errorReplies.push('thrown')
      throw new Error('handler error')
    }
    errorReplies.push(text)
    return { sentAt: new Date() }
  },
  message: mockSdk.message,
} as any

await handleMessage(makeMsg('CAPTURE'), recoverySdk)
assert('error in handler — sends error reply', errorReplies.some(r => r.includes('Something went wrong')))

// ─── Restore & cleanup ────────────────────────────────────────────────────────
$claude.classifyIntent = orig
cleanup()

console.log(`\n── Results: ${passed} passed, ${failed} failed ──`)
if (failed > 0) process.exit(1)
