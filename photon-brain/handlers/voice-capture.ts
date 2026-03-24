import type { IMessageSDK, Attachment } from '@photon-ai/imessage-kit'
import { attachmentExists, readAttachment } from '@photon-ai/imessage-kit'
import { saveNote } from '../memory/store.ts'
import { mkdirSync, unlinkSync } from 'node:fs'

// nodejs-whisper: wraps whisper.cpp, runs fully locally
// Model tiny.en: ~75MB, downloads once on first use, ~3-5s per minute of audio on M-series
// @ts-ignore — CJS default export
import { nodewhisper } from 'nodejs-whisper'

export async function handleVoiceCapture(
  attachment: Attachment,
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  if (!(await attachmentExists(attachment))) {
    await sdk.send(sender, "Audio file isn't on disk yet — try again in a moment.")
    return
  }

  const tmpDir = '/tmp/photon-voice'
  mkdirSync(tmpDir, { recursive: true })

  // Keep the original extension — whisper handles m4a/mp3/wav via ffmpeg
  const ext = attachment.filename.split('.').pop() ?? 'm4a'
  const tmpPath = `${tmpDir}/${crypto.randomUUID()}.${ext}`

  try {
    const buf = await readAttachment(attachment)
    await Bun.write(tmpPath, buf)

    await sdk.send(sender, 'Transcribing...')

    const transcript: string = await nodewhisper(tmpPath, {
      modelName: 'tiny.en',
      autoDownloadModelName: 'tiny.en',   // downloads once if missing
      removeWavFileAfterTranscription: true,
      withCuda: false,
      logger: { debug: () => {}, error: console.error },
      whisperOptions: {
        outputInText: true,
        outputInVtt: false,
        outputInSrt: false,
        translateToEnglish: false,
        wordTimestamps: false,
        timestamps_length: 20,
      },
    })

    const text = transcript?.trim()
    if (!text) {
      await sdk.send(sender, "Couldn't make out what was said in that voice memo.")
      return
    }

    await saveNote({
      id: crypto.randomUUID(),
      text,
      tags: [],
      source: 'voice',
      createdAt: new Date().toISOString(),
    })

    // Show first sentence as confirmation
    const firstSentence = text.split(/[.!?]/)[0]?.trim() ?? text
    const preview = firstSentence.slice(0, 80)
    await sdk.send(sender, `Transcribed and saved: "${preview}${preview.length < firstSentence.length ? '…' : ''}"`)
  } catch (err) {
    console.error('[voice] Transcription error:', err)
    await sdk.send(sender, "Voice transcription failed. Try sending it again.")
  } finally {
    try { unlinkSync(tmpPath) } catch {}
  }
}
