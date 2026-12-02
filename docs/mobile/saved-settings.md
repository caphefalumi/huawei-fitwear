# Settings saved on the phone

Some of the workout planner's state lives only on the phone, not in the backend. It is saved per account in small JSON files, so it survives closing the app, and another account signing in on the same phone never sees it.

## What is saved

| File | Store | Fields |
| :-- | :-- | :-- |
| `workout-preferences` | `usePlanPreferences` (`src/features/workout/store/plan-preferences.store.ts`) | `minutes`, `emphasis`, `experience`, `repTargets`, `likes`, `dislikes`, `hintDismissed` |
| `workout-routines` | the same file's routine helpers | Custom routines |
| `training-weights` | `useTrainingWeights` (`training-weights.store.ts`) | `level`, `custom` |
| `injuries` | `useInjuries` (`src/features/recovery/hooks/injuries.ts`) | `injuries` |
| `workout-log` | `useWorkoutLog` (`workout-log.store.ts`) | `finished`, the last 14 finished routines; the plan uses them to mark today's routine done |

Meals, workouts, weight and the body profile are stored by the backend, not here.

## How it works

`src/lib/storage/account-file.ts`:

- **Files.** `readAccountFile(owner, name)` and `writeAccountFile(owner, name, text)` use the file `<name>-<account id>.json`.
  - On a phone the file is in the app's document directory. It is written to a `.part` file first and then moved over the old one, so an interrupted write never leaves half a file.
  - On web the same key is used in `localStorage`.
- **`keepForAccount(store, owner, name, keys, parse)`:**
  1. Loads the saved fields over the store's defaults. `parse` returns only the fields that are valid; anything missing, of the wrong type or out of range keeps its default. Unreadable JSON is reported to PostHog and ignored.
  2. Writes the picked fields whenever they change.
  3. Returns a function that stops saving and puts the defaults back.

`KeepSettings` (`src/features/workout/components/keep-settings.tsx`) starts all four for the signed-in account. `app/_layout.tsx` mounts it inside the signed-in providers, so it starts at sign-in and stops at sign-out. Each `keep*` function sits next to the store it saves and validates every field it reads.

## Adding a field

1. Add the field to the store's `keys` list in its `keep*` function.
2. Validate it in `parse`. Use `isRecord`, `isStringList` and `numberRecord` from `account-file.ts`, or a check of the allowed values. Never trust the saved file: it may come from an older build.
3. Extend `src/features/workout/__tests__/settings-persistence.test.ts`. It covers a restart, a second account on the same phone, and invalid saved values.

There is no migration step. This is a demo with one user, so a changed field shape simply falls back to its default.
