import type { NoteEntry, PersonEntry } from './memory/store.ts'
import { GoogleAuth } from 'google-auth-library'

// ─── Backend selection ────────────────────────────────────────────────────────
// Use Vertex AI when GCP env vars are present, otherwise OpenRouter.

const USE_VERTEX = !!(
  process.env.GCP_PROJECT_ID &&
  process.env.GCP_REGION &&
  process.env.GOOGLE_APPLICATION_CREDENTIALS
)

// ─── OpenRouter config ────────────────────────────────────────────────────────

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
const API_KEY        = process.env.OPENROUTER_API_KEY ?? ''

// OpenRouter model IDs
const OR_HAIKU  = 'anthropic/claude-haiku-4-5'
const OR_SONNET = 'anthropic/claude-sonnet-4-5'

// ─── Vertex AI config ─────────────────────────────────────────────────────────

const GCP_PROJECT = process.env.GCP_PROJECT_ID ?? ''
const GCP_REGION  = process.env.GCP_REGION ?? 'us-east5'

// Vertex AI model IDs for Claude (Anthropic on Google Cloud)
const VA_HAIKU  = 'claude-3-5-haiku@20241022'
const VA_SONNET = 'claude-3-5-sonnet-v2@20241022'

// Logical model names — resolved to the right ID depending on backend
const HAIKU  = USE_VERTEX ? VA_HAIKU  : OR_HAIKU
const SONNET = USE_VERTEX ? VA_SONNET : OR_SONNET

// Lazy Vertex auth client
let _vertexAuth: GoogleAuth | null = null
function getVertexAuth(): GoogleAuth {
  if (!_vertexAuth) {
    _vertexAuth = new GoogleAuth({
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    })
  }
  return _vertexAuth
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

// ─── Vertex AI client ─────────────────────────────────────────────────────────

async function callClaudeVertex(model: string, messages: ChatMessage[], maxTokens: number): Promise<string> {
  const auth = getVertexAuth()
  const token = await auth.getAccessToken()
  if (!token) throw new Error('Failed to get Vertex AI access token')

  // Vertex AI expects system as a top-level field, not in messages
  const systemMsg = messages.find(m => m.role === 'system')
  const userMessages = messages.filter(m => m.role !== 'system')

  const url = `https://${GCP_REGION}-aiplatform.googleapis.com/v1/projects/${GCP_PROJECT}/locations/${GCP_REGION}/publishers/anthropic/models/${model}:rawPredict`

  const body: Record<string, unknown> = {
    anthropic_version: 'vertex-2023-10-16',
    messages: userMessages.map(m => ({ role: m.role, content: m.content })),
    max_tokens: maxTokens,
  }
  if (systemMsg) body.system = systemMsg.content

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  })

  if (!res.ok) {
    const err = await res.text()
    throw new Error(`Vertex AI ${res.status}: ${err}`)
  }

  const data = await res.json() as { content: { type: string; text: string }[] }
  return data.content?.find(c => c.type === 'text')?.text?.trim() ?? ''
}

// ─── OpenRouter client ────────────────────────────────────────────────────────

async function fetchWithRetry(url: string, init: RequestInit, retries = 2): Promise<Response> {
  for (let i = 0; i <= retries; i++) {
    try {
      return await fetch(url, init)
    } catch (err: any) {
      if (i === retries) throw err
      const isRetryable = err.code === 'ECONNRESET' || err.code === 'ECONNREFUSED' || err.name === 'TimeoutError'
      if (!isRetryable) throw err
      await new Promise(r => setTimeout(r, 1000 * (i + 1))) // 1s, 2s backoff
    }
  }
  throw new Error('fetchWithRetry exhausted')
}

async function callClaudeOpenRouter(model: string, messages: ChatMessage[], maxTokens: number): Promise<string> {
  const res = await fetchWithRetry(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://github.com/photon-hq/imessage-kit',
      'X-Title': 'photon-brain',
    },
    body: JSON.stringify({ model, messages, max_tokens: maxTokens }),
    signal: AbortSignal.timeout(20_000),
  })

  if (!res.ok) {
    const err = await res.text()
    throw new Error(`OpenRouter ${res.status}: ${err}`)
  }

  const data = await res.json() as { choices: { message: { content: string } }[] }
  return data.choices[0]?.message?.content?.trim() ?? ''
}

