# Motion in the mobile app

The phone app's animations follow Emil Kowalski's skills ([github.com/emilkowalski/skills](https://github.com/emilkowalski/skills)): mainly `skills/animate-expo` and the checklist in `skills/review-animations/STANDARDS.md`. Read those before adding or changing an animation. This page records how the app applies them.

## Rules

- **Animate only what helps.** Anything people see many times a day gets no entrance. Home and the Workout plan tab show their content at once, every visit. Content the user is waiting for, such as a finished workout or a new toast, may enter.
- **No ease-in.** It starts slowly at the moment the user is watching. Use the strong ease-out for entering, leaving and press feedback, and the ease-in-out for things moving on screen.
- **Keep UI motion short.** Press feedback lasts 120 ms and most UI under 300 ms. Data that fills, such as the nutrition ring, may take longer.
- **Springs only after a finger lets go**, and they carry the release velocity. Timed motion uses curves.
- **Animate transform and opacity**, not width, height or margins. The exceptions are a bar or ring fill, which has no children to lay out again.
- **Run on the UI thread.** Use Reanimated (`useSharedValue` with `.get()` and `.set()`, `useAnimatedStyle`, `Keyframe`, CSS transitions). Do not use React Native's core `Animated`, and do not re-render every frame from JavaScript.
- **Respect Reduce Motion.** Read `useReducedMotion()` and show the end state, or a short fade, instead of the movement. Under Reduce Motion, motion becomes fewer and gentler, not absent: screens still fade.
- **Never scale from 0.** Start entering things from about 0.8–0.95 scale.

## Shared values

Do not type new durations or bezier curves into a component; use the shared ones.

| Where | Value | Use |
| :-- | :-- | :-- |
| `src/theme/motion.ts` | `Motion.duration.press` 120 ms | Press feedback |
| | `fast` 150 ms, `base` 250 ms, `slow` 400 ms | Fades, toasts, fills |
| | `Motion.pressScale` 0.97 | Pressed buttons and cards |
| | `Motion.curve.out` `[0.23, 1, 0.32, 1]` | Entering, leaving, pressing |
| | `Motion.curve.inOut` `[0.77, 0, 0.175, 1]` | Moving on screen (tab pill, segmented control) |
| | `Motion.curve.sheet` `[0.32, 0.72, 0, 1]` | Sheets |
| | `Motion.spring.sheet` / `settle` | A released sheet / settling without overshoot |
| `src/theme/easing.ts` | `EASE_OUT`, `EASE_IN_OUT`, `EASE_SHEET` | The curves as Reanimated easings |
| | `cssCurve(curve)` in `motion.ts` | The curves for Reanimated CSS transitions |

## What each part does

- **`Pressable`** (`src/components/ui/pressable.tsx`): scales to 0.97 with a 120 ms ease-out CSS transition while pressed. It uses no spring and no shared value, so a quick tap still shows feedback.
- **`Sheet`** (`src/components/ui/sheet.tsx`):
  - Rises from the bottom edge with a critically damped spring.
  - Can be dragged down by its grabber and title. A short drag springs back. A drag or flick that would carry it past 40 % of its height closes it: the release velocity is projected the way iOS scroll views project it, and the close keeps that speed.
  - Dragging up rubber-bands.
  - The scrim's opacity follows the sheet's position, even mid-drag.
  - If the owner keeps the sheet open (for example to ask about unsaved changes), it springs back.
  - Under Reduce Motion it fades instead; dragging still works.
  - It needs a `GestureHandlerRootView` inside its `Modal`, because a modal is its own window on Android.
- **Tab bar** (`src/navigation/app-tabs.tsx`):
  - The selected pill slides with the ease-in-out curve. It is placed without animation the first time.
  - Icons and labels move only by transform and opacity.
  - The capture button uses the same press feedback as other buttons.
  - Tab screens never slide.
- **Screen transitions** (`app/_layout.tsx`): pushed screens use the platform transition and task screens (`(modals)`) rise from the bottom; both cross-fade under Reduce Motion.
- **Toast** (`src/components/feedback/toast.tsx`): enters in 250 ms (rising 16 px and fading in) and leaves in 200 ms, both ease-out. It stays 5 s.
- **Swipe rows** (`src/components/ui/swipe-action.tsx`, `meal-row.tsx`, `meal-history-card.tsx`):
  - Meals swipe left to delete and right to edit, as Gmail does.
  - The action icon grows when the drag passes the 80 px commit point.
  - `dragOffsetFromRight` must be zero or negative and `dragOffsetFromLeft` zero or positive. Gesture Handler throws on a positive `dragOffsetFromRight` in development builds, and the Jest stand-in in `jest-setup.ts` applies the same check.
- **Home**:
  - The nutrition ring fills in 600 ms and the macro bars in 400 ms, both ease-out, on the UI thread. When a meal changes them, they move from where they are.
  - Training bars grow with a stagger capped at 160 ms in total.
  - Nothing replays on a return visit.
- **Workout session**: the finish badge enters from 0.8 scale with a slight overshoot, as a keyframe, in 400 ms.
- **Meal detail**: rows already there when the screen opens are shown at once (`LayoutAnimationConfig skipEntering`); only added rows fade in.

## Testing

- `jest-setup.ts` calls Reanimated's `setUpTests()`. Do not partially mock `react-native-reanimated` in a test file: a stub that exports only a few names breaks every component that uses others, such as the sheet.
- Gesture Handler is a stand-in under Jest, so tests never see a drag. Check gestures in the app: `bun web` for layout and timing, and a device or emulator for how drags feel and for native-only behavior.
- Before passing a new prop value to a Gesture Handler or Reanimated component, read that component's checks in `node_modules` (look for `throw new Error` inside `if (__DEV__)`). If the Jest stand-in lacks the check, add it.
