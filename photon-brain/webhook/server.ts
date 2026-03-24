/**
 * photon-brain Webhook Server
 *
 * Lightweight HTTP server running alongside the iMessage watcher.
 * Allows browser extensions, shell hooks, and other tools to push
 * captures into the memory store without iMessage.
 *
 * Base URL: http://localhost:7842
 * Auth:     X-Photon-Secret: <PHOTON_WEBHOOK_SECRET from .env>
 *
 * Routes:
 *   POST /capture  { text, tags? }
 *   POST /person   { name, note }
 *   GET  /search?q=<query>
 *   GET  /recent?hours=<n>
 */

import { saveNote, searchNotes, getRecentNotes, upsertPerson } from '../memory/store.ts'

const PORT = 7842
const SECRET = process.env.PHOTON_WEBHOOK_SECRET ?? ''

// ── Auth middleware ──────────────────────────────────────────────────────────

function authorized(req: Request): boolean {
  if (!SECRET) return true  // no secret set → open (dev mode)
  return req.headers.get('X-Photon-Secret') === SECRET
}

function unauthorized(): Response {
  return new Response(JSON.stringify({ error: 'Unauthorized' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  })
}

function badRequest(msg: string): Response {
  return new Response(JSON.stringify({ error: msg }), {
    status: 400,
    headers: { 'Content-Type': 'application/json' },
  })
}

function ok(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

// ── Route handlers ───────────────────────────────────────────────────────────

async function handleCapture(req: Request): Promise<Response> {
  if (!authorized(req)) return unauthorized()

  let body: { text?: string; tags?: string[] }
  try { body = await req.json() } catch { return badRequest('Invalid JSON') }

  if (!body.text?.trim()) return badRequest('text is required')

  await saveNote({
    id: crypto.randomUUID(),
    text: body.text.trim(),
    tags: body.tags ?? [],
    source: 'webhook',
    createdAt: new Date().toISOString(),
  })

  return ok({ saved: true, text: body.text.trim() })
}

async function handlePerson(req: Request): Promise<Response> {
  if (!authorized(req)) return unauthorized()

  let body: { name?: string; note?: string }
  try { body = await req.json() } catch { return badRequest('Invalid JSON') }

  if (!body.name?.trim()) return badRequest('name is required')
  if (!body.note?.trim()) return badRequest('note is required')

  await upsertPerson(body.name.trim(), body.note.trim())

  return ok({ saved: true, name: body.name.trim() })
}

async function handleSearch(req: Request): Promise<Response> {
  if (!authorized(req)) return unauthorized()

  const url = new URL(req.url)
  const q = url.searchParams.get('q')?.trim()
  if (!q) return badRequest('q is required')

  const results = await searchNotes(q, 10)
  return ok({ results: results.map(n => ({ id: n.id, text: n.text, tags: n.tags, createdAt: n.createdAt })) })
}

function handleRecent(req: Request): Response {
  if (!authorized(req)) return unauthorized()

  const url = new URL(req.url)
  const hours = parseInt(url.searchParams.get('hours') ?? '24', 10)
  if (isNaN(hours) || hours < 1) return badRequest('hours must be a positive integer')

  const notes = getRecentNotes(hours)
  return ok({ notes: notes.map(n => ({ id: n.id, text: n.text, tags: n.tags, createdAt: n.createdAt })) })
}

// ── Router ───────────────────────────────────────────────────────────────────

async function router(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const method = req.method.toUpperCase()
  const path = url.pathname

  if (method === 'POST' && path === '/capture') return handleCapture(req)
  if (method === 'POST' && path === '/person')  return handlePerson(req)
  if (method === 'GET'  && path === '/search')  return handleSearch(req)
  if (method === 'GET'  && path === '/recent')  return handleRecent(req)

  if (method === 'GET' && path === '/health') {
    return ok({ ok: true, service: 'photon-brain', port: PORT })
  }

  return new Response(JSON.stringify({ error: 'Not found' }), {
    status: 404,
    headers: { 'Content-Type': 'application/json' },
  })
}

// ── Server ───────────────────────────────────────────────────────────────────

let webhookServer: ReturnType<typeof Bun.serve> | null = null

export function startWebhookServer(): void {
  webhookServer = Bun.serve({
    port: PORT,
    fetch: router,
    error(err) {
      console.error('[Webhook] Unhandled error:', err.message)
      return new Response('Internal server error', { status: 500 })
    },
  })
  console.log(`[Webhook] Listening on http://localhost:${PORT}`)
}

export function stopWebhookServer(): void {
  webhookServer?.stop()
  webhookServer = null
}
