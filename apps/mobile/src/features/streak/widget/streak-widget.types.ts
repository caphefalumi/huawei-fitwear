export type StreakWidgetProps = {
  count: number
  /** The pet's mood, e.g. "Happy". */
  mood: string
  line: string
  /** A file:// URL of the pet picture in the shared widgets folder, or null before it is copied. */
  image: string | null
}