// ─── Unified call ─────────────────────────────────────────────────────────────

async function callClaude(model: string, messages: ChatMessage[], maxTokens = 500): Promise<string> {
  if (USE_VERTEX) {
    return callClaudeVertex(model, messages, maxTokens)
  }
  return callClaudeOpenRouter(model, messages, maxTokens)
}

if (USE_VERTEX) {
  console.log(`[Claude] Using Vertex AI (${GCP_REGION}) — project: ${GCP_PROJECT}`)
} else {
  console.log('[Claude] Using OpenRouter')
}

// ─── Retry wrapper ────────────────────────────────────────────────────────────

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2, delayMs = 1000): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn()
    } catch (err) {
      lastError = err
      if (attempt < maxRetries) {
        await new Promise(r => setTimeout(r, delayMs * (attempt + 1)))
      }
    }
  }
  throw lastError
}

// ─── Intent types ─────────────────────────────────────────────────────────────

export type Intent =
  | { type: 'capture';         tags: string[] }
  | { type: 'recall';          query: string }
  | { type: 'ask_anything';    topic: string }
  | { type: 'people_save';     personName: string; noteText: string }
  | { type: 'people_recall';   personName: string }
  | { type: 'digest' }
  | { type: 'decision';        decisionText: string; expectedOutcome?: string }
  | { type: 'action_complete'; searchText: string }
  | { type: 'set_reminder';    reminderText: string; timeExpression: string }
  | { type: 'help' }
  | { type: 'unknown' }

// ─── Intent classification ────────────────────────────────────────────────────

const CLASSIFY_SYSTEM = `You are an intent classifier for a personal memory agent.
Classify the user's message into exactly one intent and return ONLY valid JSON.

INTENTS:

1. capture — user is sharing a thought, idea, fact, quote, or URL to remember
   Examples: "just read that sleep consolidates memory", "idea: async standups"

2. recall — user wants to query their saved notes on a topic
   Examples: "what do I know about sleep?", "anything on productivity?", "tell me about stoicism"

3. people_save — user mentions meeting/talking with a named person and shares info about them
   Examples: "had lunch with Jake, he's pivoting to B2B", "coffee with Sara — she's launching a startup"

4. people_recall — user wants to recall what they know about a specific person
   Examples: "remind me about Jake", "Jake?", "what do you know about Sara"

5. digest — user wants a summary of recently captured notes
   Examples: "digest", "summary", "what did I capture today", "show me today's notes"

6. ask_anything — user wants to know their OWN VIEW or OPINION on a topic (not just facts)
   Examples: "what do I think about remote work?", "what's my view on hiring?", "where do I stand on this?"

7. decision — user has made a decision or commitment, often with a reason
   Examples: "decided to go with Postgres", "going with the agency over hiring", "I'm choosing to leave the job"

8. action_complete — user is marking a task done or asking if they did something
   Examples: "did I send Jake the deck?", "mark the Sara follow-up done", "I finished the report"

9. set_reminder — user wants to be reminded of something at a future time
   Examples: "remind me to call mum tonight", "remind me about the pitch in 2 hours", "don't let me forget the invoice"

10. help — user is asking what the agent can do
    Examples: "help", "commands", "what can you do"

11. unknown — none of the above apply

RESPONSE FORMAT — return ONLY this JSON, no other text:

capture:         {"type":"capture","tags":["tag1","tag2"]}
recall:          {"type":"recall","query":"the topic they asked about"}
ask_anything:    {"type":"ask_anything","topic":"what they want to know their view on"}
people_save:     {"type":"people_save","personName":"Full Name","noteText":"info about them"}
people_recall:   {"type":"people_recall","personName":"Full Name"}
digest:          {"type":"digest"}
decision:        {"type":"decision","decisionText":"what they decided","expectedOutcome":"what they expect (optional)"}
action_complete: {"type":"action_complete","searchText":"the task description to search for"}
set_reminder:    {"type":"set_reminder","reminderText":"what to remind about","timeExpression":"in 2 hours / at 5pm / tomorrow 9am"}
help:            {"type":"help"}
unknown:         {"type":"unknown"}

RULES:
- tags: 1-3 short lowercase words (e.g. "sleep", "health", "productivity")
- personName: use casing as written by user
- noteText: full context shared, minus the intro phrase ("had lunch with X,")
- When unsure between capture and unknown, prefer capture
- Return ONLY the JSON object, no markdown, no explanation`

