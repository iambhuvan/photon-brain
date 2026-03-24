# photon-brain — Master Build Plan

> iMessage-native Second Brain + Relationship CRM + Universal Knowledge Hub + Remote Terminal

---

## What We Are Building

A single agent you text from your iPhone that:
- Remembers everything you tell it, learns from your tools automatically
- Understands your relationships and surfaces insights proactively
- Lets you run your Mac terminal from anywhere in the world
- Connects every tool you use (Claude Code, browser, terminal) into one searchable brain
- Sends you things before you ask — digests, reminders, reconnect nudges, spaced repetition

---

## Current Status (v1 — Complete)

- [x] Note capture with AI tag extraction
- [x] Note recall with keyword synthesis
- [x] People CRM — save and recall person notes
- [x] Daily digest (on demand + automatic 8am)
- [x] Help intent
- [x] Self-chat echo deduplication
- [x] Scheduler with state persistence
- [x] 13/13 tests passing

---

## Phase 1 — Semantic Search

> Replace keyword matching with real vector search. Everything downstream depends on this.

**Why this first:** Right now `searchNotes()` splits your query into words and checks if they appear in note text. Search for "focus" won't find notes about "concentration" or "deep work." Every smart feature we're building — auto-linking, ask anything, cross-tool search, contradiction detection — needs search that understands meaning, not just words.

**What we need to install:**
```
bun add @xenova/transformers
bun add sqlite-vec
```

### 1.1 Design the new database schema

Create `memory/db.ts` as the new database layer. The schema has two tables:

`notes` table — stores the actual note data:
- `id` — UUID primary key
- `text` — the raw captured text
- `tags` — JSON array stored as text
- `source` — 'capture' | 'decision' | 'ocr' | 'voice' | 'url' | 'tool'
- `created_at` — ISO timestamp
- `last_reviewed` — ISO timestamp, null by default (used by spaced repetition)
- `next_review` — ISO timestamp, null by default
- `review_count` — integer, default 0

`note_vectors` table — stores embeddings:
- `note_id` — foreign key to notes.id
- `embedding` — float32 blob (384 dimensions for the model we use)

`people` table — replaces people.db.json:
- `name_key` — lowercase normalized name, primary key
- `display_name` — original casing
- `last_noted_at` — ISO timestamp (used for relationship staleness)
- `note_count` — integer

`person_notes` table:
- `id` — UUID
- `person_key` — foreign key to people.name_key
- `text` — note content
- `created_at` — ISO timestamp

`decisions` table (for Phase 4):
- `id` — UUID
- `text` — the decision
- `expected_outcome` — what you expected to happen
- `created_at` — ISO timestamp
- `followup_at` — when to ask how it went (30 days later by default)
- `outcome` — null until they respond

### 1.2 Choose the embedding model

Use `Xenova/all-MiniLM-L6-v2` — it runs fully locally on your Mac, no API call needed, produces 384-dimension vectors, is fast enough (~50ms per note), and is excellent at semantic similarity for short paragraphs. On first boot it downloads the model weights (~90MB) once and caches them.

### 1.3 Build the embedding pipeline

