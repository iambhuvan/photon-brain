import { db } from './db.ts'
import { embed, cosineSimilarity, vecToBlob, blobToVec } from './embedder.ts'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface NoteEntry {
  id: string
  text: string
  tags: string[]
  source: 'capture' | 'decision' | 'ocr' | 'voice' | 'url' | 'tool'
  createdAt: string
  lastReviewed?: string | null
  nextReview?: string | null
  reviewCount?: number
}

export interface PersonNote {
  text: string
  date: string
}

export interface PersonEntry {
  nameKey: string
  displayName: string
  notes: PersonNote[]
}

// ─── Notes ────────────────────────────────────────────────────────────────────

export async function saveNote(entry: NoteEntry): Promise<void> {
  db.run(
    `INSERT OR REPLACE INTO notes (id, text, tags, source, created_at, last_reviewed, next_review, review_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.id,
      entry.text,
      JSON.stringify(entry.tags),
      entry.source,
      entry.createdAt,
      entry.lastReviewed ?? null,
      entry.nextReview ?? null,
      entry.reviewCount ?? 0,
    ]
  )

  // Embed and store vector
  const vec = await embed(entry.text)
  db.run(
    `INSERT OR REPLACE INTO note_vectors (note_id, embedding) VALUES (?, ?)`,
    [entry.id, vecToBlob(vec)]
  )
}

/**
 * Semantic search: embeds the query and ranks all notes by cosine similarity.
 * Returns top `limit` results above `threshold` similarity.
 */
export async function searchNotes(
  query: string,
  limit = 10,
  threshold = 0.25
): Promise<NoteEntry[]> {
  const queryVec = await embed(query)

  // Load all vectors
  const rows = db.query<{ note_id: string; embedding: Buffer }, []>(
    'SELECT note_id, embedding FROM note_vectors'
  ).all()

  if (rows.length === 0) return []

  // Score each note
  const scored = rows
    .map(row => ({
      note_id: row.note_id,
      score: cosineSimilarity(queryVec, blobToVec(row.embedding)),
    }))
    .filter(r => r.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)

  if (scored.length === 0) return []

  // Fetch note data for the top matches
  const ids = scored.map(r => r.note_id)
  const placeholders = ids.map(() => '?').join(',')
  const notes = db.query<{
    id: string; text: string; tags: string; source: string;
    created_at: string; last_reviewed: string | null;
    next_review: string | null; review_count: number
  }, string[]>(
    `SELECT id, text, tags, source, created_at, last_reviewed, next_review, review_count
     FROM notes WHERE id IN (${placeholders})`
  ).all(...ids)

  // Restore the ranked order
  const noteMap = new Map(notes.map(n => [n.id, n]))
  return scored
    .map(r => noteMap.get(r.note_id))
    .filter(Boolean)
    .map(n => ({
      id: n!.id,
      text: n!.text,
      tags: JSON.parse(n!.tags) as string[],
      source: n!.source as NoteEntry['source'],
      createdAt: n!.created_at,
      lastReviewed: n!.last_reviewed,
      nextReview: n!.next_review,
      reviewCount: n!.review_count,
    }))
}

export function getRecentNotes(hours: number): NoteEntry[] {
  const cutoff = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString()
  const rows = db.query<{
    id: string; text: string; tags: string; source: string;
    created_at: string; last_reviewed: string | null;
    next_review: string | null; review_count: number
  }, [string]>(
    `SELECT id, text, tags, source, created_at, last_reviewed, next_review, review_count
     FROM notes WHERE created_at >= ? ORDER BY created_at DESC`
  ).all(cutoff)

  return rows.map(n => ({
    id: n.id,
    text: n.text,
    tags: JSON.parse(n.tags) as string[],
    source: n.source as NoteEntry['source'],
    createdAt: n.created_at,
    lastReviewed: n.last_reviewed,
    nextReview: n.next_review,
    reviewCount: n.review_count,
  }))
}

export function getAllNotes(): NoteEntry[] {
  const rows = db.query<{
    id: string; text: string; tags: string; source: string;
    created_at: string; last_reviewed: string | null;
    next_review: string | null; review_count: number
  }, []>(
    `SELECT id, text, tags, source, created_at, last_reviewed, next_review, review_count
     FROM notes WHERE archived = 0 ORDER BY created_at DESC`
  ).all()

  return rows.map(n => ({
    id: n.id,
    text: n.text,
    tags: JSON.parse(n.tags) as string[],
    source: n.source as NoteEntry['source'],
    createdAt: n.created_at,
    lastReviewed: n.last_reviewed,
    nextReview: n.next_review,
    reviewCount: n.review_count,
  }))
}

// ─── Auto-linking ─────────────────────────────────────────────────────────────

export function saveNoteLink(noteId: string, linkedId: string, similarity: number): void {
  try {
    db.run(
      `INSERT OR IGNORE INTO note_links (note_id, linked_id, similarity) VALUES (?, ?, ?)`,
      [noteId, linkedId, similarity]
    )
  } catch {}
}

// ─── Action items ─────────────────────────────────────────────────────────────

export function saveActionItem(text: string, noteId: string): void {
  db.run(
    `INSERT INTO action_items (id, text, note_id, created_at) VALUES (?, ?, ?, ?)`,
    [crypto.randomUUID(), text, noteId, new Date().toISOString()]
  )
}

export function getOverdueActionItems(): { id: string; text: string; createdAt: string }[] {
  const now = new Date().toISOString()
  // Items without due_at that are older than 7 days, or with due_at <= now
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  return db.query<{ id: string; text: string; created_at: string }, [string, string]>(
    `SELECT id, text, created_at FROM action_items
     WHERE completed_at IS NULL
     AND (
       (due_at IS NOT NULL AND due_at <= ?)
       OR (due_at IS NULL AND created_at <= ?)
     )
     ORDER BY created_at ASC LIMIT 5`
  ).all(now, sevenDaysAgo).map(r => ({ id: r.id, text: r.text, createdAt: r.created_at }))
}

export function completeActionItem(id: string): void {
  db.run(
    `UPDATE action_items SET completed_at = ? WHERE id = ?`,
    [new Date().toISOString(), id]
  )
}

export function searchActionItems(query: string): { id: string; text: string }[] {
  const like = `%${query.toLowerCase()}%`
  return db.query<{ id: string; text: string }, [string]>(
    `SELECT id, text FROM action_items WHERE completed_at IS NULL AND LOWER(text) LIKE ? LIMIT 5`
  ).all(like)
}

// ─── Archive / compression ────────────────────────────────────────────────────

export function archiveNotes(ids: string[]): void {
  if (ids.length === 0) return
  const placeholders = ids.map(() => '?').join(',')
  db.run(`UPDATE notes SET archived = 1 WHERE id IN (${placeholders})`, ids)
}

// ─── People intelligence (Phase 5) ───────────────────────────────────────────

export function getStaleRelationships(
  daysStale = 42,
  minNoteCount = 3,
  limit = 3
): { nameKey: string; displayName: string; lastNotedAt: string; noteCount: number }[] {
  const cutoff = new Date(Date.now() - daysStale * 24 * 60 * 60 * 1000).toISOString()
  return db.query<
    { name_key: string; display_name: string; last_noted_at: string; note_count: number },
    [string, number, number]
  >(
    `SELECT name_key, display_name, last_noted_at, note_count FROM people
     WHERE last_noted_at < ? AND note_count >= ?
     ORDER BY last_noted_at ASC LIMIT ?`
  ).all(cutoff, minNoteCount, limit).map(r => ({
    nameKey: r.name_key,
    displayName: r.display_name,
    lastNotedAt: r.last_noted_at,
    noteCount: r.note_count,
  }))
}

export function savePersonTopic(personKey: string, topic: string): void {
  db.run(
    `INSERT INTO person_topics (id, person_key, topic, created_at) VALUES (?, ?, ?, ?)`,
    [crypto.randomUUID(), personKey, topic.toLowerCase().trim(), new Date().toISOString()]
  )
}

export function getCrossPersonTopics(
  withinDays = 7,
  minPeople = 3
): { topic: string; people: string[]; count: number }[] {
  const cutoff = new Date(Date.now() - withinDays * 24 * 60 * 60 * 1000).toISOString()

  const rows = db.query<{ topic: string; person_key: string }, [string]>(
    `SELECT DISTINCT pt.topic, pt.person_key
     FROM person_topics pt
     WHERE pt.created_at >= ?`,
  ).all(cutoff)

  // Group by topic
  const topicMap = new Map<string, string[]>()
  for (const { topic, person_key } of rows) {
    const list = topicMap.get(topic) ?? []
    if (!list.includes(person_key)) list.push(person_key)
    topicMap.set(topic, list)
  }

  return [...topicMap.entries()]
    .filter(([, people]) => people.length >= minPeople)
    .map(([topic, people]) => ({ topic, people, count: people.length }))
    .sort((a, b) => b.count - a.count)
}

export function hasPatternFiredThisWeek(topic: string): boolean {
  const weekKey = getWeekKey()
  const row = db.query<{ topic: string }, [string, string]>(
    `SELECT topic FROM pattern_log WHERE topic = ? AND week_key = ?`
  ).get(topic, weekKey)
  return row !== null
}

export function markPatternFired(topic: string): void {
  db.run(
    `INSERT OR IGNORE INTO pattern_log (topic, week_key) VALUES (?, ?)`,
    [topic, getWeekKey()]
  )
}

function getWeekKey(): string {
  const now = new Date()
  const year = now.getFullYear()
  const week = Math.floor((now.getTime() - new Date(year, 0, 1).getTime()) / (7 * 24 * 60 * 60 * 1000))
  return `${year}-W${week}`
}

// ─── Proactive intelligence (Phase 6) ────────────────────────────────────────

/** Notes from exactly one year ago (±1 day window). */
export function getTimeCapsuleNote(): NoteEntry | null {
  const oneYearAgo = new Date()
  oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1)
  const lo = new Date(oneYearAgo); lo.setDate(lo.getDate() - 1)
  const hi = new Date(oneYearAgo); hi.setDate(hi.getDate() + 1)

  const rows = db.query<{
    id: string; text: string; tags: string; source: string;
    created_at: string; review_count: number
  }, [string, string]>(
    `SELECT id, text, tags, source, created_at, review_count FROM notes
     WHERE created_at >= ? AND created_at <= ? AND archived = 0
     ORDER BY review_count DESC, length(text) DESC LIMIT 1`
  ).all(lo.toISOString(), hi.toISOString())

  if (rows.length === 0) return null
  const n = rows[0]
  return { id: n.id, text: n.text, tags: JSON.parse(n.tags), source: n.source as NoteEntry['source'], createdAt: n.created_at, reviewCount: n.review_count }
}

/** Stats for weekly briefing: note count, top tags, people noted this week. */
export function getWeeklyStats(days = 7): {
  noteCount: number
  topTags: string[]
  peopleNoted: string[]
} {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

  const notes = db.query<{ tags: string }, [string]>(
    `SELECT tags FROM notes WHERE created_at >= ? AND archived = 0`
  ).all(cutoff)

  const tagCount = new Map<string, number>()
  for (const { tags } of notes) {
    for (const t of JSON.parse(tags) as string[]) {
      tagCount.set(t, (tagCount.get(t) ?? 0) + 1)
    }
  }
  const topTags = [...tagCount.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([t]) => t)

  const people = db.query<{ display_name: string }, [string]>(
    `SELECT p.display_name FROM people p
     JOIN person_notes pn ON pn.person_key = p.name_key
     WHERE pn.created_at >= ?`
  ).all(cutoff).map(r => r.display_name)

  return { noteCount: notes.length, topTags, peopleNoted: [...new Set(people)] }
}

/** Topic velocity: compare note counts per tag this month vs last month. */
export function getTopicVelocity(): {
  rising: { tag: string; ratio: number }[]
  dropped: { tag: string; prevCount: number }[]
} {
  const now = new Date()
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()
  const sixtyDaysAgo = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000).toISOString()

  const thisMonth = db.query<{ tags: string }, [string, string]>(
    `SELECT tags FROM notes WHERE created_at >= ? AND created_at < ? AND archived = 0`
  ).all(thirtyDaysAgo, now.toISOString())

  const lastMonth = db.query<{ tags: string }, [string, string]>(
    `SELECT tags FROM notes WHERE created_at >= ? AND created_at < ? AND archived = 0`
  ).all(sixtyDaysAgo, thirtyDaysAgo)

  const countTags = (rows: { tags: string }[]) => {
    const m = new Map<string, number>()
    for (const { tags } of rows) {
      for (const t of JSON.parse(tags) as string[]) {
        m.set(t, (m.get(t) ?? 0) + 1)
      }
    }
    return m
  }

  const curr = countTags(thisMonth)
  const prev = countTags(lastMonth)

  const rising = [...curr.entries()]
    .filter(([tag, c]) => c >= 2 && (prev.get(tag) ?? 0) === 0 || c / Math.max(prev.get(tag) ?? 0, 1) >= 2)
    .map(([tag, c]) => ({ tag, ratio: Math.round(c / Math.max(prev.get(tag) ?? 0, 0.5)) }))
    .sort((a, b) => b.ratio - a.ratio)
    .slice(0, 5)

  const dropped = [...prev.entries()]
    .filter(([tag, c]) => c >= 3 && !curr.has(tag))
    .map(([tag, prevCount]) => ({ tag, prevCount }))
    .slice(0, 3)

  return { rising, dropped }
}

/** Get all notes + linked notes for a topic (ask anything mode). */
export function getNotesWithLinks(query: string, topNoteIds: string[]): NoteEntry[] {
  if (topNoteIds.length === 0) return []

  const placeholders = topNoteIds.map(() => '?').join(',')
  const linked = db.query<{ linked_id: string }, string[]>(
    `SELECT DISTINCT linked_id FROM note_links WHERE note_id IN (${placeholders})`
  ).all(...topNoteIds).map(r => r.linked_id)

  const allIds = [...new Set([...topNoteIds, ...linked])]
  const ph2 = allIds.map(() => '?').join(',')
  const rows = db.query<{
    id: string; text: string; tags: string; source: string; created_at: string
  }, string[]>(
    `SELECT id, text, tags, source, created_at FROM notes WHERE id IN (${ph2}) AND archived = 0`
  ).all(...allIds)

  return rows.map(n => ({
    id: n.id, text: n.text,
    tags: JSON.parse(n.tags) as string[],
    source: n.source as NoteEntry['source'],
    createdAt: n.created_at,
  }))
}

export function getNotesByTag(tag: string, limit = 50): NoteEntry[] {
  const rows = db.query<{
    id: string; text: string; tags: string; source: string; created_at: string
  }, [string, number]>(
    `SELECT id, text, tags, source, created_at FROM notes
     WHERE archived = 0 AND LOWER(tags) LIKE ? ORDER BY created_at ASC LIMIT ?`
  ).all(`%"${tag.toLowerCase()}"%`, limit)

  return rows.map(n => ({
    id: n.id,
    text: n.text,
    tags: JSON.parse(n.tags) as string[],
    source: n.source as NoteEntry['source'],
    createdAt: n.created_at,
  }))
}

// ─── People ───────────────────────────────────────────────────────────────────

function normalizeKey(name: string): string {
  return name.toLowerCase().trim()
}

export async function upsertPerson(name: string, noteText: string): Promise<void> {
  const key = normalizeKey(name)
  const now = new Date().toISOString()

  db.run(
    `INSERT INTO people (name_key, display_name, last_noted_at, note_count)
     VALUES (?, ?, ?, 1)
     ON CONFLICT(name_key) DO UPDATE SET
       last_noted_at = excluded.last_noted_at,
       note_count = note_count + 1`,
    [key, name, now]
  )

  db.run(
    `INSERT INTO person_notes (id, person_key, text, created_at) VALUES (?, ?, ?, ?)`,
    [crypto.randomUUID(), key, noteText, now]
  )
}

export function getPersonByName(name: string): PersonEntry | null {
  const key = normalizeKey(name)

  const person = db.query<{ name_key: string; display_name: string }, [string]>(
    'SELECT name_key, display_name FROM people WHERE name_key = ?'
  ).get(key)

  if (!person) return null

  const notes = db.query<{ text: string; created_at: string }, [string]>(
    'SELECT text, created_at FROM person_notes WHERE person_key = ? ORDER BY created_at ASC'
  ).all(key)

  return {
    nameKey: person.name_key,
    displayName: person.display_name,
    notes: notes.map(n => ({ text: n.text, date: n.created_at })),
  }
}

// ─── Migration from JSON ───────────────────────────────────────────────────────

/**
 * One-time migration: reads old notes.db.json and people.db.json and imports them
 * into the new SQLite database. Renames originals to .bak when done.
 * Safe to call on every boot — skips if no JSON files exist.
 */
export async function migrateFromJson(): Promise<void> {
  const notesPath  = `${import.meta.dir}/notes.db.json`
  const peoplePath = `${import.meta.dir}/people.db.json`

  // Migrate notes
  const notesFile = Bun.file(notesPath)
  if (await notesFile.exists()) {
    console.log('[store] Migrating notes.db.json → SQLite...')
    const oldNotes = await notesFile.json() as {
      id: string; text: string; tags: string[]; source?: string; createdAt: string
    }[]

    let count = 0
    for (const n of oldNotes) {
      const existing = db.query<{ id: string }, [string]>('SELECT id FROM notes WHERE id = ?').get(n.id)
      if (existing) continue

      await saveNote({
        id: n.id,
        text: n.text,
        tags: n.tags ?? [],
        source: (n.source as NoteEntry['source']) ?? 'capture',
        createdAt: n.createdAt,
      })
      count++
    }

    await Bun.write(`${notesPath}.bak`, await notesFile.text())
    await Bun.file(notesPath).delete?.()
    console.log(`[store] Migrated ${count} notes. Old file backed up.`)
  }

  // Migrate people
  const peopleFile = Bun.file(peoplePath)
  if (await peopleFile.exists()) {
    console.log('[store] Migrating people.db.json → SQLite...')
    const oldPeople = await peopleFile.json() as {
      nameKey: string; displayName: string; notes: { text: string; date: string }[]
    }[]

    for (const p of oldPeople) {
      for (const note of p.notes) {
        // Check if this person exists, insert via raw SQL to preserve original timestamps
        db.run(
          `INSERT INTO people (name_key, display_name, last_noted_at, note_count)
           VALUES (?, ?, ?, 0)
           ON CONFLICT(name_key) DO NOTHING`,
          [p.nameKey, p.displayName, note.date]
        )
        db.run(
          `UPDATE people SET last_noted_at = ?, note_count = note_count + 1
           WHERE name_key = ? AND last_noted_at <= ?`,
          [note.date, p.nameKey, note.date]
        )
        const existing = db.query<{ id: string }, [string, string]>(
          'SELECT id FROM person_notes WHERE person_key = ? AND created_at = ?'
        ).get(p.nameKey, note.date)

        if (!existing) {
          db.run(
            `INSERT INTO person_notes (id, person_key, text, created_at) VALUES (?, ?, ?, ?)`,
            [crypto.randomUUID(), p.nameKey, note.text, note.date]
          )
        }
      }
    }

    await Bun.write(`${peoplePath}.bak`, await peopleFile.text())
    console.log(`[store] Migrated ${oldPeople.length} people. Old file backed up.`)
  }
}
