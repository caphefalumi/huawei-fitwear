# Streak widget

The home-screen widget answers one question at a glance: is today done, and how long is the streak? This follows Apple's advice to give a widget a single idea. The layout follows Duolingo's streak widget, which shows the count, today's status and a mascot whose mood shows how the streak is doing.

## States

`widgetTimeline(activeDays, today)` in `src/features/streak/widget/widget-timeline.ts` works out what the widget shows from midnight today until a week ahead, if nothing more is logged:

| Status | When | Headline |
| --- | --- | --- |
| `done` | Something was logged today | ✓ Done today |
| `keep` | The streak is alive and today is open | Log today to keep it |
| `urgent` | The same, from 18:00, when no freeze covers today | Ends at midnight (a red pill) |
| `start` | There is no streak | Start a streak today |

Each midnight gets a new entry. Each evening when the streak would end gets an urgent one. If the app is not opened, the widget still moves on:
- an unlogged day turns urgent in the evening;
- the count drops to 0 when the streak ends;
- the voọc grows sadder day by day: waiting, annoyed, fuming, lonely.

Duolingo's Duo behaves the same way as midnight approaches. Every entry is computed by `computeStreak`, so the widget and the app always agree.

## Platforms

**iPhone.** WidgetKit draws each entry at its own time (`updateTimeline`). The sizes:
- small: the pet, the count and the headline;
- medium: the same plus a sentence;
- three Lock Screen sizes: a circle with the count, a rectangle with the count, headline and mood, and an inline line.

On tinted home screens and the Lock Screen the system chooses the colours, so the widget sets none there, and the pet is desaturated.

**Android.** Android has no timeline. The app sends the whole week. The widget redraws every 30 minutes, the system minimum, and picks the entry for the current time itself. Below 240 dp wide it stacks the pet, count and headline. Wider, it puts the pet beside them and adds the sentence.

Google's widget quality tiers say a widget should:
- fill its grid cells;
- resize to 2 × 2 or 4 × 2;
- update after something is done in the app.

So the widget starts at 2 × 2 and resizes both ways. `StreakWidgetSync` sends a new timeline whenever the streak changes.

**Both.**
- Tapping opens the streak screen (`mobile://streak`).
- The widget follows the phone's light or dark mode, even though the app itself is light-only.

## The expo-widgets patch

`expo-widgets` 58.0.31 needed three Android changes, in `patches/expo-widgets@58.0.31.patch`, applied by `bun install`:
- **Tapping opens the app.** Glance widgets do nothing on a tap unless told to. The widget's root now starts the app's activity, at the widget's `url` prop when it gives one.
- **`updatePeriodMillis`** is a widget option instead of a fixed 0, so the widget can redraw without the app.
- **The layout gets its size.** The environment carries `width` and `height` in dp, so one layout can adapt.

Remove the patch once `expo-widgets` supports these itself. Check it still applies when upgrading.

## Sources

- [Duolingo: the widget feature](https://blog.duolingo.com/widget-feature)
- [Apple Human Interface Guidelines: Widgets](https://developer.apple.com/design/human-interface-guidelines/widgets)
- [Android Developers: Widget quality tiers](https://developer.android.com/design/ui/mobile/guides/widgets/widget_quality_guide)