Create `memory/embedder.ts`:
- Export `embed(text: string): Promise<Float32Array>` — takes text, returns 384-dimension vector
- Load the model once on first call and cache the pipeline instance (don't reload per call)
- Strip markdown, URLs, and special characters before embedding for cleaner vectors
- Handle the async model loading gracefully — first embed call is slow (~2s), subsequent calls are fast

### 1.4 Build the new store layer

Rewrite `memory/store.ts` to use SQLite instead of JSON:
- `saveNote(entry)` — insert into `notes`, generate embedding, insert into `note_vectors`
- `searchNotes(query, limit=10)` — embed the query, run cosine similarity against all note vectors using `sqlite-vec`, return top matches above a 0.3 similarity threshold
- `getRecentNotes(hours)` — simple SQL: `WHERE created_at >= ?` — no embedding needed
- `getNote(id)` — fetch by ID
- `getAllNotes()` — fetch everything (used for compression checks)
- `upsertPerson(name, noteText)` — insert/update in `people` + `person_notes` tables
- `getPersonByName(name)` — lookup by normalized name key
- `getStaleRelationships(daysSinceLastNote)` — query people where `last_noted_at` is older than N days

Use `bun:sqlite` directly (already available, no install needed). Open the database in WAL mode for better concurrent read performance: `db.exec("PRAGMA journal_mode = WAL")`

### 1.5 Migration from JSON files

On startup, check if `memory/notes.db.json` exists. If it does:
- Read all existing notes from the JSON file
- Insert each one into the new SQLite database
- Generate embeddings for each (batch this — do 5 at a time to avoid memory spike)
- Rename the old file to `memory/notes.db.json.migrated` so it doesn't run again
- Do the same for `memory/people.db.json`
- Log progress: `"Migrating 47 notes to new database..."`

### 1.6 Update all handlers to use new store

- `handlers/capture.ts` — no change to the interface, just the store underneath
- `handlers/recall.ts` — now uses vector search instead of keyword search; results are semantically ranked
- `handlers/people.ts` — now uses SQLite people table
- `handlers/digest.ts` — now uses SQLite query

### 1.7 Test the upgrade

- Save a note about "getting enough rest" then search for "sleep" — should find it
- Save a note about "delegation" then search for "leadership" — should find it
- Search for something completely unrelated — should return empty, not everything

---

## Phase 2 — Multi-Modal Capture

> Let people send photos, voice memos, and links — not just typed text.

**What we need to install:**
```
bun add @cherrystudio/mac-system-ocr
bun add nodejs-whisper
bun add @mozilla/readability
bun add jsdom
```

### 2.1 Routing multi-modal messages

In `agent.ts`, before the Claude intent classifier runs, add a multi-modal check:

Step 1 — Check for hashtags: if `msg.text` contains `#word`, skip Claude entirely and route to a new `handleHashtagCapture()` function.

Step 2 — Check for attachments: if `msg.attachments.length > 0`, check each attachment type. Image goes to OCR pipeline. Audio goes to voice pipeline. If both text and attachment exist, process both.

Step 3 — Check for URL: use regex `/https?:\/\/[^\s]+/` on `msg.text`. If found and the message is mostly just a URL (less than 50 other characters), route to URL pipeline.

Step 4 — If none of the above, proceed to Claude classification as normal.

### 2.2 Hashtag routing

Create `handlers/hashtag-capture.ts`:
- Extract all `#word` tokens from the message text using `/\#(\w+)/g`
- Strip the hashtags from the text to get the clean content
- Save the note with the extracted hashtags as tags
- Skip Claude entirely — zero API cost, instant response
- Reply: `"Saved with #productivity #focus"`
- This is intentional explicit capture — the user knows what they're filing under

### 2.3 Image OCR pipeline

Create `handlers/ocr-capture.ts`:
- Use `attachmentExists()` to confirm the file is on disk
- Use `readAttachment()` to get the raw bytes as a Buffer
- Pass the buffer to `@cherrystudio/mac-system-ocr` — this uses Apple's built-in Vision framework, requires no API, works on Mac M-series chips extremely fast
- If OCR returns text: save it as a note with `source: 'ocr'` and tags extracted by Claude Haiku
- If OCR returns nothing (e.g. photo with no text): reply `"I couldn't find any text in that image"`
- Reply on success: `"Read the image — saved: [first 60 characters of extracted text]..."`

Edge case: If the message has both text and an image, process both. Save two notes or combine them into one note with the text first, OCR result below.

### 2.4 Voice transcription pipeline

Create `handlers/voice-capture.ts`:
- Detect with `isAudioAttachment()` — covers `.m4a`, `.mp3`, `.wav` voice memos
- Use `readAttachment()` to get the audio bytes
- Write to a temp file in `/tmp/` (Whisper needs a file path, not a buffer)
- Pass to `nodejs-whisper` with model `tiny.en` for speed — downloads once (~75MB), runs locally
- If transcription succeeds: save as a note with `source: 'voice'`
- Delete the temp file after transcription
- Reply: `"Transcribed and saved: [first sentence]"`

Note: Whisper `tiny.en` transcribes a 1-minute voice memo in about 3-5 seconds on an M-series Mac. Use `small.en` if accuracy is more important than speed — it's 5x slower but noticeably better.

### 2.5 URL summarisation pipeline

Create `handlers/url-capture.ts`:
- Extract the URL from message text
- `fetch()` the page with a browser-like User-Agent header (some sites block bots)
- Parse the HTML with `jsdom` to get a DOM object
- Pass to `@mozilla/readability` to extract just the article content — strips nav, ads, sidebar
- If readable content found: summarise with Claude Haiku (keep it to 3 sentences)
- Save the summary + the original URL as a note, `source: 'url'`
- Reply: `"Saved summary of '[page title]'"`
- If fetch fails or page has no readable content: reply `"Couldn't read that page — saved the URL as-is"`

### 2.6 Forward-to-save

iMessage forwarded messages arrive with the original text intact but no special metadata flag in the SDK. Detect them by looking for the pattern `"Forwarded message from [Name]:"` or `"[Name]: [text]"` at the start of the message, then strip the prefix and save the original content.

Reply: `"Saved the forwarded message from [Name]"`

---

## Phase 3 — Terminal Mode

> Run your Mac from your iPhone over iMessage.

**No new dependencies needed** — uses Bun's built-in `Bun.$` for shell execution.

### 3.1 Command detection

In `agent.ts`, before any other check, look at the raw message text:
- If it starts with `$` — it's a terminal command or session management command
- Route it to `handleTerminal()` before Claude ever sees it
- This check runs before multi-modal, before intent classification — terminals are highest priority

### 3.2 Session management

Create `terminal/session-manager.ts`:

A session is an object with:
- `name` — what you called it (e.g. "main", "server", "git")
- `cwd` — current working directory (starts as `process.env.HOME`)
- `env` — environment variables for this session
- `backgroundProcess` — if something is running with `&`, track its PID and output buffer
- `createdAt` — timestamp
- `lastUsedAt` — timestamp

Store all sessions in a `Map<string, Session>`. Persist to `terminal-sessions.json` on shutdown, restore on startup.

Commands:
- `$terminal open <name>` — create a new session
- `$terminal close <name>` — destroy a session and kill any background processes
- `$terminals` — list all sessions with their current directories
- `$<name> <command>` — run a command in a named session
- `$ <command>` (no name) — runs in the default session called "main" which always exists

### 3.3 Command execution

Create `terminal/executor.ts`:

For each command received:
1. Parse the session name from the prefix (e.g. `$server` → session "server")
2. Get the session's current `cwd`
3. Handle `cd` specially — don't execute it, just update `session.cwd`
4. For all other commands, run with `Bun.$` in the session's `cwd` with a 30s timeout
5. Capture stdout and stderr combined
6. If the output is empty, reply `"(no output)"`
7. Trim to 1500 characters if too long, append `"[output truncated — X more lines]"`
8. Format and send back

Handle `cd` properly:
- `cd /Users/bhuvan/Desktop` → update `session.cwd` to that path, reply with new path
- `cd ..` → resolve relative path against current cwd
- `cd ~` → resolve to home directory
- If the path doesn't exist, reply `"No such directory: [path]"`

### 3.4 Visual mode indicator

When `$terminal open <name>` or `$terminal on` is called:

Send a banner message:
```
╔══════════════════════════╗
║  🖥  TERMINAL ACTIVE      ║
║  session: main            ║
║  dir: ~/Desktop/vibe      ║
╚══════════════════════════╝
```

Every output reply uses this format:
```
⬛ $ git status
─────────────────────────
On branch main
nothing to commit
─────────────────────────
```

If the self-chat is a named group (user set it up as group with themselves), use AppleScript to change the group name to `"🖥 TERMINAL — main"` on activation and restore it on `$terminal off`. This changes the title shown at the top of the conversation on iPhone. The AppleScript to do this:
```applescript
tell application "Messages"
  set name of chat id "[chatId]" to "🖥 TERMINAL — main"
end tell
```

### 3.5 Background processes

When a command ends with `&`:
- Strip the `&` and run the command with `Bun.spawn()` instead of `Bun.$`
- Store the process handle and a circular output buffer (last 100 lines) in the session
- Reply: `"Started in background (PID: 1234). Use '$<session> status' to check output"`
- `$server status` — sends last 20 lines of the process output buffer
- `$server stop` — kills the process, replies `"Process stopped"`
- On session close, kill any running background processes automatically

### 3.6 Named command shortcuts

- `$save <name>` — saves the last command run in the current session as a named shortcut
- `$run <name>` — replays the saved command in the current session
- Store shortcuts in `terminal-shortcuts.json` — persist across restarts

### 3.7 Destructive command confirmation

Before executing any command that contains: `rm -rf`, `rm -r`, `DROP TABLE`, `DELETE FROM`, `format`, `mkfs`, `dd if=`:
- Reply: `"⚠️ That looks destructive. Reply 'confirm' within 30 seconds to run it."`
- Hold the command in a pending map with a 30-second TTL
- If next message is "confirm", execute it
- If anything else or timeout, reply `"Cancelled"`

### 3.8 Session mode (no $ prefix required)

`$terminal on` → enters session mode for the "main" session. Everything you send (that doesn't start with another command like "digest" or "remind me") gets treated as a terminal command without needing `$`.

`$terminal off` → exits session mode, returns to normal brain mode.

Track current mode in a persistent flag. The mode survives photon-brain restarts.

---

## Phase 4 — Memory Intelligence

> Notes that teach you, track your decisions, and link your ideas automatically.

### 4.1 Spaced repetition

Implement the FSRS (Free Spaced Repetition Scheduler) algorithm in `memory/spaced-repetition.ts`:

On note save, set `next_review` to 3 days from now.

When a note is reviewed (user gets it in their digest and interacts with it), calculate the next interval using FSRS:
- First review: 3 days
- Second review: 7 days
- Third review: 16 days
- Subsequent: multiply by a stability factor based on how well they remember it

In the morning digest, after the regular bullets, append up to 2 notes that are due for review:
```
Worth revisiting (saved 3 weeks ago):
"Sleep consolidates memory — napping after learning improves retention by 20%"
Reply 'keep' to push this out, 'done' if you know it well.
```

When they reply `keep` or `done`, update `last_reviewed`, `next_review`, and `review_count` in the database.

### 4.2 Auto-linking

In `handlers/capture.ts`, after saving a new note:
- Embed the new note text
- Search for the top 3 semantically similar existing notes (from Phase 1 search)
- If any have similarity > 0.7: append to the capture reply:
  `"\n\nConnects to something from March: '[related note snippet]'"`
- Store the link in a `note_links` table: `(note_id_a, note_id_b, similarity_score)`
- Links are used later for graph queries and the "ask anything" feature

Don't surface more than one link per capture — it gets noisy. Pick the most similar one only.

### 4.3 Contradiction detection

In `handlers/capture.ts`, after auto-linking:
- Check if the new note's embedding is similar (>0.65) to an existing note BUT the sentiment is opposite
- Use Claude Haiku to check: "Do these two statements contradict each other? [note A] vs [note B]. Reply YES or NO."
- Only send this check if similarity is high — don't run it on every capture
- If contradiction detected: reply with a separate follow-up message: `"Interesting — this seems to conflict with something from July: '[old note]'. Worth thinking about?"`

### 4.4 Smart compression

In `handlers/digest.ts`, after generating the digest:
- Count notes per topic cluster (group by top tags)
- If any topic has more than 30 notes, flag it
- Weekly (not daily) check: run a compression pass on over-filled topics
- Use Claude Sonnet to synthesise 30+ notes into one master note
- Save the master as a new note with `source: 'synthesis'`
- Mark the original notes as `archived: true` in the database (don't delete, just hide from normal queries)
- Send a one-time notification: `"You have 34 notes on productivity — I've compressed them. Ask 'what do I know about productivity' to see the synthesis"`

### 4.5 Decision journal

Add `decision` to the Intent union in `claude.ts`.

Detection: message contains "decided to", "going with", "I'm choosing", "we're going to" combined with a consequence or reason.

Create `handlers/decision.ts`:
- Save to the `decisions` table with the decision text and `followup_at` = 30 days from now
- Reply: `"Logged as a decision. I'll check in on this in 30 days."`

In the morning digest scheduler, also check `decisions` table for rows where `followup_at <= now AND outcome IS NULL`:
- Send a separate message: `"30 days ago you decided: '[decision]'. How did that turn out? Reply with what happened."`
- The next reply from the user (if it follows within 24 hours) gets saved as the `outcome`

Over time, weekly briefing includes a "decisions this week" section.

### 4.6 Action item extraction

In `handlers/capture.ts`, after saving:
- Pass the note to Claude Haiku with prompt: "Extract any action items from this text. Return a JSON array of strings, or [] if none. Examples: 'send Jake the deck', 'follow up with Sara about pricing by Friday'"
- If action items found, save each one to an `action_items` table: `(id, text, note_id, created_at, due_at, completed_at)`
- Don't tell the user every time — only surface in morning digest when items are overdue or due today

In morning digest, prepend any overdue action items before the note bullets:
```
⚡ Still pending:
• Send Jake the deck (5 days ago)
• Follow up with Sara about pricing
```

New intent: "did I [action]" or "mark [thing] done" — searches action items, marks as complete.

### 4.7 Idea evolution

In `handlers/recall.ts`, after synthesising a recall response:
- Also query: how many notes on this topic, and what's the date span?
- If there are notes from 3+ different months: append to the response: `"\n\nYou've been thinking about this since [earliest date] — [N] notes across [M] months."`
- Monthly job in the scheduler: for topics with notes spanning 6+ months, generate an "evolution summary" — how has the thinking changed from earliest to latest notes?

---

## Phase 5 — People Intelligence

> Turn the people CRM into something that actually keeps you connected.

**What we need to install:**
```
bun add node-ical    (for calendar reading)
```

### 5.1 Relationship strength signals

Add a weekly job to the scheduler (runs every Sunday at 8am alongside the weekly briefing):
- Query all people in the database where `last_noted_at < 42 days ago` AND `note_count >= 3` (only flag people you've noted multiple times — one-offs don't count)
- For each stale relationship, include in the Sunday briefing:
  `"You haven't mentioned Sara in 7 weeks — you used to connect regularly"`
- Don't spam — only surface the top 3 stalest relationships per week

### 5.2 Cross-person pattern detection

Every time a note is saved about a person, extract the main topic using Claude Haiku (one word or short phrase).

Store topics per person in a `person_topics` table: `(person_key, topic, created_at)`.

Daily check: are there 3+ different people with the same topic in the last 7 days? If yes, send a proactive message:
`"3 people in your network mentioned fundraising this week: Jake, Sara, and Mike. Something going on in that space?"`

This only fires once per topic cluster per week — not every day.

### 5.3 Contact enrichment on first save

When a new person is first saved (`upsertPerson()` creates a new row):
- Run an AppleScript query against macOS Contacts.app: `tell application "Contacts" to search for contacts whose name contains "[displayName]"`
- If a match is found, pull their job title and company
- Prepend this to the person's first note: `"[Job Title] at [Company] (from Contacts)"`
- Reply: `"Saved a note about Jake (Software Engineer at Stripe — from your contacts)"`
- If no contact found, save as normal

### 5.4 Pre-meeting briefings

Add a daily calendar check to the scheduler — runs at 7am, 30 minutes before the digest:
- Use `node-ical` to read the user's default calendar from `~/Library/Calendars/`
- Find all events today that are within the next 4 hours
- For each event, extract attendee names from the event data
- Check each name against the people database
- If a match found: send a briefing message 30 minutes before the event start time:
  ```
  📅 Meeting with Jake in 30 min.
  Here's what you know:
  [person summary from summarizePerson()]
  ```
- If no notes on that person: don't send anything (don't spam with empty briefings)

---

## Phase 6 — Proactive Intelligence

> The agent reaches out to you — you don't always have to ask.

### 6.1 Smart reminders intent

Add `set_reminder` to the Intent union in `claude.ts`.

Detection keywords: "remind me to", "remind me about [X] in [time]", "don't let me forget", "remind me at".

Create `handlers/set-reminder.ts`:
- Parse the reminder text and time expression from the intent
- Claude Haiku extracts: `{ reminderText: string, timeExpression: string }` from the message
- Pass `timeExpression` to SDK's `Reminders.at()` or `Reminders.in()` — the SDK already handles all the time parsing
- Reply: `"Got it — reminding you about '[reminderText]' at [parsed time] ⏰"`
- Reminder message arrives back to you prefixed with `⏰ Reminder:`

### 6.2 Weekly briefing

Add a second recurring job to the scheduler — every Sunday at 9am:

The weekly briefing message contains:
1. Total notes captured this week and top 3 topics
2. People you connected with (had notes saved about) this week
3. Any open action items (overdue ones highlighted)
4. Top 2 spaced repetition notes due for review
5. Stale relationships (from Phase 5.1)
6. One "this week last year" note if available

Use Claude Sonnet to write it as a narrative paragraph, not just bullets. It should feel personal, like a weekly memo from your own brain.

### 6.3 Time capsule

In the morning digest generator, before generating the main digest:
- Query for notes where `date(created_at) = date('now', '-1 year')`
- If found, prepend to the digest:
  ```
  📅 One year ago today:
  "[note from exactly a year ago]"
  ```
- If multiple notes from a year ago, pick the most interesting one (highest review count, or longest text)

### 6.4 Topic velocity

Monthly job (runs on the 1st of each month):
- Count notes per topic in the last 30 days vs the 30 days before that
- Find topics that have grown 2x or more in frequency
- Find topics that have dropped to zero (things you were thinking about but stopped)
- Send a single message:
  ```
  📈 Topic velocity this month:
  Up: AI (4x), hiring (2x)
  Down: productivity (was 8 notes, now 0)
  ```

### 6.5 Ask anything mode

Upgrade the `recall` intent to detect "what do I think about X" vs "what do I know about X":
- "what do I know about X" → existing recall (find and synthesise notes)
- "what do I think about X" / "what's my view on X" → new "ask anything" mode

In "ask anything" mode:
- Search for ALL notes on the topic (not just top 10 — get everything)
- Also pull in linked notes (from `note_links` table built in Phase 4.2)
- Pass everything to Claude Sonnet with prompt: "Based on these notes, synthesise a coherent point of view that this person holds on [topic]. Write it as if you're summarising their position, not quoting them. Include when they first started thinking about it and how many notes they've written."
- Reply reads like: `"Based on 23 notes since January, here's your view on remote work: [synthesised position]"`

---

## Phase 7 — Universal Knowledge Hub

> Every tool feeds the brain. The brain answers from everywhere.

**What we need to install:**
```
bun add @modelcontextprotocol/sdk    (for MCP server)
```

### 7.1 MCP Server

Create `mcp/server.ts`:

The MCP server exposes photon-brain's memory as tools that Claude Code and any MCP-compatible AI can call:

Tool `search_notes`: takes a query string, returns top 5 semantically similar notes with their text and date
Tool `get_person`: takes a name, returns all notes about that person
Tool `save_note`: takes text and optional tags, saves a note to the database (so Claude Code can write to your memory mid-session)
Tool `list_recent`: returns notes from the last N hours, default 24
Tool `get_action_items`: returns all open action items

Run the MCP server on a Unix socket (not a port) for security — only local processes can connect.

Add to photon-brain startup:
```typescript
import { startMCPServer } from './mcp/server.ts'
await startMCPServer()
```

To connect Claude Code: add to `~/.claude/settings.json`:
```json
{
  "mcpServers": {
    "photon-brain": {
      "command": "bun",
      "args": ["/path/to/photon-brain/mcp/server.ts"]
    }
  }
}
```

### 7.2 Webhook endpoint

Create `webhook/server.ts` — a lightweight HTTP server that runs alongside the iMessage watcher:

```
POST /capture     — save a note from any external tool
POST /person      — save a person note
GET  /search?q=   — search notes, returns JSON
GET  /recent      — notes from last 24h
```

Run on `localhost:7842` (arbitrary, not a well-known port). Auth via `X-Photon-Secret` header matching a value in `.env`.

Start in `index.ts` alongside the SDK startup:
```typescript
import { startWebhookServer } from './webhook/server.ts'
await startWebhookServer()
```

### 7.3 Claude Code session hook

Create `hooks/claude-code-post-session.sh`:

This shell script is registered as a Claude Code hook that runs after each session ends. It:
1. Reads the session summary from Claude Code's output (passed as stdin or env var)
2. Extracts: project name (from CWD), what was worked on (from session summary), files changed
3. POSTs to photon-brain webhook: `curl -X POST localhost:7842/capture -H "X-Photon-Secret: ..." -d '{"text": "Claude Code session in photon-brain: fixed recall bug in agent.ts", "source": "claude-code"}'`

Register it in `~/.claude/settings.json`:
```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Bash",
        "hooks": [{ "type": "command", "command": "/path/to/hooks/claude-code-post-session.sh" }]
      }
    ]
  }
}
```

This runs automatically — you never think about it. Every Claude Code session becomes a memory.

### 7.4 Browser extension

Create `browser-extension/` folder with:

`manifest.json` — Chrome/Arc/Brave compatible extension manifest v3:
- Permissions: `activeTab`, `storage`
- One browser action button (toolbar icon)

`content.js` — runs on every page:
- On button click: POST to `localhost:7842/capture` with the current page URL and title
- Optional: if user selects text then clicks, include the selection
- Show a small toast notification confirming save

`options.html` — simple settings page to configure the secret key and optionally set auto-save rules (e.g. save any page you spend 3+ minutes on)

Install: drag the `browser-extension/` folder into Chrome's extension developer mode. No store submission needed for personal use.

### 7.5 Shell hook

Add to `~/.zshrc`:

```zsh
# photon-brain shell hook
function photon_capture() {
  local cmd="$1"
  # Capture git commits
  if [[ "$cmd" == git\ commit* ]]; then
    curl -s -X POST localhost:7842/capture \
      -H "X-Photon-Secret: $PHOTON_SECRET" \
      -d "{\"text\": \"git commit in $(basename $PWD): $(git log -1 --pretty=%B 2>/dev/null)\", \"source\": \"terminal\"}" &
  fi
}
# Hook into zsh preexec (runs before each command)
autoload -U add-zsh-hook
add-zsh-hook preexec photon_capture
```

This is one block added to `.zshrc`. The `&` at the end makes it non-blocking — it fires and forgets in the background. Git commits automatically become memories.

Extend it later to capture `bun init`, `npm init`, `mkdir` for new projects.

---

## Phase 8 — Polish and Submission

### 8.1 Switch to Vertex AI

- Complete GCP Console steps (already partially done): enable Claude Sonnet 4.5 in Model Garden, request quota increase for both Haiku and Sonnet
- Update `claude.ts` to use Vertex AI instead of OpenRouter
- Keep OpenRouter as fallback if Vertex AI fails
- Remove `google-auth-library` workaround — use the official Vertex SDK once quota is active

### 8.2 Full README

Write a comprehensive README covering:
- What it is and why it exists
- Full feature list across all phases
- Setup: prerequisites, installation, env vars, Full Disk Access grant
- Usage examples for every command and mode
- Architecture diagram showing iMessage → agent → memory → tools flow
- Privacy statement: all data stays on your Mac

### 8.3 Demo preparation

Record one continuous flow showing:
1. Capture a note (text) → it saves and auto-links to something old
2. Send a photo of a whiteboard → OCR extracts and saves the text
3. Ask a recall question → semantic search finds something keyword search would miss
4. Terminal: open a session, navigate, run git commands, show the visual banner
5. Show weekly briefing arriving automatically
6. Show Claude Code session being saved automatically to the brain
7. Ask "what do I think about productivity?" → synthesised point of view from all notes

### 8.4 Final checklist

- [ ] All secrets in `.env`, none hardcoded
- [ ] `.gitignore` covers `.env`, `memory.db`, `scheduler-state.json`, `terminal-sessions.json`, `node_modules/`
- [ ] `debug: false` in production SDK config
- [ ] No phone numbers or message content in console logs
- [ ] All phases tested end-to-end on a clean setup
- [ ] Push to public GitHub
- [ ] Submit to Photon Build Challenge

---

## Build Order

```
Phase 1 — Semantic search     ← do this first, everything depends on it
Phase 2 — Multi-modal capture ← parallel with Phase 1, independent
Phase 3 — Terminal mode       ← self-contained, biggest wow factor for demo
Phase 4 — Memory intelligence ← needs Phase 1 search to be solid
Phase 5 — People intelligence ← needs note volume, build after Phase 4
Phase 6 — Proactive           ← ties everything together, build after Phase 4+5
Phase 7 — Knowledge hub       ← MCP server first, then webhooks, then integrations
Phase 8 — Polish              ← last, after everything works
```

Phases 1 and 2 can be built in parallel — they don't depend on each other.
Phase 3 can be built at any point — it's completely independent of everything else.
Phases 4, 5, 6 should be done in order — each builds on the previous.
Phase 7 can start once Phase 1 is done (needs the store layer to be SQLite).
