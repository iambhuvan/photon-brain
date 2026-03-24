import type { IMessageSDK } from '@photon-ai/imessage-kit'
import { db } from '../memory/db.ts'

// ─── Pending outcome collection ────────────────────────────────────────────────
// When we ask "how did that turn out?", we hold the decision ID for 24h.
// If the user replies within that window, we save their response as the outcome.

interface PendingOutcome {
  decisionId: string
  timer: Timer
}

export const pendingOutcomes = new Map<string, PendingOutcome>()  // sender → pending

// ─── Save decision ─────────────────────────────────────────────────────────────

export async function handleDecision(
  decisionText: string,
  expectedOutcome: string | undefined,
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  const now = new Date()
  const followup = new Date(now)
  followup.setDate(followup.getDate() + 30)

  db.run(
    `INSERT INTO decisions (id, text, expected_outcome, created_at, followup_at)
     VALUES (?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(),
      decisionText,
      expectedOutcome ?? null,
      now.toISOString(),
      followup.toISOString(),
    ]
  )

  await sdk.send(sender, `Logged as a decision. I'll check in on this in 30 days.`)
}

// ─── Follow-up check (called from digest scheduler) ───────────────────────────

export function getDueFollowups(): { id: string; text: string; createdAt: string }[] {
  const now = new Date().toISOString()
  return db.query<{ id: string; text: string; created_at: string }, [string]>(
    `SELECT id, text, created_at FROM decisions
     WHERE followup_at <= ? AND outcome IS NULL
     ORDER BY followup_at ASC LIMIT 3`
  ).all(now).map(r => ({ id: r.id, text: r.text, createdAt: r.created_at }))
}

export function recordDecisionOutcome(decisionId: string, outcome: string): void {
  db.run(`UPDATE decisions SET outcome = ? WHERE id = ?`, [outcome, decisionId])
}

// ─── Outcome collection ────────────────────────────────────────────────────────

/**
 * Called from agent.ts before intent classification.
 * If sender has a pending outcome request, save their reply.
 */
export async function checkPendingOutcome(
  text: string,
  sdk: IMessageSDK,
  sender: string
): Promise<boolean> {
  const pending = pendingOutcomes.get(sender)
  if (!pending) return false

  clearTimeout(pending.timer)
  pendingOutcomes.delete(sender)
  recordDecisionOutcome(pending.decisionId, text)
  await sdk.send(sender, `Got it — logged as the outcome. Good to know how it played out.`)
  return true
}

export function setPendingOutcome(sender: string, decisionId: string, sdk: IMessageSDK): void {
  // Cancel any existing pending
  const existing = pendingOutcomes.get(sender)
  if (existing) clearTimeout(existing.timer)

  const timer = setTimeout(() => {
    pendingOutcomes.delete(sender)
  }, 24 * 60 * 60 * 1000) // 24h window

  pendingOutcomes.set(sender, { decisionId, timer })
}
