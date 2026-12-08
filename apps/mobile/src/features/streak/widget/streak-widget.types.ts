/**
 * - `done`: something was logged today.
 * - `keep`: the streak is alive and today is still open.
 * - `urgent`: the same in the evening, when the streak ends at midnight without a freeze.
 * - `start`: there is no streak to keep.
 */
export type WidgetStatus = "done" | "keep" | "urgent" | "start"

/** What the widget shows from one moment on. */
export type StreakWidgetEntry = {
  /** When this entry starts, in ms since 1970. */
  from: number
  count: number
  status: WidgetStatus
  /** A few words on today, e.g. "Done today". */
  headline: string
  /** A sentence for the larger sizes. */
  line: string
  /** The pet's mood, e.g. "Happy", read out by screen readers. */
  mood: string
  /** A file:// URL of the pet picture in the shared widgets folder, or null before it is copied. */
  image: string | null
}

export type StreakWidgetProps = {
  /** Where tapping the widget leads. */
  url: string
  /** Oldest first. The widget shows the last entry that has started. */
  entries: StreakWidgetEntry[]
  /** Shown when there are no entries, e.g. after signing out. */
  message: string
}
