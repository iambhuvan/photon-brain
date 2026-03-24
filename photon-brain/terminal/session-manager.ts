import { join } from 'node:path'
import { existsSync } from 'node:fs'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface BackgroundProcess {
  pid: number
  proc: ReturnType<typeof Bun.spawn>
  buffer: string[]   // circular, last 100 lines
  startedAt: string
  command: string
}

export interface Session {
  name: string
  cwd: string
  env: Record<string, string>
  backgroundProcess: BackgroundProcess | null
  createdAt: string
  lastUsedAt: string
}

// ─── State ────────────────────────────────────────────────────────────────────

const SESSIONS_PATH = join(import.meta.dir, '../terminal-sessions.json')
const SHORTCUTS_PATH = join(import.meta.dir, '../terminal-shortcuts.json')
const SESSION_MODE_PATH = join(import.meta.dir, '../terminal-mode.json')

const sessions = new Map<string, Session>()
let shortcuts: Record<string, string> = {}
let sessionModeActive = false

// ─── Init ─────────────────────────────────────────────────────────────────────

export function initSessionManager(): void {
  // Always ensure "main" session exists
  sessions.set('main', makeSession('main'))

  // Restore persisted sessions (cwd + env only — processes don't survive restart)
  if (existsSync(SESSIONS_PATH)) {
    try {
      const saved = JSON.parse(Bun.file(SESSIONS_PATH).text() as unknown as string) as Record<string, Omit<Session, 'backgroundProcess'>>
      for (const [name, s] of Object.entries(saved)) {
        sessions.set(name, {
          ...s,
          cwd: existsSync(s.cwd) ? s.cwd : (process.env.HOME ?? '/'),
          backgroundProcess: null,
        })
      }
    } catch { /* ignore corrupt state */ }
  }

  // Restore shortcuts
  if (existsSync(SHORTCUTS_PATH)) {
    try {
      shortcuts = JSON.parse(Bun.file(SHORTCUTS_PATH).text() as unknown as string)
    } catch {}
  }

  // Restore session mode flag
  if (existsSync(SESSION_MODE_PATH)) {
    try {
      const state = JSON.parse(Bun.file(SESSION_MODE_PATH).text() as unknown as string)
      sessionModeActive = state.active === true
    } catch {}
  }
}

function makeSession(name: string): Session {
  return {
    name,
    cwd: process.env.HOME ?? '/',
    env: {},
    backgroundProcess: null,
    createdAt: new Date().toISOString(),
    lastUsedAt: new Date().toISOString(),
  }
}

// ─── Session CRUD ─────────────────────────────────────────────────────────────

export function getSession(name: string): Session | undefined {
  return sessions.get(name)
}

export function getOrCreateMain(): Session {
  return sessions.get('main')!
}

export function openSession(name: string): Session {
  if (sessions.has(name)) return sessions.get(name)!
  const s = makeSession(name)
  sessions.set(name, s)
  persistSessions()
  return s
}

export function closeSession(name: string): boolean {
  if (name === 'main') return false  // main is permanent
  const s = sessions.get(name)
  if (!s) return false
  if (s.backgroundProcess) killBackground(s)
  sessions.delete(name)
  persistSessions()
  return true
}

export function touchSession(name: string): void {
  const s = sessions.get(name)
  if (s) s.lastUsedAt = new Date().toISOString()
}

export function listSessions(): Session[] {
  return [...sessions.values()].sort((a, b) => a.name.localeCompare(b.name))
}

// ─── Background process ───────────────────────────────────────────────────────

export function startBackground(session: Session, command: string): BackgroundProcess {
  const proc = Bun.spawn(['bash', '-c', command], {
    cwd: session.cwd,
    env: { ...process.env, ...session.env },
    stdout: 'pipe',
    stderr: 'pipe',
  })

  const bg: BackgroundProcess = {
    pid: proc.pid,
    proc,
    buffer: [],
    startedAt: new Date().toISOString(),
    command,
  }

  // Stream output into the circular buffer
  ;(async () => {
    const reader = proc.stdout.getReader()
    const dec = new TextDecoder()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const lines = dec.decode(value).split('\n')
      for (const line of lines) {
        if (!line) continue
        bg.buffer.push(line)
        if (bg.buffer.length > 100) bg.buffer.shift()
      }
    }
  })().catch(() => {})

  session.backgroundProcess = bg
  return bg
}

export function killBackground(session: Session): void {
  if (!session.backgroundProcess) return
  try { session.backgroundProcess.proc.kill() } catch {}
  session.backgroundProcess = null
}

// ─── Shortcuts ────────────────────────────────────────────────────────────────

export function saveShortcut(name: string, command: string): void {
  shortcuts[name] = command
  Bun.write(SHORTCUTS_PATH, JSON.stringify(shortcuts, null, 2))
}

export function getShortcut(name: string): string | undefined {
  return shortcuts[name]
}

// ─── Session mode ─────────────────────────────────────────────────────────────

export function enableSessionMode(): void {
  sessionModeActive = true
  Bun.write(SESSION_MODE_PATH, JSON.stringify({ active: true }))
}

export function disableSessionMode(): void {
  sessionModeActive = false
  Bun.write(SESSION_MODE_PATH, JSON.stringify({ active: false }))
}

export function isSessionModeActive(): boolean {
  return sessionModeActive
}

// ─── Persistence ──────────────────────────────────────────────────────────────

export function persistSessions(): void {
  const data: Record<string, Omit<Session, 'backgroundProcess'>> = {}
  for (const [name, s] of sessions) {
    data[name] = {
      name: s.name,
      cwd: s.cwd,
      env: s.env,
      createdAt: s.createdAt,
      lastUsedAt: s.lastUsedAt,
    }
  }
  Bun.write(SESSIONS_PATH, JSON.stringify(data, null, 2))
}
