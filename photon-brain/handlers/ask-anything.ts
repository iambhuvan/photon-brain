import type { IMessageSDK } from '@photon-ai/imessage-kit'
import { searchNotes, getNotesWithLinks } from '../memory/store.ts'
import { synthesizePosition } from '../claude.ts'

/**
 * "Ask anything" mode — synthesises the user's OWN VIEW on a topic
 * from all their notes + linked notes. Different from recall, which
 * just finds and summarises relevant notes. This builds a position statement.
 */
export async function handleAskAnything(
  topic: string,
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  // Get a broad set of notes — lower threshold, higher limit than recall
  const topNotes = await searchNotes(topic, 20, 0.20)

  if (topNotes.length === 0) {
    await sdk.send(sender, `You haven't written anything about ${topic} yet. Start capturing thoughts and I'll build a picture of your view.`)
    return
  }

  // Pull in linked notes to enrich the picture
  const topIds = topNotes.map(n => n.id)
  const allNotes = getNotesWithLinks(topic, topIds)
  const notes = allNotes.length > 0 ? allNotes : topNotes

  const position = await synthesizePosition(topic, notes)
  await sdk.send(sender, position)
}
