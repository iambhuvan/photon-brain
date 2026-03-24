import type { IMessageSDK } from '@photon-ai/imessage-kit'
import { searchNotes } from '../memory/store.ts'
import { synthesizeRecall } from '../claude.ts'

export async function handleRecall(
  query: string,
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  const candidates = await searchNotes(query, 10)

  if (candidates.length === 0) {
    await sdk.send(sender, "Nothing on that yet. Tell me more and I'll remember it.")
    return
  }

  const answer = await synthesizeRecall(query, candidates)

  // ── Idea evolution: if notes span 3+ months, surface the depth ────────────
  const evolutionNote = getEvolutionNote(candidates)
  const fullReply = evolutionNote ? `${answer}\n\n${evolutionNote}` : answer

  await sdk.send(sender, fullReply)
}

function getEvolutionNote(notes: { createdAt: string }[]): string | null {
  if (notes.length < 3) return null

  const dates = notes.map(n => new Date(n.createdAt).getTime()).sort((a, b) => a - b)
  const oldest = new Date(dates[0])
  const newest = new Date(dates[dates.length - 1])

  // Count distinct months
  const months = new Set(notes.map(n => {
    const d = new Date(n.createdAt)
    return `${d.getFullYear()}-${d.getMonth()}`
  }))

  if (months.size < 3) return null

  const earliestStr = oldest.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  return `You've been thinking about this since ${earliestStr} — ${notes.length} notes across ${months.size} months.`
}
