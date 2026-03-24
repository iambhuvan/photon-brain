import { type IMessageSDK, type Message, IMessageError, isImageAttachment, isAudioAttachment } from '@photon-ai/imessage-kit'
import { $claude } from './claude.ts'
import { handleCapture } from './handlers/capture.ts'
import { handleRecall } from './handlers/recall.ts'
import { handlePeopleSave, handlePeopleRecall } from './handlers/people.ts'
import { handleDigest } from './handlers/digest.ts'
import { handleHashtagCapture } from './handlers/hashtag-capture.ts'
import { handleOCRCapture } from './handlers/ocr-capture.ts'
import { handleVoiceCapture } from './handlers/voice-capture.ts'
import { handleURLCapture, extractURL, isURLMessage } from './handlers/url-capture.ts'
import { handleTerminal, checkPendingConfirmation, isSessionModeActive } from './handlers/terminal.ts'
import { handleDecision, checkPendingOutcome } from './handlers/decision.ts'
import { checkPendingReview } from './handlers/digest.ts'
import { handleSetReminder } from './handlers/set-reminder.ts'
import { handleAskAnything } from './handlers/ask-anything.ts'
import { searchActionItems, completeActionItem } from './memory/store.ts'

// ─── Help text ────────────────────────────────────────────────────────────────

const HELP_TEXT = `Here's what I can do:
• Text me anything → I'll remember it
• Add #tags to instantly file without AI
• Send a photo → I'll OCR and save the text
• Send a voice memo → I'll transcribe and save it
• Send a URL → I'll summarise the page
• "had [meeting] with [Name]..." → filed under them
• "remind me about [Name]" → everything I know
• "what do I know about [topic]?" → synthesized answer
• "digest" → what you captured today`

// ─── Main handler ─────────────────────────────────────────────────────────────

