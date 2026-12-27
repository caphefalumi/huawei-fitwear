# Phone ↔ watch sync

The phone and the watch keep one workout session, the plan behind it, today's nutrition and
the watch's quick logs in step over Bluetooth LE. The watch is the GATT server and the phone
the client. Both sides use one characteristic: the phone writes and the watch notifies.

Code:

- Phone: `apps/mobile/src/features/watch/` (`protocol.ts`, `watch-link.ts`, `nutrition.ts`,
  `telemetry.ts`) and `apps/mobile/src/features/ble/`.
- Watch: `apps/watch/entry/src/main/ets/features/link/` (`SyncProtocol.ets`, `PhoneLink.ets`)
  and `features/ble/BleGattServerService.ets`.
- Encryption: `secure-link.ts` (phone) and `SecureLink.ets` (watch), written twice like the
  protocol, on tweetnacl. `scripts/sync-proto.ts` also writes the watch's copy of the library
  (`Nacl.js`, with types in `Nacl.d.ets`) from the phone's package, so both run the same code.
- Protobuf schema: `proto/sync.proto`. `bun run proto:sync` (`scripts/sync-proto.ts`) writes the
  code both apps use from it: `sync-proto.js` / `.d.ts` on the phone, `SyncProto.js` / `.d.ets`
  on the watch. Git ignores them: `bun install`, the phone's start and test scripts and the
  watch's Hvigor build write them. Never edit them by hand.

The protocol is written twice, once in each app. Change both together. Shared fixture frames
check that each app reads what the other writes. They are in `watch-sync.test.ts` (phone) and
`WorkoutSession.test.ets` (watch): the `*_HEX` envelopes. When a format changes, change the fixture in both files.

## Frames

Each message is split into frames of the form `#id.index.total#bytes`. A frame is at most 180
bytes, or MTU − 3 when the MTU is smaller. The receiver rebuilds the message from frames that
arrive in order, and drops it if one is missing.

Both apps hold a frame as a string with one character per byte, so protobuf passes through
unchanged.

## Messages

| Message   | From  | When                                                      |
| --------- | ----- | --------------------------------------------------------- |
| `hello`   | phone | Every second after connecting until the watch answers, then as a heartbeat. |
| `welcome` | watch | In reply to `hello`: its public key, then accepted, waiting for the wearer or refused. Also on unpairing. |
| `key`     | phone | Once, after the watch's first welcome: the phone's public key. |
| `plan`    | phone | When the routine or the heart rate limit changes. Skipped if the watch holds it. |
| `session` | both  | On every change to the workout.                           |
| `reps`    | both  | Watch: on every counted or edited rep during a set. Phone: on each hand edit of the count. |
| `day`     | phone | When today's meals or targets change.                     |
| `food`    | watch | Quick logs past their 2 s undo window.                    |
| `hr`      | watch | During a workout: heart rate readings every 5 s, and at once when the high heart rate warning starts or ends. Not acked. |
| `ack`     | both  | For each plan, session, day and food message.             |

How the two apps agree on a set's count is in [Rep counts](#rep-counts). The heart rate and its
warning are in [Workouts in Apple Health and Health Connect](../mobile/health-sync.md).

Every message is a protobuf `Envelope` with one field set, `hello` and `welcome` included. Both
apps encode and decode it with protobuf.js and code generated from the schema: `protobufjs` 7 on
the phone, its HarmonyOS port `@ohos/protobufjs` (protobuf.js 7.2.4) on the watch. Zeros and
empty values are left out, as proto3 does.

The generated types stay inside `protocol.ts` and `SyncProtocol.ets`, which convert them to the
app's own types (`toEnvelope` and `fromProto`). The rest of each app, including saved state and
validation, never sees them, so the schema can change names without touching the app.

## Versions

Both apps must run the same version, `SYNC_VERSION` (10) in `protocol.ts` and
`SyncProtocol.ets`, sent as `sync_version` in `Hello` and `Welcome`. There is no support for
older builds: install both apps from the same commit.

