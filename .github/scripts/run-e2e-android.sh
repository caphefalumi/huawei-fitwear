#!/usr/bin/env bash
set -Eeuo pipefail

# Android emulator is provisioned by android-emulator-runner before this script.
# e2e writes junit.xml, report.json and per-test results/ (videos, screenshots,
# traces) under --output, which e2e requires inside its project (apps/mobile).
artifacts="$PWD/apps/mobile/e2e-artifacts"
mkdir -p "$artifacts"

# Each test's video is written to results/<test>/<attempt>/video/video.mp4.
# Copy them to recordings/<test>__<attempt>.mp4 so every test has its own file.
collect_recordings() {
  local recordings="$artifacts/recordings" video name
  rm -rf "$recordings"
  [[ -d "$artifacts/results" ]] || return 0
  mkdir -p "$recordings"
  while IFS= read -r -d '' video; do
    name="${video#"$artifacts/results/"}"
    name="${name%/video/*}"
    name="${name//\//__}"
    cp "$video" "$recordings/$name.mp4"
  done < <(find "$artifacts/results" -type f -path '*/video/*.mp4' -print0)
}

finish() {
  local original_status=$?
  trap - EXIT
  set +e
  collect_recordings
  # Device logs and network state for diagnosing failures, as Maestro's bundle had.
  adb logcat -d -v threadtime >"$artifacts/logcat.txt" 2>&1
  adb shell dumpsys connectivity >"$artifacts/connectivity.txt" 2>&1
  adb shell am force-stop com.voochealth.mobile >/dev/null 2>&1
  local stop_status=$?
  adb shell pm clear com.voochealth.mobile >/dev/null 2>&1
  local clear_status=$?
  adb shell cmd connectivity airplane-mode disable >/dev/null 2>&1
  local network_status=$?
  # Cleanup failures cannot be hidden by a successful e2e run.
  if (( original_status == 0 && (stop_status != 0 || clear_status != 0 || network_status != 0) )); then
    original_status=1
  fi
  printf 'E2E_EXIT_CODE=%s\n' "$original_status" >> "$GITHUB_ENV"
  exit 0 # Let the later report and final gate run; the final gate restores failure.
}
trap finish EXIT

: "${E2E_TEST_EMAIL:?E2E_TEST_EMAIL is required}"
: "${E2E_TEST_PASSWORD:?E2E_TEST_PASSWORD is required}"

adb wait-for-device
adb shell getprop sys.boot_completed | grep -q '^1$'
# A slow runner can leave Pixel Launcher "isn't responding" over the app under
# test, hiding it from the test runner. App crashes still fail the tests.
adb shell settings put global hide_error_dialogs 1
adb install -r apps/mobile/android/app/build/outputs/apk/release/app-release.apk
adb shell pm path com.voochealth.mobile >/dev/null

# The photo picker tests need these fixtures indexed by the API 34 media store.
# The picker lists the newest photo first: the barcode photo goes in last, so it
# is the first one, and the meal photo is the second.
push_fixture() {
  local fixture="$1" photo="/sdcard/Pictures/$1" attempt
  adb push "apps/mobile/e2e/fixtures/$fixture" "$photo"
  adb shell touch "$photo"
  adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file://$photo"
  for attempt in {1..15}; do
    if adb shell content query --uri content://media/external/images/media \
      --projection _display_name | grep -F "$fixture" >/dev/null; then
      return 0
    fi
    sleep 1
  done
  echo "::error::Android did not index the photo fixture $fixture."
  exit 1
}
push_fixture meal-photo.jpg
sleep 2
push_fixture hao-hao-barcode.jpg

args=()
if [[ -n "${E2E_TAGS:-}" ]]; then
  args+=(--tag "$E2E_TAGS")
fi

# The planner journeys keep their own screenshots. With video on, the engine
# often stopped answering partway through them on the software-rendered emulator.
if [[ "${E2E_TAGS:-}" == "planner" ]]; then
  export E2E_VIDEO=off
fi

cd apps/mobile
npx --no-install e2e run \
  --target android \
  --reporter list,junit \
  --output e2e-artifacts \
  "${args[@]}"
