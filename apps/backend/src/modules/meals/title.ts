/** The longest meal title kept: enough for "Bánh mì chảo and soup", short enough for a heading. */
export const MEAL_TITLE_MAX = 40

/** Cuts a title at a word boundary so it never runs past MEAL_TITLE_MAX characters. */
export function shortTitle(title: string) {
  if (title.length <= MEAL_TITLE_MAX) return title
  const cut = title.slice(0, MEAL_TITLE_MAX + 1)
  const space = cut.lastIndexOf(" ")
  return (space > 20 ? cut.slice(0, space) : cut.slice(0, MEAL_TITLE_MAX)).trim()
}