- A watch refuses a hello with another version, and its welcome says which version it runs.
- A phone that gets another version asks for both apps to be updated, and sends nothing more.
- Builds before version 7 sent JSON hellos. Neither side reads them, so they never connect.

### Changing the schema

The schema follows the `buf` STANDARD lint rules: a versioned package
(`voochealth.watch.v1`), units in field names, enum values prefixed with the enum's name and
`_UNSPECIFIED` as zero.

1. Edit `proto/sync.proto`. Add fields with new numbers. Never renumber, reuse or change the type of
   one, and mark a removed one `reserved`. Keep enums at the end of the file: `pbts` leaves out
   the interfaces of messages declared after one, and `scripts/sync-proto.ts` fails if so.
2. Run `bun run proto:lint` and `bun run proto:sync`.
3. Map the field in `toEnvelope` and `fromProto`, and validate it, in both protocol files.
4. Update the objects and `*_HEX` envelopes in both tests.
5. If one app can no longer work with the other's last build, raise `SYNC_VERSION` in both.

## Encryption

The Bluetooth link is neither bonded nor encrypted, so the apps encrypt it themselves. An encrypted
characteristic made the phone start system pairing, and a watch with no phone paired hands that to
its own setup screen, which waits for Huawei Health and times out, so the connection never
completed. The encryption uses no operating system crypto API.

Primitives are X25519, SHA-512 and NaCl's secretbox (XSalsa20-Poly1305), from tweetnacl on both
sides. Each connection runs a handshake:

1. The phone makes a key pair and sends its hello in the clear with a commitment: the first 16
   bytes of the SHA-512 of its public key.
2. The watch makes its own key pair and answers with a welcome in the clear holding its public key.
   It reuses the pair while the same hello is repeated.
3. The phone sends `key`, its public key. The watch checks it against the commitment, so that
   neither side can pick a key after seeing the other's.
4. Both compute the X25519 secret and from it, the two public keys and the pair key (below), one
   key for each direction, and a six-digit code. Everything from here is sealed.

A sealed message is `0x01`, a 4-byte counter and the secretbox of the protobuf message, with a nonce
made from the counter. Each direction has its own key and counter. A message whose counter is not
above the last one opened is dropped, so nothing replays, and a failed message does not use up the
counter. A message is sealed once, so a resend in smaller frames carries the same bytes. Sealing adds
21 bytes to a message, not to each frame.

Only a hello that opens a link, the watch's answer to it, and `key` go in the clear, and the apps
read nothing else in the clear. A welcome that refuses the phone for another version or because the
watch is paired elsewhere is also in the clear, as there are no keys yet; a forged one only stops
the phone connecting for 30 s. Unpairing is sealed, so a stranger cannot make the phone forget its
watch.

### Pairing

- The first time, the watch shows the phone's name and the six-digit code, and the phone shows the
  same code. The wearer compares them and taps Allow. Someone between the two devices would have
  different keys with each, so the codes differ. The commitment stops that someone from trying keys
  until they match. Without it, six digits would be a one-in-a-million guess that can be ground
  through offline.
- On Allow, both devices keep a pair key derived from the handshake: the phone in secure storage, the
  watch in its preferences. They keep the other's ID as before.
- Later connections mix the pair key into the keys, so a stranger who does not hold it can neither
  read nor send anything, and no question is asked.
- The watch pairs with one phone and refuses any other as `paired-elsewhere`. The phone acts on
  nothing from a watch with another ID.
- To pair another phone, tap the phone chip on the watch's clock page and choose **Unpair**. A
  connected phone is told and stops connecting. To pair another watch, tap **Forget watch** on the
  phone. Either deletes its pair key. Reinstalling the phone app, or clearing the watch app's data,
  loses the key, so unpair or forget on the other device.
- A phone and a watch that disagree on the pair key cannot open each other's messages. The phone says
  "Could not secure the link" after 6 s and waits 30 s.

### Keys held

