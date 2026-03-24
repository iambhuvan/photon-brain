import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'

// ─── Connection ───────────────────────────────────────────────────────────────

const DB_PATH = `${import.meta.dir}/photon.db`
mkdirSync(import.meta.dir, { recursive: true })

export const db = new Database(DB_PATH, { create: true })

// WAL mode: better concurrent read perf, no journal file
db.run('PRAGMA journal_mode = WAL')
db.run('PRAGMA foreign_keys = ON')

// ─── Schema ───────────────────────────────────────────────────────────────────

db.run(`
  CREATE TABLE IF NOT EXISTS notes (
    id            TEXT PRIMARY KEY,
    text          TEXT NOT NULL,
    tags          TEXT NOT NULL DEFAULT '[]',
    source        TEXT NOT NULL DEFAULT 'capture',
    created_at    TEXT NOT NULL,
    last_reviewed TEXT,
    next_review   TEXT,
    review_count  INTEGER NOT NULL DEFAULT 0
  )
`)

// 384-dim float32 blob per note (all-MiniLM-L6-v2)
db.run(`
  CREATE TABLE IF NOT EXISTS note_vectors (
    note_id   TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
    embedding BLOB NOT NULL
  )
`)

db.run(`
  CREATE TABLE IF NOT EXISTS people (
    name_key      TEXT PRIMARY KEY,
    display_name  TEXT NOT NULL,
    last_noted_at TEXT NOT NULL,
    note_count    INTEGER NOT NULL DEFAULT 0
  )
`)

db.run(`
  CREATE TABLE IF NOT EXISTS person_notes (
    id         TEXT PRIMARY KEY,
    person_key TEXT NOT NULL REFERENCES people(name_key) ON DELETE CASCADE,
    text       TEXT NOT NULL,
    created_at TEXT NOT NULL
  )
`)

// Phase 4: auto-linking between semantically similar notes
db.run(`
  CREATE TABLE IF NOT EXISTS note_links (
    note_id    TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    linked_id  TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    similarity REAL NOT NULL,
    PRIMARY KEY (note_id, linked_id)
  )
`)

// Phase 4: decision journal
db.run(`
  CREATE TABLE IF NOT EXISTS decisions (
    id               TEXT PRIMARY KEY,
    text             TEXT NOT NULL,
    expected_outcome TEXT,
    created_at       TEXT NOT NULL,
    followup_at      TEXT NOT NULL,
    outcome          TEXT
  )
`)

// Phase 4: action items extracted from notes
db.run(`
  CREATE TABLE IF NOT EXISTS action_items (
    id           TEXT PRIMARY KEY,
    text         TEXT NOT NULL,
    note_id      TEXT REFERENCES notes(id) ON DELETE SET NULL,
    created_at   TEXT NOT NULL,
    due_at       TEXT,
    completed_at TEXT
  )
`)

// Phase 4: archived flag (safe to run multiple times — ignored if column exists)
try { db.run(`ALTER TABLE notes ADD COLUMN archived INTEGER NOT NULL DEFAULT 0`) } catch {}

// Phase 5: per-person topic tracking for cross-person pattern detection
db.run(`
  CREATE TABLE IF NOT EXISTS person_topics (
    id          TEXT PRIMARY KEY,
    person_key  TEXT NOT NULL REFERENCES people(name_key) ON DELETE CASCADE,
    topic       TEXT NOT NULL,
    created_at  TEXT NOT NULL
  )
`)

// Phase 5: weekly pattern firing log (prevents duplicate alerts)
db.run(`
  CREATE TABLE IF NOT EXISTS pattern_log (
    topic      TEXT NOT NULL,
    week_key   TEXT NOT NULL,
    PRIMARY KEY (topic, week_key)
  )
`)

export default db
