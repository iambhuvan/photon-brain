import type { IMessageSDK } from '@photon-ai/imessage-kit'
import { getRecentNotes, getOverdueActionItems, getTimeCapsuleNote } from '../memory/store.ts'
import { generateDailyDigest } from '../claude.ts'
import { getDueReviews, recordReview } from '../memory/spaced-repetition.ts'
import { getDueFollowups, setPendingOutcome } from './decision.ts'

// ─── Pending review state ─────────────────────────────────────────────────────
// When digest surfaces a spaced-repetition card, we hold the note ID.
// User replies 'keep' or 'done' within 5 minutes.

interface PendingReview {
  noteId: string
  timer: Timer
}

export const pendingReviews = new Map<string, PendingReview>()  // sender → pending

export function setPendingReview(sender: string, noteId: string): void {
  const existing = pendingReviews.get(sender)
  if (existing) clearTimeout(existing.timer)

  const timer = setTimeout(() => {
    pendingReviews.delete(sender)
  }, 5 * 60 * 1000) // 5 minute window

  pendingReviews.set(sender, { noteId, timer })
}

/**
 * Called from agent.ts before intent classification.
 * Returns true if the message was a review response ('keep' or 'done').
 */
export async function checkPendingReview(
  text: string,
  sdk: IMessageSDK,
  sender: string
): Promise<boolean> {
  const pending = pendingReviews.get(sender)
  if (!pending) return false

  const lower = text.trim().toLowerCase()
  if (lower !== 'keep' && lower !== 'done') return false

  clearTimeout(pending.timer)
  pendingReviews.delete(sender)
  recordReview(pending.noteId, lower as 'keep' | 'done')

  const msg = lower === 'done'
    ? "Marked as solid — you'll see it again in a few weeks."
    : "Keeping it fresh — see you in about a week."
  await sdk.send(sender, msg)
  return true
}

// ─── Main digest handler ───────────────────────────────────────────────────────

export async function handleDigest(
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  const notes = getRecentNotes(24)

  // ── Action items: surface overdue ones first ────────────────────────────────
  const overdue = getOverdueActionItems()
  if (overdue.length > 0) {
    const lines = overdue.map(a => {
      const daysAgo = Math.round((Date.now() - new Date(a.createdAt).getTime()) / (1000 * 60 * 60 * 24))
      return `• ${a.text}${daysAgo > 1 ? ` (${daysAgo} days ago)` : ''}`
    }).join('\n')
    await sdk.send(sender, `⚡ Still pending:\n${lines}`)
  }

  // ── Time capsule (6.3) — show a note from exactly a year ago ──────────────
  const capsule = getTimeCapsuleNote()
  if (capsule) {
    const snippet = capsule.text.slice(0, 160) + (capsule.text.length > 160 ? '…' : '')
    await sdk.send(sender, `📅 One year ago today:\n"${snippet}"`)
  }

  // ── Main digest ────────────────────────────────────────────────────────────
  if (notes.length === 0) {
    await sdk.send(sender, "Nothing captured in the last 24 hours. Start texting me things to remember!")
  } else {
    const digest = await generateDailyDigest(notes)
    if (digest) await sdk.send(sender, digest)
  }

  // ── Decision follow-ups ───────────────────────────────────────────────────
  const followups = getDueFollowups()
  for (const decision of followups) {
    const when = new Date(decision.createdAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
    await sdk.send(sender, `30 days ago you decided: "${decision.text}" (${when})\n\nHow did that turn out? Reply with what happened.`)
    setPendingOutcome(sender, decision.id, sdk)
    break // surface one at a time
  }

  // ── Spaced repetition review queue ────────────────────────────────────────
  const reviews = getDueReviews(2)
  if (reviews.length > 0) {
    const note = reviews[0]
    const when = new Date(note.createdAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
    const snippet = note.text.slice(0, 150) + (note.text.length > 150 ? '…' : '')
    await sdk.send(
      sender,
      `Worth revisiting (saved ${when}):\n"${snippet}"\n\nReply 'keep' to push this out, 'done' if you know it well.`
    )
    setPendingReview(sender, note.id)
  }
}
