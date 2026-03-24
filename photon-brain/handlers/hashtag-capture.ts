import type { IMessageSDK } from '@photon-ai/imessage-kit'
import { saveNote } from '../memory/store.ts'

/**
 * Hashtag routing — instant capture with no AI cost.
 * Triggered when message contains #word tags.
 * User is explicitly filing something — skip Claude entirely.
 *
 * Example: "just finished the draft #writing #work"
 * → saves with tags ['writing', 'work'], zero latency, zero API call
 */
export async function handleHashtagCapture(
  text: string,
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  const tagMatches = [...text.matchAll(/#(\w+)/g)]
  const tags = tagMatches.map(m => m[1].toLowerCase())
  const cleanText = text.replace(/#\w+/g, '').replace(/\s+/g, ' ').trim()

  await saveNote({
    id: crypto.randomUUID(),
    text: cleanText || text, // fallback to full text if nothing left after stripping
    tags,
    source: 'capture',
    createdAt: new Date().toISOString(),
  })

  const tagList = tags.map(t => `#${t}`).join(' ')
  await sdk.send(sender, `Saved with ${tagList}.`)
}