A new handshake does not replace the keys of a link in use: anyone in range who knows the phone's ID
can send a hello and a key. The watch keeps up to three handshakes the phone has not yet proven, newest
first. The first sealed message from the phone that opens with one proves it. Until then the link's own
keys carry everything but the answer to a handshake, and the watch sends its state again after a proof
if more than one set had been waiting.

### Limits

- The advertising, the service UUID, message sizes and timing are visible, as is that two devices
  talk.
- Anyone in range can start the handshake. A stranger can make the watch ask about a phone, which
  the wearer answers by comparing the code, and can jam the radio, as with any Bluetooth link.
- The watch takes its random bytes from the system generator (`cryptoFramework`, used for nothing
  else), mixed with random UUIDs, the clock and `Math.random` and hashed (`WatchRandom.ets`). If the
  generator fails, the other sources stand in alone.
- The construction is standard and built on a reviewed library, with tests for the properties above,
  but nobody outside this project has audited it.

## Rep counts

The watch counts reps from the wrist with IMU-RepNet, which can miscount, so a tap counts for
more than the model:

- Until the count is edited by hand, it follows what the wrist counts.
- A hand edit on either device (−/+ on the watch or the phone) corrects the count, and the
  reps the wrist counts after it add to the corrected number. Done set records that number on
  both devices. When it differs from the wrist's own count, the phone offers that count as
  "Use wrist count - 9"; tapping it goes back to the wrist's count.
