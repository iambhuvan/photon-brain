import type { IMessageSDK } from '@photon-ai/imessage-kit'
import { saveNote, searchNotes, saveNoteLink, saveActionItem, type NoteEntry } from '../memory/store.ts'
import { extractActionItems, checkContradiction } from '../claude.ts'
import { scheduleFirstReview } from '../memory/spaced-repetition.ts'

// Similarity threshold for our all-MiniLM-L6-v2 model:
// 0.35+ = meaningfully related, 0.40+ = close enough to check for contradiction
const LINK_THRESHOLD = 0.35
const CONTRADICTION_THRESHOLD = 0.40

export async function handleCapture(
  text: string,
  tags: string[],
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  const entry: NoteEntry = {
    id: crypto.randomUUID(),
    text,
    tags,
    source: 'capture',
    createdAt: new Date().toISOString(),
  }

  await saveNote(entry)

  // Schedule spaced repetition review (3 days from now)
  scheduleFirstReview(entry.id)

  // Base reply
  const reply = tags.length > 0
    ? `Got it. Filed under ${tags.map(t => `#${t}`).join(' ')}.`
    : 'Got it. Saved.'

  await sdk.send(sender, reply)

  // ── Post-save intelligence (non-blocking, fire-and-forget style) ────────────
  // Run in background so the user gets the fast "Got it" reply first.
  runPostSaveIntelligence(entry, sdk, sender).catch(err =>
    console.error('[capture] post-save error:', err)
  )
}

async function runPostSaveIntelligence(
  entry: NoteEntry,
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  // ── Auto-linking ────────────────────────────────────────────────────────────
  const similar = await searchNotes(entry.text, 5, LINK_THRESHOLD)
  const others = similar.filter(n => n.id !== entry.id)

  if (others.length > 0) {
    const top = others[0]
    saveNoteLink(entry.id, top.id, 0) // similarity stored in search result scoring

    const when = new Date(top.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    const snippet = top.text.slice(0, 80) + (top.text.length > 80 ? '…' : '')
    await sdk.send(sender, `Connects to something from ${when}: "${snippet}"`)

    // ── Contradiction detection ───────────────────────────────────────────────
    // Only run if similarity is high enough (same topic, possibly opposite view)
    const topSimilar = await searchNotes(entry.text, 3, CONTRADICTION_THRESHOLD)
    const closeOthers = topSimilar.filter(n => n.id !== entry.id)

    for (const candidate of closeOthers) {
      const isContradiction = await checkContradiction(entry.text, candidate.text)
      if (isContradiction) {
        const when2 = new Date(candidate.createdAt).toLocaleDateString('en-US', { month: 'long' })
        const snippet2 = candidate.text.slice(0, 100) + (candidate.text.length > 100 ? '…' : '')
        await sdk.send(
          sender,
          `Interesting — this seems to conflict with something from ${when2}: "${snippet2}"\n\nWorth thinking about?`
        )
        break // only surface one contradiction
      }
    }
  }

  // ── Action item extraction ───────────────────────────────────────────────────
  const actions = await extractActionItems(entry.text)
  for (const action of actions) {
    saveActionItem(action, entry.id)
  }
  // Don't tell user about action items on capture — surface in digest when overdue
}
