import type { IMessageSDK, Attachment } from '@photon-ai/imessage-kit'
import { attachmentExists, readAttachment } from '@photon-ai/imessage-kit'
import { saveNote } from '../memory/store.ts'
import { join } from 'node:path'
import { mkdirSync, unlinkSync } from 'node:fs'

const QUESTION_PATTERNS = /^(what|why|how|explain|describe|summarize|tell me|can you|who|where|when|is there|does|do)\b/i

async function answerFromOCR(question: string, ocrText: string): Promise<string> {
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'anthropic/claude-haiku-4-5',
      max_tokens: 300,
      messages: [
        { role: 'system', content: 'Answer the user\'s question based on the text extracted from their image. Be concise and direct.' },
        { role: 'user', content: `Image text:\n${ocrText}\n\nQuestion: ${question}` },
      ],
    }),
    signal: AbortSignal.timeout(20_000),
  })
  const data = await res.json() as { choices: { message: { content: string } }[] }
  return data.choices[0]?.message?.content?.trim() ?? 'Could not answer from image.'
}

// Path to the Swift OCR script (Vision framework, zero dependencies)
const OCR_SCRIPT = join(import.meta.dir, '../scripts/ocr.swift')

async function runOCR(imagePath: string): Promise<string> {
  const result = await Bun.$`swift ${OCR_SCRIPT} ${imagePath}`.quiet()
  return result.stdout.toString().trim()
}

export async function handleOCRCapture(
  attachment: Attachment,
  extraText: string | null,
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  if (!(await attachmentExists(attachment))) {
    await sdk.send(sender, "Attachment isn't on disk yet — try again in a moment.")
    return
  }

  // Write to temp file (Swift needs a path, not a Buffer)
  const tmpDir = '/tmp/photon-ocr'
  mkdirSync(tmpDir, { recursive: true })
  const ext = attachment.filename.split('.').pop() ?? 'jpg'
  const tmpPath = `${tmpDir}/${crypto.randomUUID()}.${ext}`

  try {
    const buf = await readAttachment(attachment)
    await Bun.write(tmpPath, buf)

    const ocrText = await runOCR(tmpPath)

    if (!ocrText) {
      await sdk.send(sender, "I couldn't find any text in that image.")
      return
    }

    const fullText = extraText
      ? `${extraText}\n\n[Image text]\n${ocrText}`
      : ocrText

    await saveNote({
      id: crypto.randomUUID(),
      text: fullText,
      tags: [],
      source: 'ocr',
      createdAt: new Date().toISOString(),
    })

    // If extraText is a question, answer it using the OCR'd content
    if (extraText && QUESTION_PATTERNS.test(extraText.trim())) {
      const answer = await answerFromOCR(extraText, ocrText)
      await sdk.send(sender, answer)
      return
    }

    const preview = ocrText.slice(0, 60) + (ocrText.length > 60 ? '…' : '')
    await sdk.send(sender, `Read the image — saved: "${preview}"`)
  } finally {
    try { unlinkSync(tmpPath) } catch {}
  }
}
