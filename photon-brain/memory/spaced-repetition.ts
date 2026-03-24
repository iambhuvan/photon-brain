import { db } from './db.ts'

// ─── Simplified FSRS schedule ──────────────────────────────────────────────────
// Intervals (days) by review count:
//   0 → first review in 3 days
//   1 → 7 days
//   2 → 16 days
//   3+ → previous interval × stability multiplier
//
// "keep" (still learning) → multiplier 1.3
// "done" (confident)      → multiplier 2.5

const INITIAL_INTERVALS = [3, 7, 16]
const MULTIPLIER_KEEP = 1.3
const MULTIPLIER_DONE = 2.5

function daysFromNow(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return d.toISOString()
}

/** Set next_review = 3 days from now when a note is first saved. */
export function scheduleFirstReview(noteId: string): void {
  db.run(
    `UPDATE notes SET next_review = ?, review_count = 0 WHERE id = ?`,
    [daysFromNow(3), noteId]
  )
}

/** Called when user replies 'keep' or 'done' to a review prompt. */
export function recordReview(noteId: string, rating: 'keep' | 'done'): void {
  const row = db.query<{ review_count: number; next_review: string | null; last_reviewed: string | null }, [string]>(
    `SELECT review_count, next_review, last_reviewed FROM notes WHERE id = ?`
  ).get(noteId)

  if (!row) return

  const count = row.review_count
  const now = new Date().toISOString()

  let nextDays: number
  if (count < INITIAL_INTERVALS.length) {
    // Still in initial ramp — use fixed intervals
    const baseInterval = INITIAL_INTERVALS[count] ?? 16
    nextDays = rating === 'done'
      ? baseInterval * MULTIPLIER_DONE
      : baseInterval * MULTIPLIER_KEEP
  } else {
    // Compute last interval from last_reviewed → next_review
    const lastReviewDate = row.last_reviewed ? new Date(row.last_reviewed) : new Date()
    const nextReviewDate = row.next_review ? new Date(row.next_review) : new Date()
    const lastInterval = Math.max(1, Math.round(
      (nextReviewDate.getTime() - lastReviewDate.getTime()) / (1000 * 60 * 60 * 24)
    ))
    nextDays = Math.round(lastInterval * (rating === 'done' ? MULTIPLIER_DONE : MULTIPLIER_KEEP))
  }

  db.run(
    `UPDATE notes SET last_reviewed = ?, next_review = ?, review_count = review_count + 1 WHERE id = ?`,
    [now, daysFromNow(nextDays), noteId]
  )
}

/** Get up to `limit` notes whose next_review is due (≤ now). */
export function getDueReviews(limit = 2): { id: string; text: string; createdAt: string }[] {
  const now = new Date().toISOString()
  return db.query<{ id: string; text: string; created_at: string }, [string, number]>(
    `SELECT id, text, created_at FROM notes
     WHERE next_review <= ? AND archived = 0
     ORDER BY next_review ASC LIMIT ?`
  ).all(now, limit).map(r => ({ id: r.id, text: r.text, createdAt: r.created_at }))
}
