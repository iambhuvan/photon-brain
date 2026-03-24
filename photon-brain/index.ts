import { IMessageSDK, loggerPlugin, asRecipient } from '@photon-ai/imessage-kit'
import { handleMessage } from './agent.ts'
import { initScheduler, destroyScheduler } from './scheduler.ts'
import { migrateFromJson } from './memory/store.ts'
import { initSessionManager, persistSessions } from './terminal/session-manager.ts'
import { initReminders, destroyReminders } from './handlers/set-reminder.ts'
import { startWebhookServer, stopWebhookServer } from './webhook/server.ts'

// ─── Env validation ───────────────────────────────────────────────────────────

if (!process.env.OPENROUTER_API_KEY) throw new Error('Missing OPENROUTER_API_KEY in .env')
if (!process.env.MY_PHONE_NUMBER)   throw new Error('Missing MY_PHONE_NUMBER in .env')

// Validate phone format (throws if invalid)
asRecipient(process.env.MY_PHONE_NUMBER)

// ─── SDK ─────────────────────────────────────────────────────────────────────

const isDev = process.env.NODE_ENV !== 'production'

const sdk = new IMessageSDK({
  debug: isDev,
  plugins: isDev
    ? [loggerPlugin({ logNewMessage: true, level: 'info' })]
    : [],
  watcher: {
    pollInterval: 500,
    excludeOwnMessages: false,
    unreadOnly: false,
    since: new Date(), // only messages from this session — prevents replaying history on restart
  },
})

// ─── Self-chat echo dedup ─────────────────────────────────────────────────────
// In self-chat (texting yourself), iMessage delivers the agent's own replies
// back as incoming messages with isFromMe=false. We track recently sent text
// and skip echoes within a 30-second window (SDK sends take 10s+ to complete).

const processedIds = new Set<string>()           // dedup by message ID
const recentlySentTexts = new Set<string>()      // dedup agent-sent echoes by content
const recentlyProcessed = new Map<string, number>() // dedup incoming by fingerprint+time

function normalize(text: string): string {
  return text.trim().replace(/\s+/g, ' ')
}

function trackSent(text: string) {
  recentlySentTexts.add(normalize(text))
  setTimeout(() => recentlySentTexts.delete(normalize(text)), 30000)
}

// Returns true (and records) if this fingerprint was seen in the last 10s.
// Prevents the same user message being processed twice (sent + echo copies).
function isDuplicateIncoming(fingerprint: string): boolean {
  const now = Date.now()
  const last = recentlyProcessed.get(fingerprint)
  if (last && now - last < 10_000) return true
  recentlyProcessed.set(fingerprint, now)
  // Prune old entries
  for (const [k, t] of recentlyProcessed) {
    if (now - t > 30_000) recentlyProcessed.delete(k)
  }
  return false
}

// Proxy sdk.send so every outgoing message is tracked
const trackedSdk = new Proxy(sdk, {
  get(target, prop) {
    if (prop !== 'send') return (target as any)[prop]
    return async (...args: Parameters<typeof target.send>) => {
      // Track BEFORE awaiting — the SDK promise may timeout even though
      // AppleScript delivers the message. Without pre-tracking the echo
      // arrives unguarded and causes an infinite processing loop.
      const content = args[1]
      if (typeof content === 'string') trackSent(content)
      return target.send(...args).catch(() => {
        // Timeout errors are expected — AppleScript already delivered the message
      })
    }
  },
}) as typeof sdk

// ─── Init ─────────────────────────────────────────────────────────────────────

initSessionManager()
initReminders(sdk)
startWebhookServer()
await migrateFromJson()

// ─── Scheduler ────────────────────────────────────────────────────────────────

await initScheduler(trackedSdk)

// ─── Watcher ─────────────────────────────────────────────────────────────────

await sdk.startWatching({
  onDirectMessage: async (msg) => {
    if (processedIds.has(msg.id)) return
    if (msg.text && recentlySentTexts.has(normalize(msg.text))) return

    // Fingerprint = text + first attachment filename (covers image/voice dedup)
    const attachKey = msg.attachments?.[0]?.filename ?? ''
    const fingerprint = normalize(msg.text ?? '') + '|' + attachKey
    if (isDuplicateIncoming(fingerprint)) return

    processedIds.add(msg.id)
    await handleMessage(msg, trackedSdk)
  },
  onError: (err) => {
    console.error('[Watcher]', err.message)
  },
})

console.log('🧠 photon-brain is running. Text yourself to begin.')

// ─── Graceful shutdown ────────────────────────────────────────────────────────

process.on('SIGINT', async () => {
  console.log('\nShutting down...')
  await destroyScheduler()   // saves scheduler-state.json
  destroyReminders()         // cleans up reminder timers
  persistSessions()          // saves terminal sessions
  stopWebhookServer()        // stops HTTP server
  sdk.stopWatching()
  await sdk.close()          // closes DB safely
  process.exit(0)
})
