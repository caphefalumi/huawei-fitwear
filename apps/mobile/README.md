# VoocHealth Mobile (`apps/mobile`)

React Native application built with **Expo** and **Expo Router**, serving as the Central Brain for the VoocHealth ecosystem.

The native launch screen and startup overlay use the shared VoocHealth logo and the app's cream background. Rebuild the native app after changing the splash configuration; Metro reload does not update the OS launch screen.

Run `bun run start:go` from `apps/mobile` and scan the QR code with Expo Go for SDK 58. Watch Bluetooth, Apple Health, and Health Connect show availability notices in Expo Go; use a development build for those integrations. Meal photo capture and live barcode scanning use Expo Camera.

## Cloudflare API integration

The API defaults to `https://fitwear.tm-project.id.vn`. To use a local backend, copy `.env.example` to `.env.local` in this directory and set `EXPO_PUBLIC_API_URL=http://<computer-LAN-IP>:8787`, then restart Metro. The value must be an absolute HTTP(S) URL without credentials, a query, or a fragment. Use `127.0.0.1` for web and your computer's LAN IP for a physical phone. Only public configuration belongs in `EXPO_PUBLIC_*`; never put API secrets there.

App accounts are separate from Expo accounts. Sign up with a real email-format address, password and birth date. Native session tokens use SecureStore; web sessions use localStorage and are validated with the server before private routes render. Signing out clears device state even when the network is unavailable.

Login errors are classified by HTTP status and API error code, not server message text. Invalid credentials use a persistent inline password error; rate limiting and account locks disable sign-in with a server-timed countdown; network and server failures remain separate banners. Editing either credential clears the inline error, and duplicate submissions are blocked synchronously.

Sign-in/sign-up and password-reset mutations use `networkMode: "always"` so an offline submission reaches the request's connection error or timeout and releases the form, rather than remaining paused and replaying silently when connectivity returns.

Saved-session startup validation also uses `networkMode: "always"` with no retries: offline startup releases the splash instead of waiting indefinitely. A session the server validated earlier on this device opens in offline mode with its cached data until it expires; otherwise sign-in shows the restoration error. A saved token alone never unlocks private routes. Connection failures retain the token so a later online restart can validate it; rejected/expired credentials still clear it.

Meals, portions, daily nutrition, profile preferences, weights, recovery schedules and workout sessions/sets use the API. Empty accounts show empty states, not seeded personal data. Camera/library images are sent to Workers AI only after tapping **Analyze photo**; review estimates before logging. Logged images are stored privately in R2 and read through authenticated requests. Manual food/label entry works independently of inference.

Tap a logged meal photo in Meals history or meal details to open the viewer. Pinch to zoom, drag to pan, and use **Close** to return. If the viewer fails to load the photo, retry without leaving it. Recently loaded photos are reused from the signed-in session's memory cache. Offline history retains whether a meal had a photo, but not the photo or its URL.

On Android and iOS, account data that has been read is kept in the app's SQLite database for 30 days, so history, charts and detail screens open with no connection; details of the 10 newest workouts are fetched ahead. Saving a finished workout, a weight, a new meal or a meal deletion also works offline: the change is kept on the phone and uploaded in order on reconnect. Photo analysis, food search, editing a saved record and account actions need a connection. Changes still waiting survive sign-out and are removed with the account.

Technique Guide keeps the bundled exercise still visible while its animation loads. If playback fails, tap **Retry** or reconnect to try again.

On iOS and Android, center a packaged-food barcode in the meal camera. On Android you can also choose a photo showing the full barcode. Detection runs on the device; only the barcode is sent to look up nutrition in Open Food Facts. Tap **Review product** to prefill an editable 100 g or 100 mL portion. If nutrition is missing, use the package label; if lookup fails, try again. Dismissing the sheet leaves the photo available for optional analysis.

**Enter meal manually** remains available for logging food without a scan.

The native meal camera uses `expo-camera` for live scanning and photo capture. iOS gallery photos still work for meal analysis, but Expo Camera cannot read retail barcodes from still photos on iOS. Photo analysis no longer uses LiDAR depth. Rebuild the native development client after camera dependency changes. Web uses the browser photo picker and does not scan barcodes.