export async function classifyIntent(text: string): Promise<Intent> {
  if (!text?.trim()) return { type: 'unknown' }

  return withRetry(async () => {
    const raw = await callClaude(HAIKU, [
      { role: 'system', content: CLASSIFY_SYSTEM },
      { role: 'user',   content: text },
    ], 200)

    try {
      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/, '').trim()
      const parsed = JSON.parse(cleaned) as Intent
      const valid = ['capture', 'recall', 'ask_anything', 'people_save', 'people_recall', 'digest', 'decision', 'action_complete', 'set_reminder', 'help', 'unknown']
      if (!valid.includes(parsed.type)) return { type: 'unknown' }
      return parsed
    } catch {
      return { type: 'unknown' }
    }
  })
}

// ─── Recall synthesis ─────────────────────────────────────────────────────────

export async function synthesizeRecall(query: string, notes: NoteEntry[]): Promise<string> {
  const context = notes
    .map((n, i) => `[${i + 1}] (${new Date(n.createdAt).toLocaleDateString()}) ${n.text}`)
    .join('\n')

  return withRetry(() => callClaude(SONNET, [
    {
      role: 'system',
      content: `You are a personal memory assistant. The user is asking about their own saved notes.
Synthesize the relevant notes into a concise, conversational answer (3-6 sentences max).
Speak directly. Don't say "according to your notes" — just answer naturally.
If notes are only loosely related, say so briefly.`,
    },
    {
      role: 'user',
      content: `Query: "${query}"\n\nRelevant notes:\n${context}`,
    },
  ], 500))
}

// ─── Person summary ───────────────────────────────────────────────────────────

export async function summarizePerson(entry: PersonEntry): Promise<string> {
  const notes = entry.notes
    .map(n => `- (${new Date(n.date).toLocaleDateString()}) ${n.text}`)
    .join('\n')

  return withRetry(() => callClaude(SONNET, [
    {
      role: 'system',
      content: `You are a personal memory assistant. Summarize what the user knows about a person from their notes.
Be conversational and concise (4-6 sentences). Mention dates where relevant.
Start with who the person is, then key facts, then most recent update.`,
    },
    {
      role: 'user',
      content: `Person: ${entry.displayName}\n\nNotes (oldest to newest):\n${notes}`,
    },
  ], 400))
}

// ─── Daily digest ─────────────────────────────────────────────────────────────

export async function generateDailyDigest(notes: NoteEntry[]): Promise<string | null> {
  if (notes.length === 0) return null

  const context = notes
    .map(n => `- [${n.tags.join(', ')}] ${n.text}`)
    .join('\n')

  return withRetry(() => callClaude(SONNET, [
    {
      role: 'system',
      content: `You are a personal memory assistant creating a morning digest.
Summarize the user's recent captures into 3-5 concise bullet points.
Group related items if there are natural clusters. Be direct — no fluff.
Start with "Here's what you captured recently:" then the bullets.`,
    },
    {
      role: 'user',
      content: `Recent captures:\n${context}`,
    },
  ], 400))
}

// ─── Action item extraction ───────────────────────────────────────────────────

export async function extractActionItems(text: string): Promise<string[]> {
  try {
    const raw = await callClaude(HAIKU, [
      {
        role: 'system',
        content: `Extract action items from this text. Return ONLY a JSON array of strings.
Examples: ["send Jake the deck", "follow up with Sara about pricing by Friday"]
If there are no action items, return []. No other text.`,
      },
      { role: 'user', content: text },
    ], 200)
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/, '').trim()
    const parsed = JSON.parse(cleaned)
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : []
  } catch {
    return []
  }
}