export async function handleMessage(msg: Message, sdk: IMessageSDK): Promise<void> {
  // Guard 1 — skip null/empty text unless there are attachments to process
  const hasAttachments = msg.attachments && msg.attachments.length > 0
  if (!msg.text?.trim() && !hasAttachments) return

  // Guard 2 — only respond to MY_PHONE_NUMBER
  if (msg.sender !== process.env.MY_PHONE_NUMBER) return

  // Guard 3 — skip reactions (tapbacks, hearts, thumbs etc.)
  if (msg.text?.match(/^(Loved|Liked|Disliked|Laughed at|Emphasized|Questioned) ".+"/)) return

  const sender = msg.sender
  const text = msg.text ?? ''

  try {
    // ── Terminal mode (highest priority — runs before everything) ──────────

    // 0a. Pending state checks (run before everything — user is replying to a prompt)
    if (await checkPendingConfirmation(text, sdk, sender)) return
    if (await checkPendingReview(text, sdk, sender)) return
    if (await checkPendingOutcome(text, sdk, sender)) return

    // 0b. $ prefix → terminal command
    if (text.startsWith('$')) {
      return await handleTerminal(text, sdk, sender)
    }

    // 0c. Session mode: treat every message as a terminal command
    if (isSessionModeActive()) {
      return await handleTerminal('$' + text, sdk, sender)
    }

    // ── Fast-path routing (no Claude call — instant) ───────────────────────

    // 1. Hashtag: #tag explicit capture — zero AI cost, instant
    if (/#\w+/.test(text)) {
      return await handleHashtagCapture(text, sdk, sender)
    }

    // 1b. Explicit keyword fast-paths (skip Claude classification entirely)
    const t = text.trim().toLowerCase()
    if (t === 'hi' || t === 'hello' || t === 'hey') {
      return await sdk.send(sender, "Hey! What's on your mind?")
    }
    if (t === 'help' || t === 'what can you do' || t === 'commands' || t === 'what all can i do here' || t === 'what all can i do') {
      return await sdk.send(sender, HELP_TEXT)
    }
    if (t === 'digest' || t === 'daily digest') {
      return await handleDigest(sdk, sender)
    }
    if (/^(search|find|recall|what do i know about)\s+.+/i.test(text)) {
      const query = text.replace(/^(search|find|recall|what do i know about)\s+/i, '').trim()
      return await handleRecall(query, sdk, sender)
    }
    if (/^remind me\b/i.test(text)) {
      // Fast reminder parse: "remind me in X [units] to/about [text]"
      const m = text.match(/remind me\s+(in\s+\d+\s+\w+|at\s+\S+)\s+(?:to|about)\s+(.+)/i)
      if (m) {
        return await handleSetReminder(m[2].trim(), m[1].trim(), sdk, sender)
      }
    }
    if (/^decide[:\s]/i.test(text) || /^should i\b/i.test(text)) {
      const topic = text.replace(/^(decide[:\s]+|should i\s+)/i, '').trim()
      return await handleDecision(topic, '', sdk, sender)
    }
    if (/^(who is|recall|tell me about)\s+/i.test(text)) {
      const name = text.replace(/^(who is|recall|tell me about)\s+/i, '').trim()
      return await handlePeopleRecall(name, sdk, sender)
    }
    if (/^(met|had .* with|talked to|spoke with|spoke to|call with)\s+/i.test(text)) {
      // Let Claude handle people_save — needs name + note extraction
    }
    if (/^(flashcard|card)[:\s]/i.test(text) && text.includes('|')) {
      // Handled by Claude classify → capture
    }
    if (/^review cards?$/i.test(text)) {
      return await handleDigest(sdk, sender)
    }
    if (/^note[:\s]/i.test(text) || /^remember (that\s+)?/i.test(text)) {
      const note = text.replace(/^(note[:\s]+|remember (that\s+)?)/i, '').trim()
      return await handleCapture(note, [], sdk, sender)
    }

    // 2. Forwarded message detection
    const forwardMatch = text.match(/^(?:Forwarded message from ([^:]+):|([^:]+):\s)(.+)/s)
    if (forwardMatch) {
      const content = forwardMatch[3].trim()
      await handleCapture(content, [], sdk, sender)
      return
    }

    // 3. Attachments: image → OCR, audio → voice transcription
    if (msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        if (isImageAttachment(att)) {
          return await handleOCRCapture(att, text || null, sdk, sender)
        }
        if (isAudioAttachment(att)) {
          return await handleVoiceCapture(att, sdk, sender)
        }
      }
    }

    // 4. URL-only message → fetch, summarise, save
    if (isURLMessage(text)) {
      const url = extractURL(text)!
      return await handleURLCapture(url, sdk, sender)
    }

    // ── Claude intent classification ───────────────────────────────────────

    const intent = await $claude.classifyIntent(text)

    switch (intent.type) {
      case 'capture':
        await handleCapture(text, intent.tags, sdk, sender)
        break

      case 'recall':
        await handleRecall(intent.query, sdk, sender)
        break

      case 'people_save':
        await handlePeopleSave(intent.personName, intent.noteText, sdk, sender)
        break

      case 'people_recall':
        await handlePeopleRecall(intent.personName, sdk, sender)
        break

      case 'digest':
        await handleDigest(sdk, sender)
        break

      case 'ask_anything':
        await handleAskAnything(intent.topic, sdk, sender)
        break

      case 'set_reminder':
        await handleSetReminder(intent.reminderText, intent.timeExpression, sdk, sender)
        break

      case 'decision':
        await handleDecision(intent.decisionText, intent.expectedOutcome, sdk, sender)
        break

      case 'action_complete': {
        const matches = searchActionItems(intent.searchText)
        if (matches.length === 0) {
          await sdk.send(sender, "Couldn't find a matching action item.")
        } else {
          completeActionItem(matches[0].id)
          await sdk.send(sender, `Marked done: "${matches[0].text}"`)
        }
        break
      }

      case 'help':
      case 'unknown':
        await sdk.send(sender, HELP_TEXT)
        break
    }
  } catch (err) {
    // Send errors — don't reply (would create an infinite loop)
    if (err instanceof IMessageError && err.is('SEND')) {
      console.error('[agent] Send failed:', err.message)
      return
    }
    // All other errors — notify user and log
    console.error('[agent] Error handling message:', err)
    try {
      await sdk.send(sender, 'Something went wrong. Try again.')
    } catch {
      // If even the error reply fails, just log and move on
      console.error('[agent] Failed to send error reply')
    }
  }
}