Remote data uses TanStack Query. Each feature owns domain/user-scoped query keys and colocated query functions; writes run as mutations and invalidate only affected data. Meal deletion/type changes and workout deletion update cached lists optimistically and roll back on failure. API requests use Axios with a 12-second timeout, typed status/network failures, and exponential-backoff retries with jitter for retryable queries. Native connectivity feeds TanStack Query and a banner that tells apart no network from an unreachable server and counts changes waiting to upload. Data screens keep cached content during refresh failures, expose retry and pull-to-refresh, and announce accessible error panels; delayed skeletons distinguish loading from empty states. Zustand holds client-owned meal drafts/preferences and auth operation status; API responses stay in TanStack Query, and credentials stay in secure/local storage.

Unfinished workouts are saved per account in Expo SQLite on Android and iOS. Reopen the workout to continue or start fresh. Drafts do not sync across devices. Rebuild existing native development clients to pick up `expo-sqlite`. Web is for UI testing only; workout drafts there are kept in memory.

On native, the most recent meal photos downloaded by the app are cached per account and reused after restart, unless evicted by the OS. **Profile → Clear cache** removes cached photos, exercise animations, and offline copies without deleting saved workouts, drafts or changes waiting to upload. Cached meal photos are also removed on sign-out.

Forgot-password requests return the same message whether an account exists or not. The app collects a four-digit email code (valid for 10 minutes), exchanges a valid code for a short-lived reset token, and submits that token with the new password. Reset tokens expire after 10 minutes and are single-use. The OTP screen shows the server-provided exponential resend cooldown; new passwords require at least 8 characters and the screen exposes a show/hide toggle.

## Sentry privacy and EAS builds

Sentry events disable default PII collection, omit request details, and strip breadcrumb content. Startup and navigation metrics use the Expo Router integration. EAS `preview` and `production` profiles enable source-map uploads; the plugin reads `organization` and `project` from `app.json`, so only `SENTRY_AUTH_TOKEN` (secret) must be set in the matching EAS environments. Source maps upload only on Expo's build servers, not with `eas build --local`.

Testing uses the `jest-expo` preset. `flow-parser` is pinned through an override because React Native's `0.327.0` package omits `dist/utils/isReservedWord.js`; `0.338.0` includes it. Revisit the override when the SDK's parser dependency is fixed.

---

## Run on a Device

This app requires a custom development build: `react-native-ble-plx` and `react-native-keyboard-controller` use native code that Expo Go does not include. Expo Go cannot load the full app. Rebuild and reinstall the development app whenever native dependencies or plugins change.

Android CNG runs `plugins/withBluetoothPermissions.js` after the BLE plugin to cap legacy `BLUETOOTH` and `BLUETOOTH_ADMIN` permissions at API 30, matching RxAndroidBle and Android's permission guidance. Modern `BLUETOOTH_SCAN`/`BLUETOOTH_CONNECT` and location declarations remain unchanged. This resolves Expo's conflicting-`maxSdkVersion` warning at source rather than disabling its manifest checks; regenerate and rebuild the native app after changing the plugin.

Connect the phone and development computer to the same Wi-Fi network. If the network blocks device-to-computer connections, use Expo's tunnel mode instead.
---

## Expo Account & Authentication

Logging into the same Expo account on both CLI and the Expo Go app automatically syncs local development servers under **Development servers** without needing to scan QR codes.

### 1. Create an Account

