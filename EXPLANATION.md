# @photon-ai/imessage-kit — Complete Explanation

> What this SDK is, what it provides, and exactly how each feature works internally. Written for someone starting fresh.

---

## Table of Contents

1. [What This SDK Is](#1-what-this-sdk-is)
2. [The Foundation: How iMessage Works on Mac](#2-the-foundation-how-imessage-works-on-mac)
3. [Feature 1: Sending Messages](#3-feature-1-sending-messages)
4. [Feature 2: Reading and Querying Messages](#4-feature-2-reading-and-querying-messages)
5. [Feature 3: Real-Time Watching](#5-feature-3-real-time-watching)
6. [Feature 4: The MessageChain API](#6-feature-4-the-messagechain-api)
7. [Feature 5: Listing Chats](#7-feature-5-listing-chats)
8. [Feature 6: Batch Sending](#8-feature-6-batch-sending)
9. [Feature 7: MessageScheduler](#9-feature-7-messagescheduler)
10. [Feature 8: Smart Reminders](#10-feature-8-smart-reminders)
11. [Feature 9: Attachments](#11-feature-9-attachments)
12. [Feature 10: Plugin System](#12-feature-10-plugin-system)
13. [Feature 11: Webhook Support](#13-feature-11-webhook-support)
14. [Feature 12: Error Handling](#14-feature-12-error-handling)
15. [Configuration Reference](#15-configuration-reference)
16. [The Message Object: Every Field Explained](#16-the-message-object-every-field-explained)
17. [Full Working Examples](#17-full-working-examples)

---

## 1. What This SDK Is

`@photon-ai/imessage-kit` is a TypeScript library that lets you read, send, and automate iMessage on a Mac using code. You can use it to:

- Build a bot that automatically replies to messages
- Send scheduled or recurring messages
- Read your message history and search it
- Watch for new messages in real-time and react to them
- Work with attachments (photos, files, voice memos)

It works on **macOS only** — because iMessage is an Apple product that only runs on Mac. It requires **Bun or Node.js** as your runtime.

---

## 2. The Foundation: How iMessage Works on Mac

Before understanding any feature, you need to understand two things: how messages are stored, and how messages are sent. The SDK is built entirely on these two mechanisms.

### How Messages Are Stored: chat.db

When you receive or send a message on a Mac, Apple's Messages app writes everything to a SQLite database file at:

```
~/Library/Messages/chat.db
```

This is a regular database file sitting on your hard drive. It contains tables for messages, handles (senders), chats, and attachments. Apple doesn't provide a developer API to read this — the SDK reads it directly.

The key tables inside `chat.db`:

| Table | What it stores |
|---|---|
| `message` | Every individual message — text, timestamps, read status, reaction info |
| `handle` | Every contact/phone number/email that has ever messaged you |
| `chat` | Every conversation (DM or group) |
| `chat_message_join` | Links messages to conversations |
| `chat_handle_join` | Links contacts to conversations (>1 contact = group chat) |
| `attachment` | Files, images, voice memos attached to messages |
| `message_attachment_join` | Links attachments to messages |

**Timestamps are tricky:** Apple uses its own epoch — timestamps in `chat.db` are nanoseconds since January 1, 2001, not the standard Unix epoch (January 1, 1970). The SDK converts these automatically.

**Text extraction is also tricky:** Some messages in newer macOS versions store text in a binary format called `attributedBody` (NSKeyedArchiver / NSAttributedString). The SDK uses `@parseaple/typedstream` to decode this binary format and extract the actual text. If that fails, it falls back to the plain `text` field.

**Full Disk Access is required:** macOS sandboxes access to `~/Library/Messages/chat.db`. Your terminal or IDE must have Full Disk Access granted in System Settings → Privacy & Security → Full Disk Access. Without this, every read attempt throws an authorization error.

### How Messages Are Sent: AppleScript

Apple does not provide any API for sending iMessages programmatically. The SDK sends messages by automating the Messages.app using **AppleScript** — a macOS scripting language that can control other apps.

When you call `sdk.send('+1234567890', 'Hello')`, the SDK generates and runs an AppleScript like:

```applescript
tell application "Messages"
    set targetBuddy to buddy "+1234567890" of service "iMessage"
    send "Hello" to targetBuddy
end tell
```

For group chats, instead of targeting a "buddy" (individual), it targets a "chat id":

```applescript
tell application "Messages"
    set targetChat to chat id "iMessage;+;chat613abc..."
    send "Hello group!" to targetChat
end tell
```

This means:
1. The Messages app must be running on your Mac
2. You must be signed into iMessage on that Mac
3. AppleScript automation requires permission (macOS will ask the first time)

The SDK verifies the Messages app is running before every send. In debug mode, it also checks if your iMessage account is active and warns you if something looks wrong.

---

## 3. Feature 1: Sending Messages

### What it does

Sends text, images, and/or files to any phone number, email address, or group chat.

### How it works internally

```
sdk.send(to, content)
        │
        ▼
1. Is "to" a group chatId or a recipient (phone/email)?
   — Group chatId: starts with "chat" or "iMessage;+;chat..."
   — Recipient: phone number like "+1234567890" or email like "user@example.com"
        │
        ▼
2. Validate the content (can't send empty message)
        │
        ▼
3. Prepare attachments:
   — If URL → download to ~/Pictures/imsg_temp_* (auto-converts AVIF/WebP → JPEG)
   — If local file → resolve full path, auto-convert incompatible formats
        │
        ▼
4. Check Messages.app is running
        │
        ▼
5. Generate the right AppleScript:
   — Text only      → generateSendTextScript() / generateSendTextToChat()
   — Attachments    → generateSendAttachmentScript() / generateSendAttachmentToChat()
   — Text + files   → generateSendWithAttachmentScript() (first attachment)
                      then loop remaining attachments with 500ms delay between each
        │
        ▼
6. Execute AppleScript via child_process (osascript)
   — Up to 2 retries on failure with 1500ms delay between attempts
   — 30 second timeout per attempt
        │
        ▼
7. Returns { sentAt: Date, message?: Message }
   — message is only populated if the watcher is running
     (it confirms delivery by watching the DB for the sent message appearing)
```

### Concurrency control

Multiple sends at the same time would overwhelm AppleScript. The SDK uses a **Semaphore** to limit how many sends run concurrently (default: 5 at a time). If you try to send 20 messages at once, 5 run immediately and the rest queue up.

### URL image downloads

If you pass a URL instead of a file path, the SDK downloads the image to a temp file in `~/Pictures/` (named `imsg_temp_*`). A background **TempFileManager** periodically cleans up these temp files (default: files older than 10 minutes, checked every 5 minutes).

### Format conversion

If you try to send an AVIF or WebP image, AppleScript can't handle those formats. The SDK automatically converts them to JPEG before sending. This happens transparently.

### Supported file types

Documents: PDF, DOC, DOCX, XLS, XLSX, PPT, PPTX, TXT, RTF
Images: JPG, PNG, GIF, HEIC, WEBP, AVIF (auto-converted)
Data: CSV, JSON, XML
Archives: ZIP, RAR, 7Z
Media: MP4, MOV, MP3, M4A
Contacts: VCF (vCard)

---

## 4. Feature 2: Reading and Querying Messages

### What it does

Queries your iMessage history from `chat.db` with filtering options.

### How it works internally

The SDK runs a SQL query against `chat.db` (read-only). It joins the `message`, `handle`, `chat`, `chat_message_join`, and `chat_handle_join` tables to get a complete picture of each message.

The query is built dynamically based on which filters you pass:

```
getMessages(filter)
        │
        ▼
Build SQL query starting from:
  SELECT message.*, handle.id as sender, chat.*
  FROM message
  LEFT JOIN handle ON message.handle_id = handle.ROWID
  LEFT JOIN chat_message_join ON ...
  LEFT JOIN chat ON ...
  WHERE 1=1
        │
        ▼
Add conditions based on filter:
  unreadOnly      → AND message.is_read = 0
  sender          → AND handle.id = ?
  chatId          → AND (chat.chat_identifier = ? OR chat.guid = ?)
  service         → AND message.service = ?
  hasAttachments  → AND EXISTS (SELECT 1 FROM message_attachment_join WHERE ...)
  excludeReactions→ AND (message.associated_message_type IS NULL OR = 0)
  since           → AND message.date >= ? (converted to nanoseconds since 2001-01-01)
  search          → AND (message.text LIKE '%...%' OR message.attributedBody LIKE '%...%')
        │
        ▼
ORDER BY message.date DESC
LIMIT ?  (if limit provided)
        │
        ▼
For each row: extract text (attributedBody first, fallback to text field)
             detect reactions (associated_message_type 2000-2005 = add, 3000-3005 = remove)
             load attachments (separate query per message)
             convert Mac timestamp → JS Date
        │
        ▼
Returns { messages: Message[], total: number, unreadCount: number }
```

### Getting unread messages grouped by sender

`getUnreadMessages()` calls `getMessages({ unreadOnly: true })` and groups the results into a Map by sender phone number/email.

---

## 5. Feature 3: Real-Time Watching

### What it does

Monitors `chat.db` for new messages and fires callbacks when they arrive. This is how you build a bot — it sits running, and every time a new message comes in, your code runs.

### How it works internally

There is no push notification from Apple. The SDK **polls** — it repeatedly queries `chat.db` every N milliseconds and checks if any new messages appeared since the last check.

```
startWatching()
        │
        ▼
Create MessageWatcher with pollInterval, unreadOnly, excludeOwnMessages flags
        │
        ▼
Run initial check immediately (catches messages from last 10 seconds)
        │
        ▼
Start setInterval() — every pollInterval ms:
  check() runs:
    1. Query messages since (lastCheckTime - 1 second overlap)
    2. Filter out already-seen message IDs (seenMessageIds Map)
    3. Try to resolve any outgoing messages (confirm sent msgs appear in DB)
    4. Apply unreadOnly and excludeOwnMessages filters
    5. Mark all new messages as seen
    6. For each new message → handleNewMessage() concurrently
        │
  handleNewMessage():
    1. Call plugin onNewMessage hooks
    2. Fire onMessage callback (every message)
    3. Fire onDirectMessage OR onGroupMessage based on chat type
    4. POST to webhook if configured
```

The `seenMessageIds` Map ensures the same message is never processed twice even across overlapping polls. It auto-cleans entries older than 1 hour once the map exceeds 10,000 entries.

**excludeOwnMessages (default: true):** Messages you send are invisible to the watcher. This prevents bots from reacting to their own replies and looping forever.

---

## 6. Feature 4: The MessageChain API

### What it does

A fluent (chainable) way to filter an incoming message and take action — instead of nested if-statements.

### How it works internally

`sdk.message(msg)` creates a `MessageChain` object with:
- `shouldExecute: boolean` — starts `true`, flips to `false` if any condition fails
- `actions: Array<() => Promise<void>>` — things to do if all conditions pass

Every filter method checks the current predicate. If it fails, `shouldExecute` goes `false` and all remaining filters and actions are skipped. **Nothing runs until `.execute()` is called.** In dev mode, a `setTimeout` warns you 1 second later if you forgot to call it.

### Available filters

| Method | What it checks |
|---|---|
| `.ifFromOthers()` | Message is from someone else (`!isFromMe`) |
| `.ifFromMe()` | Message is from yourself (`isFromMe`) |
| `.ifUnread()` | Message hasn't been read |
| `.ifGroupChat()` | Message is in a group conversation |
| `.ifReaction()` | Message is a tapback (❤️ 👍 etc.) |
| `.ifNotReaction()` | Message is NOT a tapback |
| `.matchText(pattern)` | Text contains string or matches regex |
| `.when(fn)` | Any custom function returning boolean |

### Available actions

| Method | What it does |
|---|---|
| `.replyText(text)` | Send text reply — auto-routes to group or DM |
| `.replyImage(paths)` | Send image reply |
| `.do(handler)` | Run any async function |

---

## 7. Feature 5: Listing Chats

### What it does

Returns all your conversations with metadata: group vs DM, unread count, last activity time.

### How it works internally

Queries the `chat` table joined with `chat_message_join` and `message` to compute unread counts and last message timestamps. A chat is a group when `chat_handle_join` has more than one contact in it.

Filter options: `type` ('dm' | 'group' | 'all'), `hasUnread`, `sortBy` ('recent' | 'name'), `search` (display name), `limit`.

---

## 8. Feature 6: Batch Sending

### What it does

Sends multiple messages concurrently. Up to `maxConcurrent` (default 5) run at the same time — the rest queue up behind the Semaphore.

Uses `Promise.allSettled()` so partial failures don't throw — you get success/error per message.

---

## 9. Feature 7: MessageScheduler

### What it does

Schedules one-time or recurring messages. Runs a `setInterval` every second that checks which messages are due.

### How it works internally

Two internal Maps: `scheduled` (one-time) and `recurring`. Every tick:
- One-time messages whose `sendAt` has passed → send, mark `sent`, remove.
- Recurring messages whose `nextSendAt` has passed → compute next time **before** sending (prevents race condition), send, check if `endAt` exceeded.

**Recurring messages that fail still continue** — the next occurrence fires regardless.

**Persistence:** `export()` returns the raw Map data as JSON. `import()` restores it — automatically skipping any messages whose time already passed.

Intervals: `'hourly'`, `'daily'`, `'weekly'`, `'monthly'`, or any number of milliseconds.

---

## 10. Feature 8: Smart Reminders

### What it does

Natural language wrapper over `MessageScheduler`. Parses human-readable time expressions so you don't have to build `Date` objects yourself.

### How it works internally

Three parsers:
- **`parseDuration()`** — regex `/^(\d+)\s*(second|minute|hour|day|week)s?$/` → milliseconds
- **`parseTime()`** — handles `"5pm"`, `"5:30pm"`, `"17:30"` → `{hours, minutes}`
- **`parseAtExpression()`** — combines day + time: `"tomorrow 9am"`, `"friday 2pm"`, or just `"5pm"` (moves to tomorrow if already past today)

Auto-prefixes each message with `⏰ Reminder:` (customizable per-call with `options.emoji`).

---

## 11. Feature 9: Attachments

### What it does

Helper functions for inspecting and reading files attached to received messages. Attachments are stored at `~/Library/Messages/Attachments/` — the helpers just work with those local files.

Functions: `attachmentExists`, `downloadAttachment` (copy to another path), `readAttachment` (read as Buffer), `getAttachmentSize`, `getAttachmentMetadata`, `getAttachmentExtension`, `isImageAttachment`, `isVideoAttachment`, `isAudioAttachment`.

---

## 12. Feature 10: Plugin System

### What it does

Middleware hooks that fire around SDK operations. Register a plugin with `sdk.use()` and implement only the hooks you need.

Available hooks: `onInit`, `onBeforeSend`, `onAfterSend`, `onBeforeQuery`, `onAfterQuery`, `onNewMessage`, `onDestroy`.

Built-in: `loggerPlugin({ level, logNewMessage, colored })`.

---

## 13. Feature 11: Webhook Support

### What it does

POSTs every new incoming message to an HTTP endpoint as JSON. Configure once in the SDK constructor — every message fires a request automatically.

Payload includes: `event`, `message.id/text/sender/date/attachments`, `timestamp`. Supports `timeout`, `retries`, `backoffMs`, and custom `headers`.

---

## 14. Feature 12: Error Handling

Three error types:
- **`SendError`** — AppleScript failed, file not found, Messages.app not running
- **`DatabaseError`** — chat.db unreadable, Full Disk Access not granted
- **`PlatformError`** — not on macOS

All extend `IMessageError` which has `.is('SEND' | 'DATABASE' | 'PLATFORM')` helper.

---

## 15. Configuration Reference

```typescript
new IMessageSDK({
  debug: false,
  maxConcurrent: 5,          // max simultaneous sends (range: 0-50)
  scriptTimeout: 30000,      // AppleScript timeout ms (range: 5s-2min)
  retry: { max: 2, delay: 1500 },
  databasePath: '~/Library/Messages/chat.db',
  watcher: {
    pollInterval: 2000,      // range: 100-60000 ms
    unreadOnly: false,
    excludeOwnMessages: true,
  },
  tempFile: {
    maxAge: 600000,          // 10 min default
    cleanupInterval: 300000, // 5 min default
  },
  plugins: [],
  webhook: {
    url: 'https://...',
    headers: {},
    timeout: 5000,
    retries: 0,
    backoffMs: 0,
  },
})
```

---

## 16. The Message Object: Every Field Explained

```typescript
interface Message {
  id: string                 // database row ID — use for deduplication
  guid: string               // Apple's GUID (used internally for AppleScript routing)
  text: string | null        // message text; null for image/file-only messages
  sender: string             // "+1234567890" or "user@example.com"
  senderName: string | null  // display name (currently always null, reserved)
  chatId: string             // "iMessage;-;+1234567890" (DM) or "iMessage;+;chat..." (group)
  isGroupChat: boolean       // true if this came from a group chat
  isFromMe: boolean          // true if you sent this
  isRead: boolean            // true if marked read in Messages.app
  service: 'iMessage' | 'SMS' | 'RCS'
  attachments: Attachment[]  // files/images attached; empty array if none
  date: Date                 // when the message was sent

  // Reaction (tapback) fields
  isReaction: boolean        // true if this is a tapback, not a real message
  reactionType: 'love' | 'like' | 'dislike' | 'laugh' | 'emphasize' | 'question' | null
  isReactionRemoval: boolean // true if someone un-did a tapback
  associatedMessageGuid: string | null  // GUID of the message that was reacted to
}

interface Attachment {
  id: string         // DB row ID
  filename: string   // e.g., "photo.heic"
  mimeType: string   // e.g., "image/heic", "application/pdf"
  path: string       // full path on disk in ~/Library/Messages/Attachments/
  size: number       // bytes
  isImage: boolean   // mimeType starts with "image/"
  createdAt: Date
}
```

---

## 17. Full Working Examples

Each example below is a complete, runnable file. Run any of them with `bun run filename.ts`.

---

### Example 1: Send a Text Message

The simplest possible usage. Send a message and close.

```typescript
// example-01-send-text.ts
import { IMessageSDK } from '@photon-ai/imessage-kit'

const sdk = new IMessageSDK()

// Send plain text to a phone number
await sdk.send('+1234567890', 'Hello from imessage-kit!')

// Send to an email address
await sdk.send('friend@example.com', 'Also works with email!')

// Send and see when it was sent
const result = await sdk.send('+1234567890', 'With result')
console.log('Sent at:', result.sentAt)

await sdk.close()
```

---

### Example 2: Send Images and Files

```typescript
// example-02-send-attachments.ts
import { IMessageSDK } from '@photon-ai/imessage-kit'

const sdk = new IMessageSDK()

// Send a local image
await sdk.send('+1234567890', { images: ['/Users/you/Desktop/photo.jpg'] })

// Send an image from a URL — SDK auto-downloads it
await sdk.send('+1234567890', {
  images: ['https://upload.wikimedia.org/wikipedia/commons/thumb/1/1e/Stonehenge.jpg/800px-Stonehenge.jpg']
})

// Text + image together
await sdk.send('+1234567890', {
  text: 'Check out this photo!',
  images: ['/Users/you/Desktop/photo.jpg'],
})

// Send a PDF document
await sdk.sendFile('+1234567890', '/Users/you/Desktop/report.pdf', 'Here is the report')

// Send multiple files at once
await sdk.sendFiles('+1234567890', [
  '/Users/you/Desktop/data.csv',
  '/Users/you/Desktop/notes.txt',
], 'Two files attached')

await sdk.close()
```

---

### Example 3: Read and Query Your Message History

```typescript
// example-03-query-messages.ts
import { IMessageSDK } from '@photon-ai/imessage-kit'

const sdk = new IMessageSDK()

// Get recent messages (no filter = all messages, newest first)
const { messages, total } = await sdk.getMessages({ limit: 10 })
console.log(`Got ${total} messages`)
for (const msg of messages) {
  console.log(`[${msg.date.toLocaleString()}] ${msg.sender}: ${msg.text}`)
}

// Get only unread messages
const unread = await sdk.getMessages({ unreadOnly: true })
console.log(`You have ${unread.total} unread messages`)

// Get messages from a specific contact
const fromFriend = await sdk.getMessages({
  sender: '+1234567890',
  limit: 20,
})

// Search messages by keyword
const searched = await sdk.getMessages({ search: 'meeting' })
console.log(`Found ${searched.total} messages mentioning "meeting"`)

// Get messages since a date
const recent = await sdk.getMessages({
  since: new Date('2026-01-01'),
  limit: 50,
})

// Get messages that have attachments
const withFiles = await sdk.getMessages({ hasAttachments: true, limit: 5 })
for (const msg of withFiles.messages) {
  console.log(`Message has ${msg.attachments.length} attachment(s)`)
}

// Get unread messages grouped by sender
const grouped = await sdk.getUnreadMessages()
console.log(`${grouped.total} unread from ${grouped.senderCount} people`)
for (const { sender, messages } of grouped.groups) {
  console.log(`  ${sender}: ${messages.length} unread`)
}

await sdk.close()
```

---

### Example 4: Real-Time Watching — Simple Bot

```typescript
// example-04-watch-messages.ts
import { IMessageSDK } from '@photon-ai/imessage-kit'

const sdk = new IMessageSDK({
  watcher: {
    pollInterval: 2000,         // check every 2 seconds
    excludeOwnMessages: true,   // ignore what I send (prevents loops)
  }
})

console.log('Watching for messages... Press Ctrl+C to stop.')

await sdk.startWatching({
  // Fires for every new message (DM or group)
  onMessage: (msg) => {
    console.log(`New message from ${msg.sender}: "${msg.text}"`)
  },

  // Fires only for direct messages
  onDirectMessage: async (msg) => {
    console.log(`DM from ${msg.sender}`)

    // Auto-reply to DMs
    if (msg.text?.toLowerCase().includes('hello')) {
      await sdk.send(msg.sender, 'Hey! Bot here. I got your message.')
    }
  },

  // Fires only for group messages
  onGroupMessage: (msg) => {
    console.log(`Group message in ${msg.chatId} from ${msg.sender}`)
  },

  onError: (err) => {
    console.error('Watcher error:', err.message)
  },
})

// Keep running — Ctrl+C to exit
process.on('SIGINT', async () => {
  sdk.stopWatching()
  await sdk.close()
  process.exit(0)
})
```

---

### Example 5: MessageChain — Filtering and Auto-Reply

```typescript
// example-05-message-chain.ts
import { IMessageSDK } from '@photon-ai/imessage-kit'

const sdk = new IMessageSDK()

await sdk.startWatching({
  onDirectMessage: async (msg) => {

    // Example 1: Reply to "hello" from anyone
    await sdk.message(msg)
      .ifFromOthers()        // not from myself
      .ifNotReaction()       // not a tapback
      .matchText(/hello/i)   // message contains "hello"
      .replyText('Hi there! 👋')
      .execute()

    // Example 2: Only react to messages from a specific person
    await sdk.message(msg)
      .ifFromOthers()
      .when(m => m.sender === '+1234567890')
      .replyText('Hey, special person!')
      .execute()

    // Example 3: Reply with dynamic content based on the message
    await sdk.message(msg)
      .ifFromOthers()
      .ifNotReaction()
      .matchText(/what time/i)
      .replyText(m => `It's currently ${new Date().toLocaleTimeString()}`)
      .execute()

    // Example 4: Custom handler with .do()
    await sdk.message(msg)
      .ifFromOthers()
      .ifNotReaction()
      .do(async (m) => {
        // Run your own logic — save to DB, call an API, anything
        console.log(`Processing: "${m.text}" from ${m.sender}`)
        await sdk.send(m.sender, `You said: "${m.text}"`)
      })
      .execute()

    // Example 5: Multiple conditions all must pass
    await sdk.message(msg)
      .ifFromOthers()
      .ifNotReaction()
      .ifGroupChat()                           // only in group chats
      .matchText(/urgent/i)                    // only if they said "urgent"
      .when(m => m.sender === '+1234567890')   // only from this person
      .replyText('Got your urgent message!')
      .execute()
  },

  onGroupMessage: async (msg) => {
    // Reply in group chats — reply goes back to the group automatically
    await sdk.message(msg)
      .ifFromOthers()
      .matchText(/bot/i)
      .replyText('Bot is here! 🤖')
      .execute()
  },
})

process.on('SIGINT', async () => {
  sdk.stopWatching()
  await sdk.close()
  process.exit(0)
})
```

---

### Example 6: List All Chats

```typescript
// example-06-list-chats.ts
import { IMessageSDK } from '@photon-ai/imessage-kit'

const sdk = new IMessageSDK()

// List all chats (most recent first)
const allChats = await sdk.listChats({ sortBy: 'recent', limit: 20 })
console.log(`\nAll recent chats (${allChats.length}):`)
for (const chat of allChats) {
  const type    = chat.isGroup ? 'GROUP' : 'DM   '
  const unread  = chat.unreadCount > 0 ? ` [${chat.unreadCount} unread]` : ''
  const name    = chat.displayName ?? chat.chatId
  console.log(`  [${type}] ${name}${unread}`)
}

// List only group chats with unread messages
const unreadGroups = await sdk.listChats({
  type: 'group',
  hasUnread: true,
  sortBy: 'recent',
})
console.log(`\nGroup chats with unread: ${unreadGroups.length}`)

// Search chats by name
const workChats = await sdk.listChats({ search: 'Work' })
console.log(`\nChats matching "Work": ${workChats.length}`)

// Send to a group chat
if (allChats.length > 0) {
  const firstGroup = allChats.find(c => c.isGroup)
  if (firstGroup) {
    await sdk.send(firstGroup.chatId, 'Hello from the SDK!')
  }
}

await sdk.close()
```

---

### Example 7: Batch Sending

```typescript
// example-07-batch-send.ts
import { IMessageSDK } from '@photon-ai/imessage-kit'

const sdk = new IMessageSDK({ maxConcurrent: 5 })

// Send to multiple people at once
const recipients = [
  { to: '+1111111111', content: 'Hi Alice! Team lunch at noon.' },
  { to: '+2222222222', content: 'Hi Bob! Team lunch at noon.'   },
  { to: '+3333333333', content: 'Hi Carol! Team lunch at noon.' },
  { to: '+4444444444', content: 'Hi Dave! Team lunch at noon.'  },
]

const results = await sdk.sendBatch(recipients)

for (const result of results) {
  if (result.success) {
    console.log(`✅ Sent to ${result.to}`)
  } else {
    console.error(`❌ Failed to send to ${result.to}: ${result.error?.message}`)
  }
}

const succeeded = results.filter(r => r.success).length
const failed    = results.filter(r => !r.success).length
console.log(`\nDone: ${succeeded} sent, ${failed} failed`)

await sdk.close()
```

---

### Example 8: MessageScheduler — One-Time and Recurring

```typescript
// example-08-scheduler.ts
import { IMessageSDK, MessageScheduler } from '@photon-ai/imessage-kit'
import { writeFileSync, readFileSync, existsSync } from 'node:fs'

const sdk = new IMessageSDK()

const scheduler = new MessageScheduler(
  sdk,
  { checkInterval: 1000, debug: true },
  {
    onSent: (msg, result) => {
      console.log(`✅ Sent scheduled message "${msg.id}" at ${result.sentAt.toLocaleTimeString()}`)
    },
    onError: (msg, err) => {
      console.error(`❌ Failed to send "${msg.id}": ${err.message}`)
    },
    onComplete: (msg) => {
      console.log(`🏁 Recurring message "${msg.id}" completed (reached end date)`)
    },
  }
)

// Restore state from previous run (if file exists)
const STATE_FILE = './scheduler-state.json'
if (existsSync(STATE_FILE)) {
  const state = JSON.parse(readFileSync(STATE_FILE, 'utf-8'))
  const { imported, skipped } = scheduler.import(state)
  console.log(`Restored: ${imported} imported, ${skipped} skipped (past due)`)
}

// Schedule a one-time message 30 seconds from now
const oneTimeId = scheduler.schedule({
  to: '+1234567890',
  content: 'This is a scheduled one-time message!',
  sendAt: new Date(Date.now() + 30_000),
})
console.log(`One-time message scheduled: ${oneTimeId}`)

// Schedule a daily good morning message for the next 7 days
const tomorrow8am = new Date()
tomorrow8am.setDate(tomorrow8am.getDate() + 1)
tomorrow8am.setHours(8, 0, 0, 0)

const dailyId = scheduler.scheduleRecurring({
  to: '+1234567890',
  content: 'Good morning! ☀️ Have a great day.',
  startAt: tomorrow8am,
  interval: 'daily',
  endAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days from now
})
console.log(`Daily message scheduled: ${dailyId}`)

// Reschedule the one-time message
scheduler.reschedule(oneTimeId, new Date(Date.now() + 60_000)) // now in 60 seconds

// See all pending
const pending = scheduler.getPending()
console.log(`\nPending messages: ${pending.length}`)
for (const msg of pending) {
  const when = msg.type === 'recurring' ? msg.nextSendAt : msg.sendAt
  console.log(`  ${msg.id} — sends at ${when.toLocaleTimeString()}`)
}

// Save state on exit
process.on('SIGINT', () => {
  const state = scheduler.export()
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))
  console.log('State saved.')
  scheduler.destroy()
  sdk.close().then(() => process.exit(0))
})

console.log('\nScheduler running. Press Ctrl+C to stop and save state.')
```

---

### Example 9: Smart Reminders — Natural Language

```typescript
// example-09-reminders.ts
import { IMessageSDK, Reminders } from '@photon-ai/imessage-kit'

const sdk = new IMessageSDK()
const reminders = new Reminders(sdk, {
  onSent:  (msg) => console.log(`✅ Reminder sent: ${msg.id}`),
  onError: (msg, err) => console.error(`❌ Reminder failed: ${err.message}`),
})

const MY_NUMBER = '+1234567890'

// Relative time reminders
reminders.in('30 seconds', MY_NUMBER, 'This fires in 30 seconds — test reminder')
reminders.in('5 minutes',  MY_NUMBER, 'Take a break and stretch')
reminders.in('2 hours',    MY_NUMBER, 'Follow up on that email')
reminders.in('1 day',      MY_NUMBER, 'Check on the project status')
reminders.in('1 week',     MY_NUMBER, 'Weekly review time')

// Time of day (moves to tomorrow if time already passed today)
reminders.at('9am',        MY_NUMBER, 'Morning standup in 15 minutes')
reminders.at('5:30pm',     MY_NUMBER, 'Time to wrap up for the day')
reminders.at('17:30',      MY_NUMBER, '24-hour format also works')

// Named day (always schedules the NEXT occurrence of that day)
reminders.at('tomorrow 9am',   MY_NUMBER, 'Morning standup')
reminders.at('friday 2pm',     MY_NUMBER, 'Weekly team sync')
reminders.at('monday 10am',    MY_NUMBER, 'Start of week planning')

// Custom emoji prefix
reminders.in('1 hour', MY_NUMBER, 'Call mom', { emoji: '📞' })
reminders.in('2 hours', MY_NUMBER, 'Drink water', { emoji: '💧' })

// Exact date and time
const christmas = new Date('2026-12-25T09:00:00')
reminders.exact(christmas, MY_NUMBER, 'Merry Christmas! 🎄')

// List what's pending
const pending = reminders.list()
console.log(`\n${pending.length} reminders scheduled:`)
for (const r of pending) {
  console.log(`  [${r.scheduledFor.toLocaleString()}] ${r.message}`)
}

// Cancel one
const idToCancel = pending[0]?.id
if (idToCancel) {
  reminders.cancel(idToCancel)
  console.log(`Cancelled reminder ${idToCancel}`)
}

console.log(`Reminders still active: ${reminders.count()}`)

// Keep running so reminders can fire
console.log('\nWaiting for reminders... Ctrl+C to stop.')
process.on('SIGINT', () => {
  reminders.destroy()
  sdk.close().then(() => process.exit(0))
})
```

---

### Example 10: Working With Attachments

```typescript
// example-10-attachments.ts
import { IMessageSDK,
  attachmentExists,
  downloadAttachment,
  readAttachment,
  getAttachmentSize,
  getAttachmentExtension,
  isImageAttachment,
  isVideoAttachment,
  isAudioAttachment,
} from '@photon-ai/imessage-kit'
import { mkdirSync } from 'node:fs'

const sdk = new IMessageSDK()

// Get recent messages that have attachments
const { messages } = await sdk.getMessages({ hasAttachments: true, limit: 10 })
console.log(`Found ${messages.length} messages with attachments\n`)

for (const msg of messages) {
  if (msg.attachments.length === 0) continue

  console.log(`Message from ${msg.sender} (${msg.date.toLocaleDateString()})`)

  for (const att of msg.attachments) {
    console.log(`  File: ${att.filename}`)
    console.log(`  Type: ${att.mimeType}`)
    console.log(`  Path: ${att.path}`)

    // Check if the file is still on disk (iMessage can delete old attachments)
    const exists = await attachmentExists(att)
    if (!exists) {
      console.log('  ⚠️  File no longer on disk\n')
      continue
    }

    // Get file size
    const bytes = await getAttachmentSize(att)
    const mb = (bytes / 1024 / 1024).toFixed(2)
    console.log(`  Size: ${mb} MB`)

    // Get extension
    const ext = getAttachmentExtension(att)
    console.log(`  Extension: .${ext}`)

    // Type detection
    if (isImageAttachment(att)) {
      console.log('  Kind: IMAGE')

      // Copy image to a local folder
      mkdirSync('./downloads', { recursive: true })
      await downloadAttachment(att, `./downloads/${att.filename}`)
      console.log(`  → Copied to ./downloads/${att.filename}`)

      // Or read as Buffer for processing (e.g., run OCR on it)
      const buffer = await readAttachment(att)
      console.log(`  → Read ${buffer.length} bytes into memory`)

    } else if (isVideoAttachment(att)) {
      console.log('  Kind: VIDEO')

    } else if (isAudioAttachment(att)) {
      console.log('  Kind: AUDIO (voice memo or music)')

    } else {
      console.log('  Kind: DOCUMENT / OTHER')
    }

    console.log()
  }
}

await sdk.close()
```

---

### Example 11: Plugin System

```typescript
// example-11-plugins.ts
import { IMessageSDK, loggerPlugin } from '@photon-ai/imessage-kit'

// ── Custom analytics plugin ───────────────────────────────────────────────────

const analyticsPlugin = {
  name: 'analytics',

  onInit: async () => {
    console.log('[Analytics] Plugin initialized')
  },

  onNewMessage: async (msg: any) => {
    // Called for every incoming message the watcher detects
    const type = msg.isGroupChat ? 'group' : 'DM'
    console.log(`[Analytics] New ${type} from ${msg.sender}: "${msg.text?.slice(0, 40)}"`)
  },

  onBeforeSend: async (to: string, content: any) => {
    // Called before every outgoing message
    // Must return { to, content } — you can modify them here
    console.log(`[Analytics] About to send to ${to}`)
    return { to, content }
  },

  onAfterSend: async (result: any) => {
    // Called after every successful send
    console.log(`[Analytics] Message sent at ${result.sentAt.toISOString()}`)
  },

  onBeforeQuery: async (filter: any) => {
    console.log('[Analytics] Querying messages with filter:', filter)
  },

  onAfterQuery: async (messages: any[]) => {
    console.log(`[Analytics] Query returned ${messages.length} messages`)
  },

  onDestroy: async () => {
    console.log('[Analytics] Plugin shutting down — flushing data...')
    // In a real plugin: flush to database, close network connections, etc.
  },
}

// ── Rate-limiting plugin (example of content modification) ────────────────────

const rateLimitPlugin = {
  name: 'rate-limiter',
  private: { lastSentAt: 0 } as any,

  onBeforeSend: async function(to: string, content: any) {
    const now = Date.now()
    const gap = now - this.private.lastSentAt
    if (gap < 1000) {
      console.warn(`[RateLimit] Sending too fast — wait ${1000 - gap}ms`)
      await new Promise(r => setTimeout(r, 1000 - gap))
    }
    this.private.lastSentAt = Date.now()
    return { to, content }
  },
}

// ── Set up SDK with both built-in and custom plugins ──────────────────────────

const sdk = new IMessageSDK({
  debug: false,
  plugins: [
    // Built-in logger plugin
    loggerPlugin({ level: 'info', logNewMessage: true, colored: true }),
    // Custom plugins
    analyticsPlugin,
  ],
})

// Or register plugins after construction
sdk.use(rateLimitPlugin)

// Now everything runs through the plugins automatically
await sdk.send('+1234567890', 'This send goes through all plugin hooks')

const { messages } = await sdk.getMessages({ limit: 3 })
console.log(`Got ${messages.length} messages`)

await sdk.startWatching({
  onDirectMessage: async (msg) => {
    await sdk.send(msg.sender, 'Got your message!')
  },
})

// Cleanup (fires onDestroy for all plugins)
process.on('SIGINT', async () => {
  sdk.stopWatching()
  await sdk.close()
  process.exit(0)
})
```

---

### Example 12: Webhook — Forward Messages to a Server

```typescript
// example-12-webhook.ts
import { IMessageSDK } from '@photon-ai/imessage-kit'

// Every incoming message is POSTed to your server
const sdk = new IMessageSDK({
  webhook: {
    url: 'https://your-server.com/api/imessage-events',
    headers: {
      'Authorization': 'Bearer your-secret-token',
      'X-Source': 'imessage-kit',
    },
    timeout: 5000,    // 5 second timeout per request
    retries: 2,       // retry twice if the server is temporarily down
    backoffMs: 1000,  // wait 1 second between retries
  },
  watcher: {
    pollInterval: 2000,
  },
})

// The SDK POSTs this JSON shape to your URL for every new message:
// {
//   "event": "new_message",
//   "message": {
//     "id": "12345",
//     "text": "Hello!",
//     "sender": "+1234567890",
//     "senderName": null,
//     "isRead": false,
//     "service": "iMessage",
//     "hasAttachments": false,
//     "attachments": [],
//     "date": "2026-03-21T10:00:00.000Z"
//   },
//   "timestamp": "2026-03-21T10:00:00.123Z"
// }

await sdk.startWatching({
  onError: (err) => console.error('Error:', err.message),
})

console.log('Forwarding all messages to webhook. Ctrl+C to stop.')

process.on('SIGINT', async () => {
  sdk.stopWatching()
  await sdk.close()
  process.exit(0)
})
```

---

### Example 13: Error Handling

```typescript
// example-13-error-handling.ts
import { IMessageSDK, SendError, DatabaseError, PlatformError, IMessageError } from '@photon-ai/imessage-kit'

const sdk = new IMessageSDK()

// ── Handle send errors ────────────────────────────────────────────────────────

try {
  await sdk.send('+1234567890', 'Hello!')
  console.log('Sent successfully!')
} catch (error) {
  if (error instanceof SendError) {
    // AppleScript failed, Messages.app not running, file not found, etc.
    console.error('Send failed:', error.message)

  } else if (error instanceof DatabaseError) {
    // chat.db unreadable — usually means Full Disk Access not granted
    console.error('Database error:', error.message)
    console.error('Fix: System Settings → Privacy & Security → Full Disk Access → add your terminal')

  } else if (error instanceof PlatformError) {
    // Running on Windows or Linux — SDK only works on macOS
    console.error('Platform error:', error.message)

  } else {
    // Unexpected error
    console.error('Unknown error:', error)
  }
}

// ── Using the .is() helper on IMessageError ───────────────────────────────────

try {
  await sdk.send('+1234567890', 'Hello!')
} catch (error) {
  if (error instanceof IMessageError) {
    if (error.is('SEND'))     console.error('Send failed:', error.message)
    if (error.is('DATABASE')) console.error('DB failed:', error.message)
    if (error.is('PLATFORM')) console.error('Platform issue:', error.message)
  }
}

// ── Handle query errors ───────────────────────────────────────────────────────

try {
  const { messages } = await sdk.getMessages({ limit: 10 })
  console.log(`Read ${messages.length} messages`)
} catch (error) {
  if (error instanceof DatabaseError) {
    console.error('Could not read messages. Do you have Full Disk Access?')
  }
}

// ── Batch sending with per-item error handling ────────────────────────────────

const results = await sdk.sendBatch([
  { to: '+1111111111', content: 'Hi Alice' },
  { to: 'not-a-valid-number', content: 'This will fail' },
  { to: '+3333333333', content: 'Hi Carol' },
])

for (const result of results) {
  if (result.success) {
    console.log(`✅ Sent to ${result.to}`)
  } else {
    console.error(`❌ Failed to send to ${result.to}: ${result.error?.message}`)
    // result.error is always an Error object — never throws, always returns
  }
}

await sdk.close()
```

---

### Example 14: Complete Bot — All Features Together

```typescript
// example-14-complete-bot.ts
// A bot that uses watching, MessageChain, scheduling, and error handling together.

import { IMessageSDK, MessageScheduler, loggerPlugin } from '@photon-ai/imessage-kit'

const sdk = new IMessageSDK({
  debug: false,
  plugins: [loggerPlugin({ level: 'info', logNewMessage: true })],
  watcher: { pollInterval: 2000, excludeOwnMessages: true },
})

// Set up scheduler for a daily 9am message
const scheduler = new MessageScheduler(sdk, { checkInterval: 1000 }, {
  onSent: (msg) => console.log(`Scheduled message sent: ${msg.id}`),
  onError: (msg, err) => console.error(`Scheduled message failed: ${err.message}`),
})

const tomorrow9am = new Date()
tomorrow9am.setDate(tomorrow9am.getDate() + 1)
tomorrow9am.setHours(9, 0, 0, 0)

scheduler.scheduleRecurring({
  to: '+1234567890',
  content: 'Good morning! Here is your daily check-in from the bot. ☀️',
  startAt: tomorrow9am,
  interval: 'daily',
})

// Start watching and handle messages with chains
await sdk.startWatching({
  onDirectMessage: async (msg) => {
    // Skip if no text
    if (!msg.text) return

    // Greetings
    await sdk.message(msg)
      .ifFromOthers()
      .ifNotReaction()
      .matchText(/^(hi|hello|hey)\b/i)
      .replyText(`Hello! I'm a bot. Text "help" to see what I can do.`)
      .execute()

    // Help menu
    await sdk.message(msg)
      .ifFromOthers()
      .ifNotReaction()
      .matchText(/^help$/i)
      .replyText([
        'Here is what I can do:',
        '• "hello" → greet you',
        '• "time" → tell you the current time',
        '• "ping" → reply with pong',
        '• "stats" → show your message count',
      ].join('\n'))
      .execute()

    // Current time
    await sdk.message(msg)
      .ifFromOthers()
      .ifNotReaction()
      .matchText(/\btime\b/i)
      .replyText(() => `Current time: ${new Date().toLocaleTimeString()}`)
      .execute()

    // Ping-pong
    await sdk.message(msg)
      .ifFromOthers()
      .ifNotReaction()
      .matchText(/^ping$/i)
      .replyText('Pong! 🏓')
      .execute()

    // Stats — uses getMessages()
    await sdk.message(msg)
      .ifFromOthers()
      .ifNotReaction()
      .matchText(/^stats$/i)
      .do(async (m) => {
        const { total } = await sdk.getMessages({ sender: m.sender })
        await sdk.send(m.sender, `You have sent me ${total} messages total.`)
      })
      .execute()
  },

  onError: (err) => console.error('Watcher error:', err.message),
})

console.log('Bot running. Text "+1234567890" to interact. Ctrl+C to stop.')

process.on('SIGINT', async () => {
  scheduler.destroy()
  sdk.stopWatching()
  await sdk.close()
  process.exit(0)
})
```

---

*@photon-ai/imessage-kit — open source iMessage SDK for macOS*
*MIT License | Works with Bun and Node.js | macOS only*

---

## 18. Feature Examples in Plain English

What each feature actually does in real life — no code, just real situations.

---

### Sending Messages

You want to text your friend Jake to say lunch is at 1pm. Instead of picking up your phone, your Mac program sends the message for you — Jake receives it on his iPhone exactly like a normal iMessage. You can also send a photo from your Desktop, or attach a PDF report. If you give it a link to an image on the internet, it downloads it first and sends it. Sending to a group chat works the same way — you just use the group's ID instead of a phone number.

Where this helps: automating notifications, sending yourself reminders, building a bot that replies to people, sending bulk announcements to a list of contacts.

---

### Reading and Querying Messages

You want to find every message Jake sent you in January that mentioned "budget." Instead of scrolling back through months of chat history, your program asks the database directly and gets back a clean list. You can filter by who sent it, when it was sent, whether it has attachments, whether it's been read, or search by keyword. You can also ask "how many unread messages do I have and from whom" — it groups them by sender so you see "+1234567890 has 3 unread" rather than one big list.

Where this helps: building search tools over your own message history, extracting data from chats, seeing who you haven't replied to.

---

### Real-Time Watching

Your program sits running in the background. The moment someone texts you, your code runs — you don't have to check manually. It's like having someone sitting at your Mac refreshing every 2 seconds and yelling "new message!" when something arrives. If it's a DM it fires one callback, if it's a group chat it fires another. Your code decides what to do — reply, save it somewhere, trigger something else.

Where this helps: building bots that respond to messages, triggering workflows when you get a specific text, logging incoming messages to a file or database.

---

### MessageChain

You get hundreds of messages a day. Not all of them should trigger your bot. The MessageChain lets you say "only do something if ALL of these things are true." For example: only reply if the message is from someone else (not myself), is not a reaction emoji, and contains the word "help." If any condition fails, nothing happens — you don't have to write a stack of if/else checks yourself. It reads left to right like a sentence: "if from others, if not a reaction, if text matches help, then reply."

Where this helps: making bots that only respond to the right messages, filtering out noise like tapbacks and your own replies, writing clean logic without deeply nested conditions.

---

### Listing Chats

You want to know which group chats have unread messages, or find a chat called "Project Alpha" without scrolling through all your conversations. The SDK reads your full conversation list and can filter it — show me only group chats, only ones with unread messages, sorted by most recent activity. Each result tells you the chat ID (needed to send to it), the display name, whether it's a group, and how many unread messages are in it.

Where this helps: discovering group chat IDs so you can send to them, building a dashboard of your active conversations, finding chats that need attention.

---

### Batch Sending

You need to send the same message (or similar messages) to 20 people. Doing them one by one would take forever and be error-prone. Batch sending fires all of them at the same time (up to 5 at a time to avoid overwhelming the system). When it's done, you get a result for each person — success or failure — so you know exactly who got the message and who didn't.

Where this helps: sending event invites to a list, notifying a team, sending personalized messages to many people at once without writing a loop that crashes halfway.

---

### MessageScheduler

It's Tuesday and you want to remind your team about the Friday meeting, but you don't want to send it now. You schedule it for Thursday at 9am — the program remembers it and sends it automatically even if you've long since closed the app (as long as the Mac is running). You can also set recurring messages: "send this every Monday morning at 8am." If the program restarts, it can restore scheduled messages from a saved file so nothing is lost.

Where this helps: morning briefings, weekly reminders, birthday messages, follow-up nudges that need to go out at a specific time without you being there.

---

### Smart Reminders

Same as the scheduler but written the way you think. Instead of calculating "Thursday at 9am is 41 hours and 23 minutes from now," you just write "thursday 9am" and it figures it out. Or "2 hours" if you want it relative to right now. Or "tomorrow 8am." Each reminder arrives as a message prefixed with a clock emoji so it's obvious it's a reminder, not a regular message.

Where this helps: setting reminders for yourself without doing date math, building a personal assistant that you can tell "remind me in 30 minutes," quick time-based alerts.

---

### Attachments

Someone texted you a photo, a voice memo, or a PDF. The SDK gives you the file path where it lives on your Mac. You can check whether it's still there (iMessage sometimes cleans up old attachments), see how big the file is, copy it to another folder, or read its contents into memory for processing. You can also detect what type it is — image, video, audio, or other — without guessing based on the filename.

Where this helps: automatically saving photos people send you, processing voice memos (transcribe them), extracting documents from chats, building an archive of everything sent to you.

---

### Plugin System

You want every message your bot sends to also be logged to a spreadsheet. Or you want to slow down sending if too many go out too fast. Instead of adding that logic everywhere in your code, you write it once as a plugin and it runs automatically around every send, every receive, every query. The built-in logger plugin does this for debug output — it prints what's happening without you adding print statements everywhere.

Where this helps: logging everything centrally, adding analytics, enforcing rate limits, transforming messages before they're sent (e.g., always add a signature), running side effects without cluttering your main logic.

---

### Webhook

Your iMessage bot is running on your Mac but you want a server in the cloud to know when messages arrive — maybe to store them in a database, trigger a Zapier automation, or update a dashboard. Every time a new message comes in, the SDK automatically POSTs the message details to a URL you give it. Your server receives it like any other HTTP request. If your server is temporarily down, it retries a few times before giving up.

Where this helps: connecting iMessage to cloud services, logging messages to a remote database, triggering external workflows, building a bridge between iMessage and Slack/Notion/any web service.

---

### Error Handling

Three things can go wrong with iMessage on a Mac. First, sending can fail — Messages.app isn't open, AppleScript got rejected, the file you're trying to attach doesn't exist. Second, reading can fail — your terminal doesn't have Full Disk Access so it can't open chat.db. Third, the whole thing can fail at the platform level — someone tried to run it on Windows. The SDK tells you exactly which one happened so you can respond appropriately. For a send failure you might retry. For a permissions failure you'd tell the user to fix their settings. For a platform failure you'd stop immediately.

Where this helps: building reliable bots that don't silently fail, showing users helpful error messages, deciding whether to retry or give up based on what actually went wrong.
