# photon-brain

> *Text it anything you want to remember or anyone you meet — ask it anything later.*

A personal second-brain + relationship CRM + terminal + knowledge hub that lives in iMessage. No app to open. No account. Just text yourself.

Built for the [Photon Build Challenge](https://github.com/photon-hq/imessage-kit) using `@photon-ai/imessage-kit`.

---

## What it does

| You text | Brain does |
|---|---|
| `just read that sleep consolidates memory` | Saves it with AI-extracted tags + semantic embedding |
| `idea: async standups #productivity` | Filed instantly under #productivity (no AI needed) |
| `had lunch with Jake, he's pivoting to B2B` | Saved under Jake in people CRM + enriched from Contacts |
| `remind me about Jake` | Summarizes everything you know about Jake |
| `what do I know about sleep?` | Semantic search + AI synthesis of your notes |
| `what do I think about remote work?` | Synthesizes your position from all related notes |
| `remind me to call mum at 6pm` | Sets a reminder, texts you at 6pm |
| `decided to go with Postgres because simpler ops` | Decision journal entry with 30-day follow-up |
| `digest` | Bulleted summary of everything captured in the last 24h |
| `$ ls -la` | Runs the shell command and returns output |
| Send a photo | OCR extracts text, saves it |
| Send a voice memo | Whisper transcribes it, saves it |
| Paste a URL | Fetches, summarises, and saves the page |

Every morning at 8am you get a digest automatically. Every Sunday a weekly briefing. Every month a topic velocity report.

---

## Architecture

```
You (iMessage)
      │
      ▼
  index.ts          ← boots SDK, webhook server, scheduler, watcher
      │
      ├── agent.ts              ← 11-intent router with priority cascade
      │     │
      │     ├── claude.ts       ← Haiku (classify) + Sonnet (synthesize)
      │     │                      via OpenRouter or Vertex AI (auto-detected)
      │     │
      │     ├── handlers/
      │     │   ├── capture.ts          ← save + auto-link + contradiction + action items
      │     │   ├── recall.ts           ← semantic search + synthesis
      │     │   ├── ask-anything.ts     ← deep search + position synthesis
      │     │   ├── people.ts           ← CRM + Contacts enrichment + topic extraction
      │     │   ├── digest.ts           ← 24h digest + spaced repetition + decision follow-ups
      │     │   ├── decision.ts         ← decision journal + 30-day outcome tracking
      │     │   ├── set-reminder.ts     ← natural language reminders
      │     │   ├── terminal.ts         ← shell execution + session mode
      │     │   ├── hashtag-capture.ts  ← instant #tag filing
      │     │   ├── ocr-capture.ts      ← image → text via Apple Vision
      │     │   ├── voice-capture.ts    ← audio → text via Whisper
      │     │   └── url-capture.ts      ← fetch + Readability + summarize
      │     │
      │     └── terminal/
      │         ├── session-manager.ts  ← named sessions, background processes
      │         └── executor.ts         ← bash execution, timeout, cd tracking
      │
      ├── memory/
      │   ├── store.ts          ← SQLite (bun:sqlite) — notes, people, decisions, actions
      │   ├── embedder.ts       ← all-MiniLM-L6-v2 local embeddings (384-dim)
      │   └── spaced-repetition.ts  ← FSRS simplified review scheduling
      │
      ├── scheduler.ts          ← daily digest, calendar check, weekly jobs, monthly velocity
      ├── people/calendar.ts    ← reads ~/Library/Calendars for pre-meeting briefings
      ├── scripts/ocr.swift     ← Apple Vision OCR (runs natively on macOS)
      │
      ├── mcp/server.ts         ← MCP server for Claude Code integration
      ├── webhook/server.ts     ← HTTP API on localhost:7842
      ├── hooks/                ← Claude Code hook + zsh preexec hook
      └── browser-extension/   ← Chrome extension for page/selection capture
```

All data stays on your Mac. Only text is sent to the Claude API for AI features.

---

## Prerequisites

- macOS (iMessage requires it)
- **Full Disk Access** for your terminal (System Settings → Privacy & Security → Full Disk Access)
- [Bun](https://bun.sh) >= 1.0
- An [OpenRouter](https://openrouter.ai) API key **or** Google Cloud credentials for Vertex AI

---

## Setup

```bash
git clone <your-repo-url>
cd photon-brain
bun install
cp .env.example .env
```

Edit `.env`:

```env
# Required
OPENROUTER_API_KEY=sk-or-v1-...
MY_PHONE_NUMBER=+1xxxxxxxxxx

# Optional — webhook auth (set to any secret string)
PHOTON_WEBHOOK_SECRET=your-secret-here

# Optional — Vertex AI (auto-detected; takes priority over OpenRouter when set)
GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
GCP_PROJECT_ID=your-project-id
GCP_REGION=us-east5
```

For OCR and voice, pre-compile whisper:

```bash
cd node_modules/nodejs-whisper
cmake -B build && cmake --build build --target whisper-cli -j4
cd -
```

Start:

```bash
bun start
```

Dev (hot reload):

```bash
bun dev
```

---

## Features

### Second Brain

**Capture anything** — text, photos (OCR), voice memos (Whisper transcription), or URLs (auto-summarised).

**#hashtag routing** — prefix with `#tag` to file instantly with zero AI cost.

**Semantic recall** — `what do I know about X?` uses local embeddings (all-MiniLM-L6-v2) to find notes by meaning, not just keywords.

**Ask anything** — `what do I think about remote work?` synthesizes your coherent view from all related notes.

**Auto-linking** — when you save a note, the agent automatically links it to similar existing notes (cosine similarity ≥ 0.35).

**Contradiction detection** — if a new note contradicts an existing one, you get a heads-up.

**Action item extraction** — action items in your notes are extracted and tracked automatically.

**Smart compression** — when a tag accumulates 30+ notes, they're synthesized into a single master note and the originals archived.

**Spaced repetition** — important notes resurface in your daily digest using FSRS scheduling (3→7→16 day intervals).

**Time capsule** — each morning digest includes a note from exactly one year ago.

### People CRM

**Save interactions** — `had coffee with Jake, he's raising a Series A` → filed under Jake with date.

**Contacts enrichment** — first time you mention someone, their job title and company are pulled from Contacts.app via AppleScript.

**Pre-meeting briefings** — if you have a calendar event with someone in the next 4 hours and you have notes on them, you get briefed 30 minutes before.

**Stale relationship nudges** — every Sunday: people you used to mention regularly but haven't in 6+ weeks.

**Cross-person pattern detection** — if 3+ people in your network all mention the same topic in a week, you get notified.

### Scheduling

| Time | Job |
|---|---|
| 7am daily | Calendar scan → schedule pre-meeting briefings |
| 8am daily | Full digest: notes + action items + spaced repetition card + decision follow-ups |
| Every 6h | Cross-person topic pattern check |
| Sunday 9am | Weekly briefing + stale relationships + smart compression |
| 1st of month | Topic velocity report (what's rising/dropped) |

### Terminal Mode

**Shell execution** — prefix any message with `$` to run a shell command: `$ git status`.

**Named sessions** — `$ session:work` opens a persistent session with its own CWD.

**Session mode** — type `$ session on` and every subsequent message runs as a shell command.

**Background processes** — `$ npm run dev &` runs in background; check with `$ bg`.

**Destructive guard** — commands with `rm -rf`, `DROP TABLE`, `format`, etc. require confirmation.

### Reminders

Natural language: `remind me to call mum at 6pm`, `remind me about the pitch in 2 hours`, `remind me tomorrow at 9am`.

### Decisions

`decided to go with Postgres because ops overhead is lower` → saved with date and expected outcome. After 30 days, the agent asks how it turned out.

### Daily Digest

On demand (`digest`) or automatically at 8am — a bulleted summary of the last 24 hours: notes captured, action items pending, a note worth revisiting, and any decision follow-ups due.

---

## Integrations

### MCP Server (Claude Code)

Expose your memory to Claude Code and any MCP-compatible AI tool:

```json
// ~/.claude/settings.json
{
  "mcpServers": {
    "photon-brain": {
      "command": "/Users/you/.bun/bin/bun",
      "args": ["/path/to/photon-brain/mcp/server.ts"]
    }
  }
}
```

Tools available: `search_notes`, `get_person`, `save_note`, `list_recent`, `get_action_items`.

### Webhook API

Running at `http://localhost:7842` when photon-brain is running:

```bash
# Capture a note
curl -X POST http://localhost:7842/capture \
  -H 'Content-Type: application/json' \
  -H 'X-Photon-Secret: your-secret' \
  -d '{"text":"interesting article about attention spans","tags":["reading"]}'

# Search
curl 'http://localhost:7842/search?q=sleep' \
  -H 'X-Photon-Secret: your-secret'

# Recent captures
curl 'http://localhost:7842/recent?hours=48' \
  -H 'X-Photon-Secret: your-secret'
```

### Claude Code Session Hook

Automatically saves Claude Code session summaries to your brain:

```json
// ~/.claude/settings.json
{
  "hooks": {
    "Stop": [{
      "matcher": "",
      "hooks": [{
        "type": "command",
        "command": "/path/to/photon-brain/hooks/claude-code-post-session.sh"
      }]
    }]
  }
}
```

### zsh Shell Hook

Captures interesting commands (git, brew, docker, etc.) to your brain:

```bash
# ~/.zshrc
export PHOTON_CAPTURE_SHELL=1
export PHOTON_WEBHOOK_SECRET=your-secret
source /path/to/photon-brain/hooks/zsh-preexec.sh
```

### Browser Extension

Load `browser-extension/` as an unpacked extension in Chrome (Extensions → Load unpacked). Right-click any page or selection to save it. Popup lets you write and save notes directly.

---

## Privacy

- Notes are stored in SQLite on your Mac (`memory/brain.db`).
- Text classification and synthesis uses the Claude API — only message content is sent, no metadata or phone numbers.
- With Vertex AI: your data stays within Google Cloud's infrastructure and never reaches Anthropic's servers.
- The webhook server is localhost-only (not exposed to the internet).

---

## Running tests

```bash
bun run test-agent.ts
```

Tests mock the iMessage SDK and stub the Claude API — no real messages are sent.

---

## Environment variables

| Variable | Required | What it does |
|---|---|---|
| `OPENROUTER_API_KEY` | Yes (unless Vertex) | API key for Claude via OpenRouter |
| `MY_PHONE_NUMBER` | Yes | Your phone number (with country code) — only responds to this number |
| `PHOTON_WEBHOOK_SECRET` | No | Auth secret for the webhook API |
| `GOOGLE_APPLICATION_CREDENTIALS` | No | Path to GCP service account JSON (enables Vertex AI) |
| `GCP_PROJECT_ID` | No | GCP project for Vertex AI |
| `GCP_REGION` | No | GCP region (default: `us-east5`) |
| `PHOTON_CAPTURE_SHELL` | No | Set to `1` to enable zsh shell hook captures |

---

*photon-brain — built for the Photon Build Challenge.*
*Your thoughts, your memory, your phone.*
