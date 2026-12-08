import type { StreakWidgetProps } from "./streak-widget.types"

/** Web has no home-screen widgets; Metro picks the .android or .ios file on phones. */
const StreakWidget = {
  updateSnapshot: (_props: StreakWidgetProps) => {},
  updateTimeline: (_entries: { date: Date; props: StreakWidgetProps }[]) => {},
  reload: () => {},
}

export default StreakWidget