- **Web**: Register at [expo.dev/signup](https://expo.dev/signup).
- **CLI**:
  ```bash
  bunx expo register
  ```
- **Mobile (iOS/Android)**: Open **Expo Go** and tap **Sign Up**.

### 2. Log In via CLI

```bash
# Log in to your Expo account
bunx expo login

# Check logged-in user
bunx expo whoami

# Log out (if needed)
bunx expo logout
```

### 3. Log In on Mobile App (iOS / Android)

1. Open **Expo Go** on your iOS or Android device.
2. Go to the profile/account screen:
   - **iOS**: Tap the settings/profile icon in the top header.
   - **Android**: Tap the profile icon or open settings.
3. Tap **Log In** and enter your Expo credentials.
4. Active Metro dev servers (`bun start`) will automatically show under **Projects** > **Development servers**.

---

## Quickstart

### 1. Install Dependencies

From the repository root (or inside `apps/mobile`):

```bash
bun install
```

### 2. Start the Development Server

From the repository root, start Metro for the installed custom development build:

```bash
bun start
```

Open the project from the development build, not Expo Go. If the phone cannot reach Metro over the local network, run `bun run start:tunnel` instead. Do not leave `CI=true` set for interactive development; it disables Metro's file watching and Fast Refresh.

---

## Native Builds (iOS & Android)

Compile native binaries locally without Expo Go:

```bash
# Build & launch on iOS simulator / device (macOS & Xcode required)
bun run build:ios

# Build native iOS app with Release configuration (build-only)
bunx expo run:ios --configuration Release --device generic --output ./build/ios

# Build & launch on Android emulator / device
bun run build:android
```

---

## Other Run Targets

```bash
# Android Emulator (requires Android Studio)
bun run android

# iOS Simulator (macOS & Xcode required)
bun run ios

# Web Browser
bun run web
```

---

## Project Structure

```text
apps/mobile/
├── app/                     # Expo Router route files (thin re-exports only)
│   ├── (auth)/              # Welcome, login, and sign-up routes
│   ├── (tabs)/              # Primary bottom tabs (home, meals, workout, profile)
│   ├── _layout.tsx          # Root layout and global providers
│   └── *.tsx                # Modal and standalone screen routes
├── src/
│   ├── components/          # Shared, feature-agnostic UI (ui/ primitives, layout)
│   ├── constants/           # Palettes and compatibility aliases
│   ├── features/            # Vertical slices (domain UI, API, store, utils)
│   │   ├── auth/            # Authentication UI, API, session store, types, utils
│   │   ├── ble/             # Watch BLE integration (sync rules in features/watch)
│   │   ├── camera/          # Camera and library image selection
│   │   ├── health/          # Health and recovery state
│   │   ├── home/            # Home, nutrition and progress UI
│   │   ├── meals/           # Meal logging, history and detail UI
│   │   ├── profile/         # Profile UI and sheets
│   │   ├── recovery/        # Recovery UI
│   │   └── workout/         # Workout plans and sessions
│   ├── hooks/               # Custom shared hooks
│   ├── lib/                 # Shared API client and storage wrappers
│   ├── theme/               # Design tokens (colors, spacing, radii)
│   └── types/               # Shared TypeScript declarations
├── assets/                  # App icons, splash screens, and images
├── app.json                 # Expo configuration & plugins
├── package.json             # Dependencies and scripts
└── tsconfig.json            # TypeScript configuration
```

---

## Verification

```bash
# TypeScript check and Expo Jest unit tests
bun run typecheck
bun run test

# Native end-to-end flow (requires an Android emulator and installed app)
bun run test:e2e

# Run linter
bun run lint
```

### Android E2E in GitHub Actions

The **Mobile E2E** workflow runs on `workflow_dispatch`, the daily `schedule` at **01:00 Asia/Ho_Chi_Minh**, and pushes to `feat/build-mobile` while that branch is verifying the release build. There are no E2E pull request triggers. Manual dispatch must target `main` or `feat/build-mobile`. The separate Mobile CI workflow continues handling Jest and typechecking on pull requests.

Every E2E run uses an **x86_64 Android release APK matching the checked-out app inputs and staging API URL**, then installs it on an API 34 AOSP Pixel 6 emulator with KVM. A GitHub Actions cache is keyed by tracked mobile application sources, dependency manifests/lockfile, workflow build configuration, and staging API URL. **Changes only to E2E tests, mobile tests, or README content reuse the cached APK** without rerunning Expo/Gradle. Changes to app code, dependencies, native configuration, or API URL produce a cache miss and a fresh build. A missing or evicted cache also triggers a fresh build, never a fallback to an unrelated APK. A manual run can set `force_rebuild=true` to bypass the cache. Each workflow run uploads its selected APK as a same-run artifact for the emulator job. Native Gradle minification and Sentry upload are disabled for fresh builds. The [`e2e`](https://www.npmjs.com/package/e2e) runner with the [`@e2e-dev/mobile`](https://www.npmjs.com/package/@e2e-dev/mobile) engine runs `apps/mobile/e2e/**/*.e2e.ts` (config in `apps/mobile/e2e.config.ts`). Tests are ES modules written in `.ts`; shared steps live in `apps/mobile/e2e/support.ts`. They use locators only, so no AI model is needed. These tests do not require Google services.

**Required staging configuration, before enabling the nightly workflow:**

| GitHub Actions configuration      | Purpose                                                           |
| --------------------------------- | ----------------------------------------------------------------- |
| Repository variable `E2E_API_URL` | HTTPS staging API, with isolated backend bindings                 |
| Secret `E2E_D1_DATABASE_ID`       | Staging Cloudflare D1 database UUID, distinct from production     |
| Secret `MAESTRO_TEST_EMAIL`       | Dedicated staging account, passed to tests as `E2E_TEST_EMAIL`    |
| Secret `MAESTRO_TEST_PASSWORD`    | Its password, passed to tests as `E2E_TEST_PASSWORD`              |
| Secret `CLOUDFLARE_ACCOUNT_ID`    | Cloudflare account containing the staging D1 database             |
| Secret `CLOUDFLARE_API_TOKEN`     | Token scoped to the staging database for the snapshot and cleanup |

The validation job refuses missing settings, non-HTTPS URLs, the configured production API hostname, and the production D1 database UUID. **The hostname and database checks are safeguards, not a substitute for provisioning a genuinely separate staging Worker, D1 database, and other writable bindings.** Make sure the staging API truly uses the staging D1 database, KV, R2, and queues as needed, and never forwards writes to production. Avoid using production credentials or real customer accounts.

Before the tests run, the cleanup helper snapshots the staging account's existing session and meal IDs to a private run-specific file. After testing, even when tests fail, it deletes only new sessions and meals belonging to that account. It preserves baseline records. The cleanup helper independently refuses the production database UUID. Because cleanup is not guaranteed following runner loss, force cancellation, or timeout, periodically review staging data. Do not use the dedicated account outside this workflow. Any new E2E tests that create different server-side entities must add safe cleanup first.

Run all tests manually from the main branch:

```bash
gh workflow run mobile-e2e.yml --ref main
```

Or select a subset by test tag:

```bash
gh workflow run mobile-e2e.yml --ref main -f include_tags=fitness,errors

# Bypass cache when needed
gh workflow run mobile-e2e.yml --ref main -f force_rebuild=true
```

Omitting `include_tags` runs every test. E2E runs are globally serialized for the dedicated account and never cancel an existing run.

The workflow uploads the build-input-matched APK, per-attempt JUnit reports, screenshots, traces, and a video of every test for **7 days**. The job summary lists test outcomes, durations, and failure details. Missing, invalid, empty, or failed JUnit reports fail the workflow. The emulator is stopped, application storage is cleared, and airplane mode is disabled before the test job ends. Any required account cleanup failure also fails the job.

Helper regression tests can be run from the repository root:

```bash
bun test ./.github/scripts/generate-e2e-summary.test.ts ./.github/scripts/cleanup-e2e-account.test.ts ./.github/scripts/validate-e2e-environment.test.ts
```

The fitness test checks authentication, session restoration, and read-only screens. The error test checks form validation, offline login and recovery, and offline meal saving. The meal history test logs, moves, finds and deletes a meal. Each test starts from cleared app data. Password fields use stable `login-password` and `sign-up-password` test IDs. For sign-up scrolling, start the swipe from the submit button to avoid trapping the gesture inside the date fields.

### Gradle caching

Android workflows use `gradle/actions/setup-gradle@v6` as the sole Gradle User Home cache owner, after Expo generates the wrapper so checksum validation can run. They retain the documented enhanced-provider defaults: default-branch-only cache writes, cleanup after successful builds, and compatible cross-job fallback. Do not layer `setup-java`'s Gradle cache or a manual Gradle cache on top. Both build commands enable `--build-cache` to reuse task outputs. See the [official setup-gradle guidance](https://github.com/gradle/actions/blob/v6/docs/setup-gradle.md).

### Web development

Auth routes use `Slot` on web so inactive forms are unmounted rather than hidden with retained focus. Native auth navigation keeps its stack.

Logged-out users enter the Welcome screen, then choose Sign In or Create account. Login and signup cross-links replace the active auth route so Back returns to Welcome. Signup collects a locale-ordered numeric birth date and sends it as `YYYY-MM-DD`.

If Metro reports `Requiring unknown module` from a server-render bundle, stop the existing server and run `bun run web --clear` from `apps/mobile`, then reload the browser. When `CI=true`, Metro disables file watching; unset it for normal interactive development.

Password fields on login and sign-up have accessible Show/Hide icon controls; toggling visibility preserves the entered value and respects disabled fields. The nutrition ring uses an explicit SVG rotation around its center instead of the library's web `origin` attribute conversion.

Save, add, and delete actions keep their labels unchanged while pending. Shared sheet primary actions show a spinner, duplicate submissions are blocked, and failures remain visible. Profile health fields show skeletons while loading and a retry banner on error.

The Profile tab groups identity, editable health details, plan, conditional period recovery, and account actions. Health and plan sections appear without entrance animations, including when system animations are disabled. Period recovery requires explicit opt-in; changing sex away from Female prompts before removing its settings. Account & data shows the signed-in email and a confirmed account deletion flow. Failed deletion keeps the local session so the user can retry; sign-out clears local state immediately.

### Accessibility

Shared pressables expose button semantics and disabled state, default to a 48×48 minimum target, and use opacity-only feedback. Native and web tabs expose their selected state. Text-bearing controls use minimum heights and padding so system font scaling can expand them; the frequency wheel scales its row height and offers Increase/Decrease buttons plus screen-reader adjustment actions.

Sheets expose a named Close button, a heading, modal accessibility scope, and the VoiceOver escape gesture; sheet transitions respect Reduce Motion. Meal type and profile choices announce checked state. Food and workout actions include item/set context, and charts provide spoken summaries instead of relying on shapes or colors. Muted text uses `#68625C` for at least 5:1 contrast against the app's light surfaces.

Profile editing follows the grouped field/value pattern documented by [Apple Health Details](https://support.apple.com/en-us/105002) and the field-specific edit/save flow documented by [MyFitnessPal](https://support.myfitnesspal.com/hc/en-us/articles/360032272452-How-to-change-your-original-profile-information). Height uses a decimal keyboard; sex uses choices without text entry. Shared sheets use `react-native-keyboard-controller`'s `KeyboardAvoidingView` with `padding` and automatic modal offsets, driven by keyboard animation progress rather than Android's late `keyboardDidShow` event. The root `KeyboardProvider` supplies native frame updates and preloads the keyboard. Overflowing content remains scrollable, idle keyboards are not dismissed when opening a sheet, and keyboard focus is cleared when the sheet closes.

The keyboard controller contains native code: rebuild the development app after installing dependencies (`bun run build:android`, or `bun run build:ios` on macOS); restarting Metro or applying an OTA update alone is insufficient. It is not available in Expo Go. On a device, verify the sheet follows the keyboard during both opening and closing, confirm/cancel remain reachable, and opening sex selection after a height edit leaves no keyboard visible. Check Reduce Motion and the first keyboard appearance as well as repeated edits.

Guidance used: [Expo skills](https://github.com/expo/skills), [Emil Kowalski's motion/accessibility](https://github.com/emilkowalski/skills), and [Appllama native design](https://github.com/Appllama/appllama-skills). Web-only CSS rules are not applied to native screens.

Before release, check an installed development build with TalkBack and VoiceOver: traverse each tab, change profile choices/frequency, dismiss sheets, search/select/edit/delete meal items, and edit/delete workout sets. Repeat at the largest system text size on a small phone and with Reduce Motion enabled. Component tests cannot establish native focus order, spoken output, or visual clipping.

Shared sheets use a coordinated 220 ms ease-out opening (a short 24-point rise plus fade) and a faster 160 ms closing transition. The scrim fades with the card and the modal unmounts only when the exit completes, so there is no trailing backdrop. Reduce Motion skips both transitions. Profile and recovery callers retain their draft only through the exit, then unmount so reopening starts fresh. Saving still waits for success before dismissing, so failures remain visible.