- This needs the link. An edit made on the phone while the link is down reaches the watch only
  with the finished set, which does not say which reps the edit covers, so the reps after it
  are not added (see [Merging a workout](#merging-a-workout) and test 20).
- The latest edit wins, wherever it was made. Each edit raises `edits` above every edit its app
  has seen, and an app takes the other's count only when it carries more edits. The watch wins
  a tie, and the phone takes whatever the watch sends once it has seen the phone's edits, so
  both end on the same count.
- The next set starts again from the wrist's count.

The watch sends `reps` with `counted` (what the wrist counted), `edits` and `manual` (the count
was set by hand) on every change. The phone sends its latest edit as a `reps` message with
`auto` false and `counted` 0. Edits are not acked: the phone sends its latest one again after
each welcome and each failed send, and the watch ignores one for another set or one it has
seen.

## Speed

Sizes measured for typical messages with real IDs and timestamps. Rows other than sessions were
measured with the version 6 schema; version 7 nests each favorite, so those are somewhat larger. The
frame counts assume a 185-byte MTU:

| Message                  | Size                     |
| ------------------------ | ------------------------ |
| Session at workout start | 68 B, 1 frame             |
| Session after 15 sets    | 117 B, 1 frame            |
| Session after 30 sets    | 163 B, 2 frames with sealing |
| Rep count                | 46 B, 1 frame (52 B edited) |
| Day, totals only         | 77 B, 1 frame            |
| Day with 5 favorites     | 423 B, 3 frames          |
| Plan, 7 exercises        | 311 B, 2 frames          |
| Quick log                | 125 B, 1 frame           |
| Ack                      | 4 B, 1 frame             |

Frames are binary, so the logs show the message type but not its content. Only the first frame
of a message waits for an answer and the rest may share connection events, so a frame saved
saves at most one connection event: about 11 to 50 ms on Android, depending on the connection
priority.

Other speed measures:

- Only the first frame of a message waits for the watch's answer. It is always full size,
  so the answer also shows that the watch takes frames that big. The other frames go out
  without waiting.
- The watch learns the MTU from the size of the writes it receives. It no longer depends on
  the `BLEMtuChange` event, which HarmonyOS raises only when the phone starts the MTU
  negotiation. Before this, the phone fell back to 20-byte frames, which made a workout
  start 2–5 s.
- A day message leaves the favorites out while they are unchanged, and lists at most 20
  quick-log IDs.
- The phone requests the fast connection interval while in the foreground and during a
  workout.
- A nutrition update reads today's totals through the app's query cache. Right after a meal
  change, it joins the refetch that change started instead of fetching again.

## Reliability

- **Acks.** The receiver acks each plan, session, day and food message by its frame ID. With
  no ack, the sender sends its current state of that kind again after 2 s, then 4, 8, 16 and
  at most 30 s. It sends the current state, never the old message.
- **Failed writes.** On the phone, a message that fails even in small frames resends
  everything 2 s later. On the watch, a session or rep count that fails goes again on the
  next tick, every 0.5 s.
- **Heartbeat.** The watch app can restart while the phone's Bluetooth link stays up for
  another app, so the phone gets no disconnect. After 10 s with nothing from the watch, the
  phone sends `hello` again. With no answer within 5 s, it disconnects and connects anew.
- **Recovered workouts.** If the link is lost during a workout and the watch brings the same
  workout back with at least one set, the phone opens it and asks whether to save it or keep
  going.
- **Reconnects.** A new connection resends the plan (unless the watch holds it), the
  session and the day. A drop is retried after 1 s, other failures after 6 s. In the
  background, Android pauses JavaScript timers, so the native service's 6 s tick runs these
  checks instead.
- **Advertising.** The watch advertises every 20 ms for 2 minutes. After that it advertises
  about once a second instead of stopping, so a phone that comes back finds it.
  While a phone is connected it keeps advertising about once a second.
- **Other links.** The phone may already be connected to the watch for another app, such as
  Huawei Health. A connection alone changes nothing: a device counts as the phone once it
  subscribes or writes to the app's characteristic.
- **Untrusted input.** Each app validates every message it reads and ignores any that is
  malformed. From a phone not yet allowed, the watch reads at most 256 bytes, enough for a hello, because the watch's protobuf.js 7.2.4 has no limit
  on how deeply nested the input may be.
- **Merges.** See below. Duplicate messages are harmless.
- **Quick logs.** The phone shows a meal as soon as the log arrives, then saves it. The new
  meal gets its own copy of the original's photo (`copyPhotoFrom`). The phone saves a log at most once (by its ID). It lists the IDs its
  totals include, so the watch never counts a meal twice. The meals cache is invalidated
  after each saved meal and before its ID is stored, so totals read later include it.

## Merging a workout

Each device keeps its own copy and may change it while the link is down. `mergeSessions` is the
same in both apps, and its result does not depend on which device runs it:

- The higher `revision` gives the position, status, skips and rest. At the same revision, the
  copy further along wins, compared by content alone.
- Finished sets are merged one by one, whichever copy won. Each carries a source: `0` shown (the
  phone logged a count it had not edited, which may be behind), `1` wrist (counted by the watch),
  `2` hand (set by a person). The higher source wins, then the later `logged_after_s`, then the
  higher count.
- `closed` (saved or discarded) wins over any other status.
- A result that neither copy held gets a new revision, so it is sent back.

Before the other device moves the workout past the set under way, the watch logs the reps it has
counted there, and the phone logs a count edited by hand there. A phone edit of a set the watch
has already finished corrects the watch's log, unless that set was set by hand on the watch.

Both devices always end on the same count, but it is not always the right one. If the wearer
corrects the count on the phone while the link is down and then goes on, the correction wins and
the reps after it are lost, because a finished set does not say which reps an edit covers.
`bun scripts/merge-cases.ts` tries every case of one set of 10 reps in which the wearer types the
true count after any rep and the watch misses up to two reps:

| The watch missed | Cases | Right with the app's rule | Right if the latest entry won | Right if an edit covered only the reps before it |
| ---------------- | ----- | ------------------------- | ----------------------------- | ------------------------------------------------ |
| None             | 10    | 1                         | 10                            | 10                                               |
| One rep          | 100   | 10                        | 0                             | 55                                               |
| Two reps         | 450   | 45                        | 0                             | 165                                              |

The app's rule is right only when the edit comes after the last rep, one position in ten. Each case
counts once here, so the table does not say how often this happens. It has not been seen on real
devices.

While the link is down during a workout, the phone's set screen asks the wearer to check the count
before Done set.

`proto/merge-cases.json` holds the cases both apps must agree on. The phone's Jest tests read it,
and `bun run proto:sync` writes it into the watch's unit tests as `MergeCases.ets`. Add a case
there when the rules change.

## Telemetry

The phone sends two PostHog events. They contain counts and timings only, never workout or
food content.

- `watch_sync_connected`: `watch_version`, `handshake_ms` (from connecting to welcome).
- `watch_sync_link_ended`: `reason` (`dropped` or `stopped`), `watch_version`,
  `connected_s`, `sent`, `failed`, `resent`, `small_frames`, `acked`, `ack_p50_ms`,
  `ack_max_ms`.

Look for `resent` or `failed` above 0, `small_frames` above 0, and a slow `ack_max_ms`.

## Device tests

Install both apps from the same commit. Keep both logs open:

- Watch: `hdc hilog | Select-String "PhoneLink|FitwearBleWatch"` (PowerShell).
- Phone: the Metro terminal shows `[watch] <message> sent in X ms after Y ms queued` in
  development builds. You can also use `adb logcat -s ReactNativeJS`.

On the watch, `got <message>` marks each arrival, and `no ack for <kind>` or
`send failed: <kind>` marks a problem. A line `MTU raised by a write` means the watch never
got the MTU event.

| #  | Do                                                                 | Expect                                                              |
| -- | ------------------------------------------------------------------ | ------------------------------------------------------------------- |
| 1  | Start a workout on the phone.                                      | The watch shows it within 1 s.                                      |
| 2  | Start one on the watch, with the phone app open.                   | The phone opens the session screen within 1 s.                      |
| 3  | Finish sets on each device in turn.                                | Both show the same sets and position; no set is lost.               |
| 4  | Count reps on the watch during a set.                              | The phone's count follows within about 1 s.                         |
| 5  | During a set, change the count on the phone, keep moving, then tap Done set on the watch. Then change it on the watch and tap Done set on the phone. | Each edit shows on the other device within 1 s, and reps counted after it add to it on both; the set is logged with that number. |
| 6  | Add, edit and delete a meal on the phone.                          | The watch's calories and macro bars match within 2 s (a delete waits for its 5 s undo). |
| 7  | Log a meal from **Log meal** on the watch, then wait 10 s.         | It appears on the phone once, and the watch's total counts it once. |
| 8  | Walk out of range for more than 2 minutes, then come back.         | It reconnects by itself within about 10 s, and changes made meanwhile sync. |
| 9  | Turn Bluetooth off and on on the phone.                            | It reconnects, with no duplicate sets or meals.                     |
| 10 | Lock the phone during a workout and train 5 minutes on the watch.  | Sets reach the phone while it is locked.                            |
| 11 | Kill the phone app mid-workout and reopen it.                      | The session resumes with the watch's sets.                          |
| 12 | Leave the watch app after a set, then return.                      | It is paused and asks whether to continue; the phone stays in step. |
| 13 | Build the watch with another `SYNC_VERSION` than the phone's. | The phone asks for an update, and nothing syncs. |
| 14 | Connect for the first time. | The watch asks about the phone and shows a six-digit code; the phone shows the same one; no system pairing prompt. Allow connects. |
| 15 | Close both apps and open them again. | They connect with no prompt and no code. |
| 16 | With a phone paired, connect a second phone. | The second says the watch is paired elsewhere; no prompt on the watch. |
| 17 | Unpair on the watch while connected, then connect another phone. | The first stops connecting; the watch asks about the second. |
| 18 | Clear the watch app's data, then open the phone app. | The phone says a different watch answered until it forgets the watch. |
| 21 | Watch the link with a Bluetooth sniffer such as nRF Connect, during a workout. | Every message after the first hello, the welcome and `key` is binary that changes on every send, even for the same content. |
| 19 | Mid-set, turn Bluetooth off on the phone. Tap Done set on the phone, finish the set and one more on the watch, then turn Bluetooth on. | The phone warned about the lost link. Both devices end with the watch's counts for both sets. |
| 20 | Mid-set, turn Bluetooth off, change the count on the phone, finish the set on the watch, then reconnect. | Both devices show the phone's edited count. |

After the tests, check that the `watch_sync_link_ended` events show `failed: 0` and
`small_frames: 0`.
