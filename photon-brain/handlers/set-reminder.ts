import type { IMessageSDK } from '@photon-ai/imessage-kit'
import { Reminders } from '@photon-ai/imessage-kit'

// ─── Reminders singleton ──────────────────────────────────────────────────────
// Initialised once from index.ts after the SDK is ready.

let _reminders: Reminders | null = null

export function initReminders(sdk: IMessageSDK): void {
  _reminders = new Reminders(sdk)
}

export function destroyReminders(): void {
  _reminders?.destroy()
  _reminders = null
}

// ─── Handler ──────────────────────────────────────────────────────────────────

export async function handleSetReminder(
  reminderText: string,
  timeExpression: string,
  sdk: IMessageSDK,
  sender: string
): Promise<void> {
  if (!_reminders) {
    await sdk.send(sender, 'Reminder system not initialised. Restart photon-brain.')
    return
  }

  try {
    // Determine whether to use .in() or .at() based on the expression
    // .in() handles: "in 2 hours", "in 30 minutes", "in 3 days"
    // .at() handles: "5pm", "tomorrow 9am", "friday 2pm", "2024-12-01"
    const isRelative = /\bin\s+\d+/i.test(timeExpression)
    // Strip any accidental prefix (e.g. if echo loop re-processes reminder message)
    const cleanText = reminderText.replace(/^⏰\s*Reminder:\s*/i, '').trim()
    const message = `⏰ Reminder: ${cleanText}`

    if (isRelative) {
      // Strip leading "in " if present for cleaner expression
      const duration = timeExpression.replace(/^in\s+/i, '').trim()
      _reminders.in(duration, sender, message)
    } else {
      _reminders.at(timeExpression, sender, message)
    }

    await sdk.send(sender, `Got it — reminding you about "${cleanText}" ${timeExpression} ⏰`)
  } catch (err: any) {
    console.error('[reminder] Failed to set reminder:', err.message)
    await sdk.send(sender, `Couldn't parse "${timeExpression}" as a time. Try "in 2 hours" or "tomorrow 9am".`)
  }
}
