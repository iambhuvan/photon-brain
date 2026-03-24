# photon-brain: Complete Technical Explanation

> Everything about what we built, how it works, what powers it, and where it's going next — written for everyone, not just developers.

---

## Table of Contents

1. [What Is photon-brain?](#1-what-is-photon-brain)
2. [The Big Picture](#2-the-big-picture)
3. [Current Features (v1)](#3-current-features-v1)
4. [How a Message Flows Through the System](#4-how-a-message-flows-through-the-system)
5. [Component Deep Dives](#5-component-deep-dives)
   - [Entry Point (index.ts)](#51-entry-point-indexts)
   - [The Agent Router (agent.ts)](#52-the-agent-router-agentts)
   - [Claude AI Integration (claude.ts)](#53-claude-ai-integration-claudets)
   - [Memory Store (memory/store.ts)](#54-memory-store-memorystorets)
   - [The Handlers](#55-the-handlers)
   - [The Daily Digest Scheduler (scheduler.ts)](#56-the-daily-digest-scheduler-schedulerts)
6. [Data Models — What Gets Stored](#6-data-models--what-gets-stored)
7. [The Six Intent Types](#7-the-six-intent-types)
8. [What Powers It: @photon-ai/imessage-kit](#8-what-powers-it-photon-aiimessage-kit)
9. [Error Handling](#9-error-handling)
10. [Key Design Decisions](#10-key-design-decisions)
11. [What photon-brain vs. Supermemory](#11-what-photon-brain-vs-supermemory)
12. [The v2 Roadmap: What's Coming](#12-the-v2-roadmap-whats-coming)
13. [File Structure Reference](#13-file-structure-reference)

---

## 1. What Is photon-brain?

**photon-brain** is an AI-powered second brain and relationship CRM that lives inside iMessage. You run it on your Mac, and it watches your iMessage conversations 24/7.

The core philosophy: **the best interface for your thoughts is the one you already use**. Instead of opening a notes app, switching context, or remembering which app does what — you just text yourself. The agent understands what you're trying to do, saves it, retrieves it, or summarizes it — all within iMessage, instantly.

It is not a cloud product. Everything lives on your Mac. Your notes, your people, your thoughts — all private, all offline, all yours.

### What it does right now

| You send | Agent does |
|---|---|
| `just read that sleep consolidates memory` | Saves it with AI-extracted topic tags |
| `had lunch with Jake, he's pivoting to B2B` | Files a note under Jake in your people CRM |
| `what do I know about sleep?` | Searches your notes, synthesizes a natural answer |
| `remind me about Jake` | Summarizes everything saved about Jake |
| `digest` | Bullets everything captured in the last 24 hours |
| `help` | Shows available commands |

Every morning at 8am, it automatically sends you a digest of what you captured the previous day — no prompting needed.

---

## 2. The Big Picture

```
┌──────────────────────────────────────────────────────────────────┐
│                          YOUR IPHONE                             │
│                                                                  │
│  You type: "had lunch with Jake, he's pivoting to B2B"           │
│                              │                                   │
└──────────────────────────────┼───────────────────────────────────┘
                               │  Apple iMessage network
                               ▼
┌──────────────────────────────────────────────────────────────────┐
│                           YOUR MAC                               │
│                                                                  │
│  ┌─────────────┐   ┌──────────────┐   ┌──────────────────────┐  │
│  │ iMessage DB │   │ photon-brain │   │  Claude AI           │  │
│  │ (chat.db)   │──▶│  (agent)     │──▶│  via OpenRouter      │  │
│  └─────────────┘   └──────┬───────┘   └──────────────────────┘  │
│                            │                                     │
│               ┌────────────┼────────────┐                        │
│               ▼            ▼            ▼                        │
│         notes.db.json  people.db.json  scheduler-state.json      │
└──────────────────────────────────────────────────────────────────┘
                               │
                               │  Reply delivered to your iPhone
                               ▼
┌──────────────────────────────────────────────────────────────────┐
│                          YOUR IPHONE                             │
│  "Saved a note about Jake."                                      │
└──────────────────────────────────────────────────────────────────┘
```

Everything runs locally on your Mac. The only thing that leaves is text sent to Claude (via OpenRouter/Vertex AI) to understand and generate language. Your memory files never leave your machine.

---

## 3. Current Features (v1)

### Second Brain — Note Capture

**What it does:** When you text yourself any thought, idea, quote, link, or fact, the agent saves it with AI-generated topic tags so you can find it later.

**Example:**
- You: `DHH says the best code is code you delete`
- Agent: `Got it. Saved with tags: programming, quotes`

The Claude Haiku model extracts 1–3 short lowercase tags from your text automatically. You never have to categorize anything manually.

### Second Brain — Note Recall

**What it does:** When you ask a question about a topic, the agent searches your saved notes and synthesizes a natural, conversational answer using Claude Sonnet.

**Example:**
- You: `what do I know about DHH or rails philosophy?`
- Agent: `You've captured a few thoughts on this. DHH's view is that the best code is code you delete — favoring simplicity over cleverness. You also noted that Rails optimizes for programmer happiness...`

It doesn't just quote your notes back verbatim. It synthesizes them into something readable, like a smart assistant who read your notes for you.

### People CRM — Save

**What it does:** When you mention meeting or talking with someone, the agent files a note under that person's name in your relationship memory.

**Example:**
- You: `had coffee with Sara, she's launching a no-code tool for designers`
- Agent: `Saved a note about Sara.`

Over time, you build a rich picture of every person you interact with — what they're working on, what you talked about, when you last connected.

### People CRM — Recall

**What it does:** When you ask about a person, the agent retrieves everything it knows about them and delivers a conversational summary.

**Example:**
- You: `remind me about Sara`
- Agent: `Sara is a designer-turned-founder. You first connected in January and had coffee recently. She's building a no-code tool aimed at designers, and mentioned she's in early fundraising mode...`

### Daily Digest

**What it does:** On demand (type `digest`) or automatically at 8am every morning, the agent sends you a bulleted summary of everything you captured in the last 24 hours.

**Example:**
- Agent: `Here's what you captured recently:\n• [health] Sleep consolidates memory — napping after learning improves retention\n• [programming] DHH: best code is deleted code\n• [people] Had coffee with Sara — she's building no-code for designers`

This keeps your captured thoughts from going stale. You see patterns you might have missed.

### Help

Type `help` and the agent explains everything it can do in plain language.

### Automatic 8am Digest

You don't have to remember to check in. Every morning at 8am, the agent sends you your digest automatically. The scheduler persists across restarts — if you restart the agent, it picks up where it left off without scheduling duplicate digests.

### Self-Chat Echo Deduplication

A tricky edge case: when you text yourself in iMessage, your own replies come back as new incoming messages. Without deduplication, the agent would see its own replies, try to process them as new input, and loop forever.

We solved this with a two-layer approach:
1. **processedIds** — each message has a unique ID; once processed, it's ignored.
2. **recentlySentTexts** — we track the exact text of every message we send, and if the same text arrives as an incoming message within 8 seconds, we discard it as an echo.

### 13/13 Tests Passing

All routes (capture, recall, people_save, people_recall, digest, help, unknown) are covered by an automated test suite that runs with `bun test`. Tests use mock intent classifiers so they don't make real API calls.

---

## 4. How a Message Flows Through the System

Here is the exact sequence of events, step by step, from the moment you send a message:

```
1. You send a message from your iPhone
       │
       ▼
2. Apple delivers it to iMessage on your Mac
       │
       ▼
3. iMessage writes it to ~/Library/Messages/chat.db (SQLite)
       │
       ▼
4. @photon-ai/imessage-kit polls chat.db every 2 seconds
       │
       ▼
5. SDK detects a new message → fires onDirectMessage callback
       │
       ▼
6. index.ts checks:
   a) processedIds — have we already handled this message ID?
   b) recentlySentTexts — is this text our own echo?
   If either check fails → discard and return.
       │
       ▼
7. handleMessage() in agent.ts is called
       │
       ▼
8. Three guards:
   a) Is there text? (skip tapbacks/image-only messages)
   b) Is the sender MY_PHONE_NUMBER? (ignore strangers)
   c) MessageChain: .ifFromOthers().ifNotReaction() (skip reactions)
       │
       ▼
9. classifyIntent() calls Claude Haiku with the message text
   → Returns one of: capture / recall / people_save /
                     people_recall / digest / help / unknown
       │
       ▼
10. Route to the right handler:
    capture      → handleCapture()
    recall       → handleRecall()
    people_save  → handlePeopleSave()
    people_recall→ handlePeopleRecall()
    digest       → handleDigest()
    help/unknown → send HELP_TEXT
       │
       ▼
11. Handler reads/writes memory files and calls Claude if needed
       │
       ▼
12. sdk.send() delivers the reply back to your iPhone via AppleScript
       │
       ▼
13. trackedSdk intercepts the send → adds text to recentlySentTexts
    (8-second TTL to prevent echo loop)
```

Total time from you hitting send to receiving a reply: typically 2–5 seconds.

---

## 5. Component Deep Dives

### 5.1 Entry Point (index.ts)

**What it does:** Boots the entire system. It:
- Validates required environment variables (`OPENROUTER_API_KEY`, `MY_PHONE_NUMBER`)
- Creates the iMessage SDK instance with polling every 2 seconds
- Wraps the SDK in a JavaScript Proxy that tracks every sent message (for echo dedup)
- Initializes the daily digest scheduler
- Starts watching for new messages
- Handles graceful shutdown on Ctrl+C (saves scheduler state, closes DB)

**The Proxy trick:**

```typescript
const trackedSdk = new Proxy(sdk, {
  get(target, prop) {
    if (prop !== 'send') return target[prop]
    return async (...args) => {
      const result = await target.send(...args)
      const content = args[1]
      if (typeof content === 'string') trackSent(content)
      return result
    }
  },
})
```

Instead of modifying every place we call `sdk.send()`, we wrap the SDK itself so any call to `trackedSdk.send()` automatically tracks the sent text. Clean and invisible.

---

### 5.2 The Agent Router (agent.ts)

**What it does:** The brain of the operation. It receives every incoming message and decides what to do with it.

Three layers of filtering before any AI call is made:
1. **Empty text guard** — skip tapbacks (reactions like ❤️) and image-only messages
2. **Sender guard** — only respond to your own phone number, nobody else's
3. **MessageChain guard** — use the SDK's fluent API to confirm the message is from "others" (self-chat convention) and is not a reaction

Then it calls `classifyIntent()` to understand the message, and routes to the appropriate handler. Any errors are caught gracefully — if a send fails, the agent silences itself rather than looping.

---

### 5.3 Claude AI Integration (claude.ts)

**What it does:** All communication with Claude lives here. Four distinct AI calls:

#### Intent Classification (Claude Haiku — fast, cheap)

Every incoming message goes through this. Claude Haiku reads the message and returns a JSON object with one of the six intent types. Uses a detailed system prompt with examples and strict formatting rules.

Why Haiku? It's 10x cheaper than Sonnet and fast enough that you don't notice the latency. For a binary classification task, it's more than capable.

#### Recall Synthesis (Claude Sonnet — quality)

When recalling notes, Sonnet reads your relevant notes and synthesizes a natural, conversational answer. It doesn't just paste your notes — it thinks and responds like a person who read them.

#### Person Summary (Claude Sonnet)

When recalling a person, Sonnet reads all your notes about them in chronological order and produces a coherent narrative: who they are, key facts, most recent update.

#### Daily Digest Generation (Claude Sonnet)

When generating the morning digest, Sonnet reads all notes from the last 24 hours and groups them into 3–5 bullet points. Related items get clustered together.

#### Reliability Features

- **AbortSignal.timeout(20s)** — every API call times out after 20 seconds instead of hanging forever
- **Retry wrapper** — up to 2 retries with exponential backoff (1s, 2s) for transient failures
- **JSON cleaning** — the raw AI response sometimes has markdown fences (```json...```); we strip those before parsing

---

### 5.4 Memory Store (memory/store.ts)

**What it does:** Simple, durable, human-readable storage for notes and people. Uses two JSON files:

- `memory/notes.db.json` — array of NoteEntry objects
- `memory/people.db.json` — array of PersonEntry objects

**Notes functions:**
- `saveNote(entry)` — appends a new note to the file
- `searchNotes(query)` — keyword search: splits query into words, checks if any word appears in the note text or tags (case-insensitive, words >2 characters)
- `getRecentNotes(hours)` — returns notes created within the last N hours (used by the digest)

**People functions:**
- `upsertPerson(name, noteText)` — adds a note under a person; creates the person if they don't exist yet
- `getPersonByName(name)` — case-insensitive lookup (stored as lowercase key, displayed with original casing)

**Why JSON files instead of a database?**

JSON files are human-readable, zero-dependency, and trivially inspectable. You can open `notes.db.json` in any text editor and see exactly what's stored. For a personal single-user tool, this is the right tradeoff. (v2 will move to SQLite with proper full-text search.)

---

### 5.5 The Handlers

Four handler files, each responsible for one intent:

#### handlers/capture.ts
1. Calls `saveNote()` with the raw message text and AI-extracted tags
2. Replies: `"Got it. Saved with tags: sleep, health"`

#### handlers/recall.ts
1. Calls `searchNotes(query)` — keyword search across all saved notes
2. If no notes found: replies with a friendly empty-state message
3. If notes found: calls `synthesizeRecall()` which sends them to Claude Sonnet
4. Replies with the synthesized answer

#### handlers/people.ts
- **handlePeopleSave**: calls `upsertPerson()`, replies `"Saved a note about [Name]."`
- **handlePeopleRecall**: calls `getPersonByName()`, if found calls `summarizePerson()` (Claude Sonnet), replies with the summary. If not found, says so.

#### handlers/digest.ts
1. Calls `getRecentNotes(24)` — everything from the last 24 hours
2. If empty: replies with an encouragement message
3. If notes exist: calls `generateDailyDigest()` (Claude Sonnet), replies with the bulleted digest

---

### 5.6 The Daily Digest Scheduler (scheduler.ts)

**What it does:** Sends the morning digest at 8am every day without you having to ask for it.

**The tricky part:** The SDK is configured with `excludeOwnMessages: true`, which means any message the agent sends to itself is invisible to the watcher. We can't just schedule a message saying "digest" because the watcher would never see it.

**The solution:** Schedule a dummy "." message at 8am, and handle the digest inside the `onSent` callback — which fires when the send completes, not when a message is received. This bypasses the exclusion filter entirely.

**Persistence across restarts:** The scheduler state is saved to `scheduler-state.json` on shutdown (Ctrl+C triggers graceful shutdown). On the next boot, the state is restored. If the scheduled time has already passed (e.g., the agent was down during the 8am window), those messages are skipped cleanly.

```
Boot → restore state → schedule next 8am → watch messages
                                                 ↓
                               8am fires → onSent → getRecentNotes()
                                                   → generateDailyDigest()
                                                   → sdk.send() → your iPhone
```

---

## 6. Data Models — What Gets Stored

### Note Entry

```typescript
interface NoteEntry {
  id: string        // "f47ac10b-58cc-..."  (unique ID)
  text: string      // "sleep consolidates memory"
  tags: string[]    // ["sleep", "health", "memory"]
  source: 'capture' | 'decision'
  createdAt: string // "2026-03-21T14:30:00.000Z"
}
```

### Person Entry

```typescript
interface PersonEntry {
  nameKey: string      // "jake"  (lowercase, for lookups)
  displayName: string  // "Jake"  (original casing, for display)
  notes: PersonNote[]
}

interface PersonNote {
  text: string   // "he's pivoting to B2B, met at startup event"
  date: string   // "2026-03-21T12:00:00.000Z"
}
```

Both are stored as JSON arrays in files inside `memory/`. Human-readable, zero overhead, always there when you look for them.

---

## 7. The Six Intent Types

| Intent | When used | What Claude returns |
|---|---|---|
| `capture` | Sharing any thought, idea, quote, or link | `{"type":"capture","tags":["sleep","health"]}` |
| `recall` | Asking about a topic | `{"type":"recall","query":"sleep"}` |
| `people_save` | Mentioning meeting/talking with someone | `{"type":"people_save","personName":"Jake","noteText":"..."}` |
| `people_recall` | Asking about a specific person | `{"type":"people_recall","personName":"Jake"}` |
| `digest` | Asking for a summary / "digest" / "summary" | `{"type":"digest"}` |
| `help` | Asking what the agent does | `{"type":"help"}` |
| `unknown` | None of the above | `{"type":"unknown"}` — falls back to help text |

`help` and `unknown` both show the help menu — so if someone says something the agent can't figure out, it tells them what it can do instead of failing silently.

---

## 8. What Powers It: @photon-ai/imessage-kit

**@photon-ai/imessage-kit** is the TypeScript SDK we use to interact with iMessage on macOS. Without it, we'd have to write all the SQLite querying, AppleScript sending, and polling logic ourselves. This is what the SDK provides:

### How iMessage Works on macOS (the Foundation)

iMessage on Mac stores all messages in a SQLite database at `~/Library/Messages/chat.db`. Apple doesn't provide a developer API for this. The SDK does two things:

1. **Reading** — queries `chat.db` using SQLite to detect new messages
2. **Sending** — uses AppleScript to automate the Messages app to send replies

This is why the SDK requires **Full Disk Access** permission in macOS System Settings — without it, no app can read your message database.

### Sending Messages

```typescript
// Text
await sdk.send('+1234567890', 'Hello!')

// Text + image
await sdk.send('+1234567890', {
  text: 'Check this out!',
  images: ['photo.jpg']
})

// Send a PDF, CSV, or any file
await sdk.sendFile('+1234567890', '/path/to/document.pdf')

// Send to a group chat
await sdk.send('chat45e2b868...', 'Hey team!')

// Send multiple messages at once
await sdk.sendBatch([
  { to: '+1111111111', content: 'Hi Alice' },
  { to: '+2222222222', content: 'Hi Bob' },
])
```

Supports: text, images (local or URL — auto-downloaded), files (PDF, DOCX, CSV, ZIP, MP4, and more), group chats. You can send to a phone number OR an email address.

### Reading & Querying Messages

```typescript
// Get recent messages with filters
const result = await sdk.getMessages({
  sender: '+1234567890',
  unreadOnly: true,
  limit: 20,
  since: new Date('2026-01-01'),
  search: 'meeting'
})

// Get all unread messages grouped by sender
const unread = await sdk.getUnreadMessages()
// { total: 5, senderCount: 2, messages: [...] }
```

### Real-Time Watching

```typescript
await sdk.startWatching({
  onMessage:       (msg) => { /* every message */ },
  onDirectMessage: (msg) => { /* DMs only */      },
  onGroupMessage:  (msg) => { /* groups only */   },
  onError:         (err) => { /* errors */        },
})

sdk.stopWatching() // stop when done
```

Polls `chat.db` on a configurable interval (default: 2 seconds). We use `onDirectMessage` in photon-brain.

### The Message Chain API — Fluent Filtering

One of the SDK's most elegant features. Instead of writing a wall of if-statements to filter messages, you chain conditions:

```typescript
await sdk.message(msg)
  .ifFromOthers()       // only process messages from others (not myself)
  .ifNotReaction()      // skip tapbacks (❤️, 👍, etc.)
  .ifGroupChat()        // only in group chats
  .matchText(/hello/i)  // only if text matches a pattern
  .replyText('Hi!')     // send this reply if all conditions pass
  .execute()            // run it
```

In photon-brain we use `.ifFromOthers().ifNotReaction().do(callback).execute()` to filter out tapbacks and our own echoes before routing to the intent classifier.

### List and Manage Chats

```typescript
const groups = await sdk.listChats({
  type: 'group',
  hasUnread: true,
  sortBy: 'recent',
  limit: 20
})
// Returns: chatId, displayName, isGroup, unreadCount
```

### Scheduling — MessageScheduler

The SDK includes a full scheduling system. We use it for the daily 8am digest:

```typescript
const scheduler = new MessageScheduler(sdk, config, {
  onSent:     (msg, result) => { /* fired when message sends */ },
  onError:    (msg, err)    => { /* fired on failure */ },
  onComplete: (msg)         => { /* fired when done */ },
})

// One-time
scheduler.schedule({
  to: '+1234567890',
  content: 'Reminder!',
  sendAt: new Date(Date.now() + 5 * 60 * 1000)
})

// Recurring
scheduler.scheduleRecurring({
  to: '+1234567890',
  content: 'Good morning!',
  startAt: new Date(),
  interval: 'daily',   // 'hourly' | 'daily' | 'weekly' | 'monthly' | milliseconds
})

// Persistence
const state = scheduler.export()   // save to disk
scheduler.import(state)             // restore on restart

scheduler.destroy()  // clean shutdown
```

### Smart Reminders — Human Language Scheduling

A higher-level wrapper that understands natural language time expressions:

```typescript
const reminders = new Reminders(sdk)

reminders.in('5 minutes',  '+1234567890', 'Take a break!')
reminders.in('2 hours',    '+1234567890', 'Call the client')
reminders.at('5pm',        '+1234567890', 'End of day review')
reminders.at('tomorrow 9am', '+1234567890', 'Morning standup')
reminders.at('friday 2pm', '+1234567890', 'Weekly sync')
```

Supported formats: `"5 minutes"`, `"2 hours"`, `"1 day"`, `"5pm"`, `"5:30pm"`, `"tomorrow 9am"`, `"friday 2pm"`.

### Plugin System

The SDK supports middleware-style plugins. We use the built-in logger plugin in dev mode:

```typescript
sdk.use(loggerPlugin({
  level: 'info',
  logNewMessage: true,
  colored: true,
}))

// Or write your own:
sdk.use({
  name: 'my-plugin',
  onInit:       async () => { /* runs when SDK starts */ },
  onBeforeSend: async (to, content) => { return { to, content } },
  onAfterSend:  async (result) => { /* runs after send */ },
  onDestroy:    async () => { /* runs on close */ },
})
```

### Webhook Support

The SDK can forward every message to an HTTP endpoint — useful if you want to log messages to an external system or trigger workflows:

```typescript
const sdk = new IMessageSDK({
  webhook: {
    url: 'https://your-server.com/messages',
    headers: { Authorization: 'Bearer your-token' }
  }
})
```

### Attachment Helpers

```typescript
import {
  attachmentExists,
  downloadAttachment,
  getAttachmentSize,
  isImageAttachment,
  isVideoAttachment,
  isAudioAttachment,
} from '@photon-ai/imessage-kit'

if (await attachmentExists(attachment)) {
  const size = await getAttachmentSize(attachment)
  if (isImageAttachment(attachment)) {
    await downloadAttachment(attachment, '/path/to/save.jpg')
  }
}
```

Supports: images (JPG, PNG, GIF, HEIC, WEBP, AVIF), documents (PDF, DOCX, XLSX, PPTX, TXT, RTF), data files (CSV, JSON, XML), archives (ZIP, RAR), media (MP4, MOV, MP3, M4A), contacts (VCF).

### Error Types

The SDK provides specific error types so you can handle failures precisely:

```typescript
import { SendError, DatabaseError, PlatformError } from '@photon-ai/imessage-kit'

try {
  await sdk.send('+1234567890', 'Hello')
} catch (error) {
  if (error instanceof SendError)     { /* AppleScript send failed */ }
  if (error instanceof DatabaseError) { /* SQLite read failed */ }
  if (error instanceof PlatformError) { /* Not on macOS, etc. */ }
}
```

In photon-brain, we specifically catch `SendError` and silence it — because if sending fails, trying to send an error message would just fail again.

### The Message Object

Every message the SDK delivers has:

```typescript
interface Message {
  id: string                // unique message ID
  guid: string              // Apple's GUID
  text: string | null       // message text (null for image-only)
  sender: string            // phone number or email
  senderName: string | null
  chatId: string            // unique chat identifier
  isGroupChat: boolean
  isFromMe: boolean         // was this sent by you?
  isRead: boolean
  service: 'iMessage' | 'SMS' | 'RCS'
  attachments: Attachment[]
  date: Date
  isReaction: boolean       // is this a tapback?
  reactionType: 'love' | 'like' | 'dislike' | 'laugh' | 'emphasize' | 'question' | null
  isReactionRemoval: boolean
  associatedMessageGuid: string | null
}
```

---

## 9. Error Handling

Three layers of error protection:

**Layer 1 — API retries (claude.ts)**
Every Claude API call is wrapped in `withRetry()` — up to 2 retries with exponential backoff. Handles transient network errors and temporary rate limits.

**Layer 2 — Timeout (claude.ts)**
Every fetch call has `AbortSignal.timeout(20_000)` — 20 seconds. If Claude takes longer than that, the call is aborted and an error is thrown (which triggers a retry, then eventually fails cleanly).

**Layer 3 — Agent catch (agent.ts)**
The entire message handler is wrapped in try/catch:
- `SendError` → silenced (don't try to reply if sending is broken)
- All other errors → log the error, then try to send `"Something went wrong. Try again."` to the user

---

## 10. Key Design Decisions

### Why iMessage instead of an app?

The interface you already use 100 times a day is more powerful than any app you'll remember to open 3 times. Capture friction is the enemy of second brains. Zero new interface, zero new habit required.

### Why local instead of cloud?

Your thoughts are private. No account, no subscription, no data breach risk. Everything lives in JSON files you can read, copy, or delete yourself.

### Why JSON files instead of a database?

For a single-user personal tool running on one machine, JSON files are perfectly sufficient and have a major advantage: they're human-readable. You can open `notes.db.json` in any text editor. Simple wins over sophisticated when simple is good enough.

### Why Claude Haiku for classification and Claude Sonnet for synthesis?

Haiku is 10x cheaper than Sonnet and nearly as good at binary classification tasks. We only pay the Sonnet premium when generating outputs you'll actually read — recall answers, person summaries, and digests. This keeps costs near-zero for a personal tool.

### Why OpenRouter instead of direct Anthropic API?

OpenRouter provides a single API key that works across many model providers. It makes it easy to switch models or providers without changing code. We also tested Vertex AI (Google Cloud's Claude hosting) as an alternative.

### Why Bun instead of Node.js?

Bun loads `.env` automatically (no `dotenv` package needed), has a built-in SQLite driver (though we don't use it yet), runs TypeScript natively without a build step, and is significantly faster. It's also what the `CLAUDE.md` spec recommended.

---

## 11. What photon-brain vs. Supermemory

[Supermemory](https://supermemory.ai) is the most well-known personal memory tool. Here's how we're different:

| | photon-brain | Supermemory |
|---|---|---|
| **Interface** | iMessage — already on your phone | Web app + browser extension |
| **Privacy** | 100% local, never leaves your Mac | Cloud-hosted |
| **Relationships** | Built-in people CRM | Notes only |
| **Automation** | Daily digest sent to you proactively | Manual |
| **Deployment** | Runs on your Mac | Cloud service |
| **Cost** | API calls only (~$0/month for personal use) | Subscription |
| **Offline** | Fully offline (except AI calls) | Requires internet |
| **Ecosystem** | Native Apple ecosystem | Platform-agnostic |

We're not trying to be Supermemory. We're building something more personal, more ambient, and more integrated into how people already use their phones.

---

## 12. The v2 Roadmap: What's Coming

These are the planned features for the next phase of development. Each one was chosen to solve a real problem with how people capture and retrieve knowledge.

### Semantic Search (No More Keyword Matching)

**Problem:** The current search misses notes unless you use the exact words. Search for "meetings" won't find notes tagged "sync" or "standup."

**Solution:** Embed every note as a vector using a local embedding model (HuggingFace Transformers, running entirely on-device). Store vectors in SQLite with the `sqlite-vec` extension. Search by meaning, not keywords.

**Result:** "what did I learn about productivity?" finds everything related to that concept, regardless of what words you used when capturing.

### Hashtag Routing

**Problem:** Right now, the AI decides where every note goes. Sometimes you want to be explicit.

**Solution:** If your message contains `#`, route it as a tagged capture without needing AI classification. `"learned about spaced repetition #learning #memory"` goes straight to storage. Faster, more predictable.

### Multi-Modal Capture (OCR + Voice + URLs)

**Problem:** You can't capture photos, voice memos, or web pages yet.

**Solutions:**
- **OCR:** Drop an image → extract text automatically using Apple's Vision framework. Screenshot a tweet, a whiteboard, a recipe — it becomes searchable text.
- **Voice:** Send a voice memo → transcribe to text using Whisper (local). Your spoken thoughts become written memory.
- **URLs:** Paste a link → fetch the page, extract the main content (via Mozilla Readability), summarize it and save it. Never lose an article you meant to read again.

### Knowledge Graph

**Problem:** Notes about people, topics, and ideas are isolated. Jake works at a startup. You learned about B2B sales. That startup is in the B2B space. These connections currently exist nowhere.

**Solution:** Build a relationship graph: notes → topics → people → companies. Over time you see your own thinking patterns: what topics recur, who's connected to what, where your energy is going.

### Spaced Repetition for Ideas

**Problem:** You capture ideas, but never revisit them. They sit in your notes forever, unprocessed.

**Solution:** Use the FSRS spaced repetition algorithm (used in flashcard apps like Anki) to schedule re-delivery of your own notes. Every few days, the agent sends you a note you captured weeks ago with "Worth revisiting?" This is how knowledge actually moves from short-term to long-term memory.

### Thinking Out Loud Mode

**Problem:** Sometimes you want to think through a problem, not just capture a fact.

**Solution:** Start a message with "thinking:" and the agent enters dialogue mode — it asks you questions, challenges your assumptions, helps you reason through something. Like rubber duck debugging but with an AI that knows your context.

### Decision Journal

**Problem:** We make decisions constantly but rarely track them or review outcomes.

**Solution:** "decided to X because Y, expected outcome Z" → saved as a decision with date and expected outcome. Months later, the agent asks: "How did that decision turn out?" Over time you get data on your own decision-making patterns.

### MCP Server

**Problem:** Your notes are trapped inside this tool. You can't access them from Claude.ai, from a desktop app, or from other AI tools.

**Solution:** Build an MCP (Model Context Protocol) server that exposes your notes as tools any compatible AI client can query. Your memory becomes portable across any AI interface.

### Apple Ecosystem Integrations

- **Calendar:** "I have a meeting with Jake tomorrow" → agent checks your calendar, briefs you on Jake before the meeting
- **Reminders:** "remind me about Sara before I see her Friday" → iCloud reminder set automatically
- **Contacts:** When you save a note about someone, optionally enrich it from your contacts (job title, company, etc.)

### Proactive Intelligence

Moving from reactive (you ask, it answers) to proactive (it notices things and tells you):
- If you haven't texted Jake in 6 weeks and you have upcoming meetings with his company, the agent tells you
- If you captured 10 notes about "focus" this month, the agent notices the pattern
- Weekly intelligence briefing every Sunday: patterns in your notes, people you should reconnect with, ideas that connect

---

## 13. File Structure Reference

```
photon-brain/
│
├── index.ts                    ← Boot, SDK setup, echo dedup, watcher, shutdown
├── agent.ts                    ← Main message handler and intent router
├── claude.ts                   ← All Claude AI calls (classify, recall, person, digest)
├── scheduler.ts                ← Daily 8am digest scheduler, persistence
├── test-agent.ts               ← 13 automated tests
│
├── handlers/
│   ├── capture.ts              ← Save a new note
│   ├── recall.ts               ← Search notes and synthesize answer
│   ├── people.ts               ← Save/recall person notes
│   └── digest.ts               ← Generate and send digest
│
├── memory/
│   ├── store.ts                ← Read/write functions for JSON files
│   ├── notes.db.json           ← All captured notes (created at runtime)
│   └── people.db.json          ← All person CRM entries (created at runtime)
│
├── scheduler-state.json        ← Scheduler persistence (created at runtime)
│
├── package.json                ← Dependencies: @photon-ai/imessage-kit, google-auth-library
├── .env                        ← OPENROUTER_API_KEY, MY_PHONE_NUMBER, GCP settings
├── CLAUDE.md                   ← Dev conventions (use Bun, not Node)
└── EXPLANATION.md              ← This file
```

### Dependencies

| Package | What it does |
|---|---|
| `@photon-ai/imessage-kit` | Everything iMessage: read chat.db, send via AppleScript, watch for new messages, scheduling, plugins |
| `google-auth-library` | Google Cloud auth tokens (for Vertex AI / Claude on GCP) |
| `typescript` | Type safety (peer dependency) |
| `@types/bun` | Type definitions for Bun runtime APIs |

### Environment Variables

| Variable | Required | What it does |
|---|---|---|
| `OPENROUTER_API_KEY` | Yes | API key for Claude via OpenRouter |
| `MY_PHONE_NUMBER` | Yes | Your phone number — only process messages from this number |
| `GOOGLE_APPLICATION_CREDENTIALS` | No | Path to GCP service account JSON (for Vertex AI) |
| `GCP_PROJECT_ID` | No | GCP project for Vertex AI |
| `GCP_REGION` | No | GCP region (e.g., `us-east5`) |

---

*photon-brain — built for the Photon Build Challenge.*
*Your thoughts, your memory, your phone.*
