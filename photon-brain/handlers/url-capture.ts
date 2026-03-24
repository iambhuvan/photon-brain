import type { IMessageSDK } from '@photon-ai/imessage-kit'
import { saveNote } from '../memory/store.ts'
// @ts-ignore — no types
import { Readability } from '@mozilla/readability'
import { JSDOM } from 'jsdom'

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

/** Extract all URLs from text — returns first valid http/https URL found */
export function extractURL(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s]+/)
  return match?.[0] ?? null
}

/** True if the message is mostly just a URL (< 50 chars of other text) */
export function isURLMessage(text: string): boolean {
  const url = extractURL(text)
  if (!url) return false
  const rest = text.replace(url, '').trim()
  return rest.length < 50
}

async function fetchPage(url: string): Promise<{ html: string; finalUrl: string } | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(15_000),
      redirect: 'follow',
    })
    if (!res.ok) return null
    return { html: await res.text(), finalUrl: res.url }
  } catch {
    return null
  }
}

async function summarizeWithHaiku(title: string, content: string): Promise<string> {
  const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
  const HAIKU = 'anthropic/claude-haiku-4-5'

  const res = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://github.com/photon-hq/imessage-kit',
      'X-Title': 'photon-brain',
    },
    body: JSON.stringify({
      model: HAIKU,
      max_tokens: 200,
      messages: [
        {
          role: 'system',
          content: 'Summarize this article in 2-3 sentences. Be direct, no preamble.',
        },
        {
          role: 'user',
          content: `Title: ${title}\n\nContent:\n${content.slice(0, 3000)}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(20_000),
  })

  if (!res.ok) throw new Error(`Haiku API ${res.status}`)
  const data = await res.json() as { choices: { message: { content: string } }[] }
  return data.choices[0]?.message?.content?.trim() ?? ''
}

export async function handleURLCapture(
  url: string,
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  const page = await fetchPage(url)

  if (!page) {
    // Save URL as-is if we can't fetch it
    await saveNote({
      id: crypto.randomUUID(),
      text: url,
      tags: ['url'],
      source: 'url',
      createdAt: new Date().toISOString(),
    })
    await sdk.send(sender, "Couldn't read that page — saved the URL as-is.")
    return
  }

  const dom = new JSDOM(page.html, { url: page.finalUrl })
  const reader = new Readability(dom.window.document)
  const article = reader.parse()

  if (!article?.textContent?.trim()) {
    await saveNote({
      id: crypto.randomUUID(),
      text: url,
      tags: ['url'],
      source: 'url',
      createdAt: new Date().toISOString(),
    })
    await sdk.send(sender, "Couldn't read that page — saved the URL as-is.")
    return
  }

  let summary: string
  try {
    summary = await summarizeWithHaiku(article.title ?? '', article.textContent)
  } catch {
    // Fallback: just use the first 300 chars of article text
    summary = article.textContent.trim().slice(0, 300)
  }

  const noteText = `${summary}\n\nSource: ${url}`
  const title = article.title ?? url

  await saveNote({
    id: crypto.randomUUID(),
    text: noteText,
    tags: ['url'],
    source: 'url',
    createdAt: new Date().toISOString(),
  })

  await sdk.send(sender, `Saved summary of "${title.slice(0, 60)}${title.length > 60 ? '…' : ''}"`)
}