// ─── Contradiction check ──────────────────────────────────────────────────────

export async function checkContradiction(noteA: string, noteB: string): Promise<boolean> {
  try {
    const raw = await callClaude(HAIKU, [
      {
        role: 'system',
        content: 'Do these two statements directly contradict each other? Reply YES or NO only.',
      },
      { role: 'user', content: `Statement 1: ${noteA}\n\nStatement 2: ${noteB}` },
    ], 10)
    return raw.trim().toUpperCase().startsWith('YES')
  } catch {
    return false
  }
}

// ─── Smart compression ────────────────────────────────────────────────────────

export async function synthesizeNotesIntoMaster(topic: string, notes: NoteEntry[]): Promise<string> {
  const context = notes.map((n, i) => `[${i + 1}] ${n.text}`).join('\n\n')
  return withRetry(() => callClaude(SONNET, [
    {
      role: 'system',
      content: `You are synthesizing someone's personal notes on a topic into a single master note.
Write a comprehensive, first-person summary that captures all key insights, patterns, and conclusions.
Preserve specific details, dates, and facts. 4-8 paragraphs max.`,
    },
    { role: 'user', content: `Topic: ${topic}\n\nNotes:\n${context}` },
  ], 800))
}

// ─── Idea evolution ───────────────────────────────────────────────────────────

export async function generateEvolutionSummary(topic: string, notes: NoteEntry[]): Promise<string> {
  const sorted = [...notes].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const context = sorted.map(n =>
    `(${new Date(n.createdAt).toLocaleDateString()}) ${n.text}`
  ).join('\n\n')

  return withRetry(() => callClaude(SONNET, [
    {
      role: 'system',
      content: `Describe how someone's thinking on a topic has evolved over time based on their notes.
Be specific about what changed, what stayed consistent, and what new insights emerged. 3-5 sentences.`,
    },
    { role: 'user', content: `Topic: ${topic}\n\nNotes in chronological order:\n${context}` },
  ], 300))
}

// ─── Topic extraction (Phase 5) ───────────────────────────────────────────────

export async function extractTopic(text: string): Promise<string | null> {
  try {
    const raw = await callClaude(HAIKU, [
      {
        role: 'system',
        content: 'Extract the single main topic from this text. Reply with 1-3 words only, lowercase. No punctuation. If no clear topic, reply "none".',
      },
      { role: 'user', content: text },
    ], 20)
    const topic = raw.trim().toLowerCase()
    return topic === 'none' || topic === '' ? null : topic
  } catch {
    return null
  }
}

// ─── Ask anything — synthesise a position (Phase 6.5) ────────────────────────

export async function synthesizePosition(topic: string, notes: NoteEntry[]): Promise<string> {
  const sorted = [...notes].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const earliest = new Date(sorted[0].createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  const context = sorted.map(n =>
    `(${new Date(n.createdAt).toLocaleDateString()}) ${n.text}`
  ).join('\n\n')

  return withRetry(() => callClaude(SONNET, [
    {
      role: 'system',
      content: `You are synthesising someone's personal notes to describe their coherent view on a topic.
Write it as: "Based on [N] notes since [date], here's your view on [topic]: [position]"
Be specific, use their actual thinking, note how their view has evolved. 3-5 sentences.`,
    },
    {
      role: 'user',
      content: `Topic: ${topic}\nNotes (${notes.length} total, since ${earliest}):\n\n${context.slice(0, 4000)}`,
    },
  ], 400))
}

// ─── Weekly briefing narrative (Phase 6) ─────────────────────────────────────

export async function generateWeeklyBriefing(context: string): Promise<string> {
  return withRetry(() => callClaude(SONNET, [
    {
      role: 'system',
      content: `You are writing a personal weekly memo from someone's second brain to themselves.
Write 3-4 short paragraphs in a warm, direct tone — like a smart friend summarising their week back to them.
Cover: what they captured, who they connected with, what's still open. No bullet points — prose only.`,
    },
    { role: 'user', content: context },
  ], 500))
}

// ─── Mutable handle (for test injection) ─────────────────────────────────────

export const $claude = {
  classifyIntent,
}
