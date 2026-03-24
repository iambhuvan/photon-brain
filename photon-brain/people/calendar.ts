import { readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
// @ts-ignore — node-ical CJS module
import ical from 'node-ical'

export interface CalendarEvent {
  summary: string
  start: Date
  end: Date
  attendees: string[]
}

// ─── Find calendar ICS files ──────────────────────────────────────────────────

function findCalendarFiles(): string[] {
  const calDir = join(process.env.HOME ?? '/', 'Library/Calendars')
  if (!existsSync(calDir)) return []

  const files: string[] = []

  try {
    const entries = readdirSync(calDir, { recursive: true }) as string[]
    for (const entry of entries) {
      if (entry.endsWith('.ics')) {
        files.push(join(calDir, entry))
      }
    }
  } catch { /* no access */ }

  return files
}

// ─── Parse ICS and get today's events ────────────────────────────────────────

export async function getTodayEvents(withinHours = 4): Promise<CalendarEvent[]> {
  const files = findCalendarFiles()
  if (files.length === 0) return []

  const now = new Date()
  const cutoff = new Date(now.getTime() + withinHours * 60 * 60 * 1000)
  const events: CalendarEvent[] = []

  for (const file of files) {
    try {
      const data = await ical.async.parseFile(file) as Record<string, any>

      for (const event of Object.values(data)) {
        if (event.type !== 'VEVENT') continue

        const start = event.start instanceof Date ? event.start : new Date(event.start)
        const end = event.end instanceof Date ? event.end : new Date(event.end)

        // Only events starting in the next `withinHours`
        if (start < now || start > cutoff) continue

        const summary = event.summary?.toString() ?? '(no title)'

        // Extract attendee names from ATTENDEE fields
        const attendees: string[] = []
        const attendeeRaw = event.attendee
        const rawList = Array.isArray(attendeeRaw) ? attendeeRaw : attendeeRaw ? [attendeeRaw] : []

        for (const att of rawList) {
          const cn = att?.params?.CN ?? att?.val ?? ''
          const name = cn.replace(/^mailto:/i, '').split('@')[0].replace(/[._]/g, ' ')
          if (name) attendees.push(name.trim())
        }

        events.push({ summary, start, end, attendees })
      }
    } catch { /* skip unreadable files */ }
  }

  return events.sort((a, b) => a.start.getTime() - b.start.getTime())
}
