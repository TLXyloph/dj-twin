# Swift Twin (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A native macOS "technical twin" of the Numark DJ2GO2 Touch, driven by the MacBook keyboard, trackpad and mouse.
It speaks protocol v1 to Mixxx 2.6 over "IAC Driver Bus 1", so a full set needs no board.

**Architecture:**
- One Swift package at the repo root, with five targets:
  - pure logic in `TwinCore` (protocol, state, jog physics, key engine; fully unit-tested);
  - CoreMIDI in `TwinMIDI`;
  - AppKit/Core Animation views in `TwinUI`;
  - OS hooks (event tap, Accessibility, multitouch, launcher) in `TwinSystem`;
  - a thin `DJTwin` executable that wires them.
- The app is an accessory app named **DJ**. Its twin window is a non-activating panel, and STATE/LOG is a separate
  window. Launching it also does the spec's launcher job (§5).
- Every input becomes a `TwinInput`, encoded to the DJ2GO2's own MIDI. Mixxx's feedback updates a `MixxxState`, which
  the views draw and continuous controls follow.

**Tech Stack:**
- Swift 6.0.3 toolchain (Xcode 16.2), language mode 5, macOS 14+;
- AppKit, QuartzCore, CoreMIDI, ApplicationServices (CGEventTap, AX), and the private MultitouchSupport framework via
  `dlopen`;
- XCTest.

**Spec:** `/Users/samvrithbandi/Desktop/songFiles/.plans/virtual-dj-twin-spec.md` §3 (all), §5, §6, §7, §8. Protocol
v1: the Global Constraints of `docs/superpowers/plans/2026-11-21-phase0-iac-mapping.md`, amended by
`docs/superpowers/plans/2026-11-22-brain-commands.md` Task 3. Project facts: `~/Desktop/songFiles/HANDOFF.md`.

**Prerequisite:** the brain-commands plan is merged and deployed, so the feedback is valid whoever owns the brain, and
the gain CCs exist.

## Global Constraints
- Repo `~/Desktop/songFiles/dj-twin`, branch `swift-twin` off `main`. `Package.swift` at the repo root (the build
  manifest has to live there). Sources go in `src/twin/<Target>/`, tests in `tests/twin/<Target>Tests/`, scripts in
  `scripts/`.
- `// swift-tools-version:5.10`, `platforms: [.macOS(.v14)]`. Use no third-party packages.
- Every Swift file stays under 500 lines (CLAUDE.md). Public types in `TwinCore` get doc comments.
- Run the tests with `swift test` (wrapped in `scripts/test_twin.sh`). `scripts/test_mapping.sh` must stay green too.
- Font: Hack Nerd Font Mono everywhere (`HackNerdFontMono-Regular.ttf`, `-Bold.ttf`, copied from `~/Library/Fonts`
  into `src/twin/Resources/Fonts/`). Register it at launch from `Bundle.main.resourceURL/Fonts`, falling back to the
  installed font.
- Mixxx: `/Applications/Mixxx.app`, bundle id `org.mixxx.mixxx`. Refuse to open any other copy: check that
  `CFBundleShortVersionString` starts with `2.6`.
- App bundle: `build/DJ.app`, bundle id `local.dj.twin`, `LSUIElement` = true. Sign it with the self-signed identity
  **"DJ Twin Dev"**, never ad hoc (spec §6). The camera app's bundle id is `local.dj.camera` (the camera plan uses it).
- **MIDI, twin → Mixxx (protocol v1, exact bytes):**

  | Input | Deck 1 | Deck 2 | Values |
  |---|---|---|---|
  | play / cue / sync / PFL | `0x90` note `0x00`/`0x01`/`0x02`/`0x1B` | `0x91` same notes | down `0x7F`, up = Note Off `0x8n nn 0x00` |
  | pad, CUES / AUTO / MANUAL / SAMPLER, i = 1–4 | `0x94` note `0x00+i` / `0x10+i` / `0x20+i` / `0x30+i` | `0x95` | down/up as above |
  | hotcue clear (hold PAD MODE + pad, CUES mode only) | `0x94` note `0x08+i` | `0x95` | down/up |
  | jog touch | `0x90` note `0x06` | `0x91` | down/up |
  | jog ticks | `0xB0` cc `0x06` | `0xB1` | n > 0 → n (1–63); n < 0 → 128 + n (65–127); never 0 or 64 |
  | deck knob | `0xB0` cc `0x16` | `0xB1` | `round(x × 127)` |
  | tempo fader (14-bit, input scale) | `0xB0` cc `0x09` = v >> 7, then cc `0x29` = v & 0x7F | `0xB1` | v 0–16383, centre 8192 = rate 0 |
  | load | `0x9F` note `0x02` | `0x9F` note `0x03` | down/up (`0x8F`) |
  | browse turn / push | `0xBF` cc `0x00`: 1 = down a row, 127 = up | | push `0x9F` note `0x06` |
  | crossfader / master gain / headphone gain | `0xBF` cc `0x08` / `0x0A` / `0x0C` | | `sevenBit(p)`: p = 0.5 → 64; p < 0.5 → round(p × 128); p > 0.5 → round(p × 126 + 1) |
  | refresh / take-over | `0x96` note `0x00` / `0x01`, vel `0x7F` | | |

  - **Releases are always Note Off with velocity 0.** Never send a Note On with velocity 0: IAC turns it into Note Off
    velocity `0x40`, and the hotcue handler would read 64 as a press.
- **MIDI, Mixxx → twin:**
  - Accept only LED statuses `0x87`–`0x8E` and `0x97`–`0x9E`, and the state statuses `0xBA`, `0xBB`, `0xBE`.
  - Drop everything else: it's an IAC echo of an input.
  - LED off = `0x8n nn xx` or `0x9n nn 00`. An LED's input status is `(ch − 8) & 0x0F`.
  - 14-bit state = MSB at cc N, then LSB at cc N+32. Combine on the LSB.
  - State CCs as in protocol v1, plus global cc 5/37 master gain and cc 6/38 headphone gain.
  - **Global cc 7 = brain state valid** (added in the brain-commands final fix wave).
    - Follow and draw per-deck cc 4/36, 9, 10 and 14 and global cc 2 only while cc 7 = 1.
    - While cc 7 = 0, keep the last values, don't let the knob follow, and show `brain state: stale` in STATE.
  - A passive Mixxx engine drops releases for presses it didn't accept, so the startup releases are harmless while the
    board owns the brain.
  - Draw SAMPLER pads 2–4 from cc 9 (0 dark, 1 lit, 2 blink every 250 ms), cc 14 (≠ 0 lit) and global cc 2 (≠ 0 lit).
  - Global cc 4 ≠ 1 → STATE warning `protocol mismatch`.
- **Timing and feel values** (starting points; tune by ear with the user):
  - knob ramp: full turn in 1.5 s (Shift: 6 s);
  - knob spring: from centre to full side in 0.6 s while held (Shift: 2.4 s), and back to 0.5 at once on release;
  - crossfader ramp: full travel in 2.0 s (Shift: 8 s); cut = 0 or 1 at once while held, back to the previous position
    on release;
  - gain ramp: full range in 3 s;
  - nudge: ±4 jog ticks every 8 ms while held (Shift: ±12), sent untouched (no jog touch);
  - tempo step: 64 input units per tap (Shift: 512). "+" is the direction that raises BPM. With Mixxx's default slider
    direction that is a lower v; live-check it;
  - follow rule: a continuous control adopts Mixxx's fed-back value unless the user touched it in the last 300 ms;
  - quit guard window: 1.0 s;
  - the ramp/tick clock runs at 8 ms; jog sends happen at least every 4 ms while ticks are pending.
- **Jog** (spec §3.4):
  - 720 ticks/rev; 400 ticks/s at normal speed; click-drag gives 2 ticks per degree;
  - trackpad: `ticksPerMm` = 2.3 on the x axis, right = forward;
  - the release speed is the movement over the last 40 ms (0 if still for 40 ms or more);
  - backspin starts below −1.5 rev/s and ends below 0.3 rev/s;
  - coast ticks are scaled by 0.25 and sent untouched.

  | Preset | τ (s) | μ (rev/s²) | stop below (rev/s) | top (rev/s) | backspin × |
  |---|---|---|---|---|---|
  | FLX4 (default) | 0.8 | 0.6 | 0.03 | 5 | 1.5 |
  | heavy | 1.2 | 0.4 | 0.03 | 5 | 1.5 |
  | light | 0.5 | 0.9 | 0.03 | 5 | 1.0 |
  | vinyl | 1.6 | 0.3 | 0.02 | 6 | 2.5 |

- **Key map: approved by the user on 2026-11-22, as drafted.**
  - PAD MODE: a tap cycles the modes (the user confirmed this on the board).
  - Hold + CUES pad = clear, per the Mixxx manual and the stock mapping's comment. The user has never tried it; check it
    on the board in Task 12.
  - ⌃ chords always pass through to Mixxx, so `Custom.kbd.cfg` (⌃Q/⌃P Brake Out, ⌃ stem mutes) keeps working.
  - ⌘ is never a DJ key, apart from the quit guard.
  - **Both layouts:**

    | Key | Action |
    |---|---|
    | T / Y | PLAY deck 1 / deck 2 |
    | G / H | CUE deck 1 / deck 2 (held = cue preview, as on the board) |
    | B / N | SYNC deck 1 / deck 2 |
    | 5 / 6 | LOAD deck 1 / deck 2 |
    | ← / → | crossfader ramp (Shift = fine); ⌥← / ⌥→ = cut to that side while held |
    | ↑ / ↓ | browse (Shift = 10 rows); Return = browse push |
    | Tab or ' | PAD MODE: tap = next mode (CUES → AUTO → MANUAL → SAMPLER, both decks); hold + CUES pad = clear that hotcue |
    | - / = and [ / ] | master gain − / +, and headphone gain − / + (ramp) |
    | ` | cheat sheet |
    | \ | STATE/LOG show/hide |
    | Caps Lock | layout: off = faithful, on = all-at-once (its light shows it) |
    | left ⌥ / right ⌥, tapped alone | platter mode deck 1 / deck 2 (tap the lit one again: off) |

  - **Faithful (Caps Lock off)**, deck 1 / deck 2:
    - pads 1–4: A S D F / J K L ;
    - knob: Q spring ←, W ramp ←, E ramp →, R spring → / the same pattern on U I O P (Shift = fine);
    - tempo: 1 nudge −, 2 nudge +, 3 step −, 4 step + / 7 step −, 8 step +, 9 nudge −, 0 nudge + (nudges on the outside,
      mirrored; Shift = strong/big);
    - PFL: Z / /;
    - direct modifiers fire a mode's pad without switching: Shift + pad = SAMPLER, ⌥ + pad = MANUAL (stems),
      ⌥⇧ + pad = AUTO. A pad alone uses the current PAD MODE.
  - **All-at-once (Caps Lock on)**, 4 rows × 4 keys per deck, pad 1 → 4 from left to right:
    - CUES on 1 2 3 4 / 7 8 9 0;
    - AUTO on Q W E R / U I O P;
    - MANUAL on A S D F / J K L ;
    - SAMPLER on Z X C V / M , . /;
    - ⌥ + the number row or the Q row gives back the faithful tempo or knob keys;
    - PFL is on the STATE/LOG panel and the mouse only.

## Review Focus
1. **Mixxx's search box has focus:** every key must type normally, including Caps Lock capitals, until Esc or Return
   leaves the field. Test in Task 6 (state machine) and Task 9 (AX wiring, live).
2. **A key-up is lost** (focus switch mid-hold, or a dropped release): a held spring knob or crossfader cut must not
   stick. The watchdog releases it and logs `lost key-up`. Test in Tasks 6 and 9.
3. **The twin is restarted mid-set while Mixxx plays:** it must not jump the knob, crossfader or tempo. On connect it
   sends releases for every momentary input, then a refresh, and adopts the fed-back values before it sends any
   continuous value. Test in Tasks 3 and 4.
4. **The board owns the brain** (global cc 3 = 1): the inputs are ignored by Mixxx's gate, so the twin shows a PASSIVE
   banner with a take-over button, and still mirrors lights and state. Test in Task 4 (model) and Task 7 (view state).
5. **The IAC bus disappears or reappears** (Audio MIDI Setup toggled): the twin reconnects with no restart and shows
   `MIDI link down` until then. Test in Task 3 (fake notifications).

---

### Task 1: Package scaffold and the platform spike (multitouch, AX focus, cursor freeze, keys)

**Files:**
- Create: `Package.swift`, `src/twin/TwinCore/TwinCore.swift` (a version constant), `src/twin/TwinSpike/main.swift`
  (+ helpers), `tests/twin/TwinCoreTests/SmokeTests.swift`, `scripts/test_twin.sh`.

**Interfaces:**
- Produces:
  - targets `TwinCore`, `TwinMIDI`, `TwinUI`, `TwinSystem` (libraries), `DJTwin` and `TwinSpike` (executables), and
    `TwinCoreTests`, `TwinUITests` (tests). Targets with no code yet get one placeholder file;
  - `scripts/test_twin.sh` runs `swift test` from the repo root and exits non-zero on any failure.
- `TwinSpike <mode>`. Each mode prints timestamped lines and a summary, then exits after 20 s:
  - `multitouch`:
    - `dlopen("/System/Library/PrivateFrameworks/MultitouchSupport.framework/MultitouchSupport")`, then
      `MTDeviceCreateDefault`, `MTRegisterContactFrameCallback`, `MTDeviceStart(dev, 0)`. Use the C struct layout from
      OpenMultitouchSupport (MIT) as the reference;
    - print finger count changes with ms timestamps, the frame rate, and `MTDeviceGetSensorSurfaceDimensions`.
  - `ax-focus`: poll Mixxx's `kAXFocusedUIElementAttribute` every 100 ms, and print role and subrole changes. Also try
    `AXObserver` with `kAXFocusedUIElementChangedNotification` and print whether it fires.
  - `freeze`: a `.cghidEventTap` tap that drops `mouseMoved` and `leftMouseDragged` for 10 s. Print the summed
    `mouseEventDeltaX`/`Y`, and ask the user whether the cursor moved.
  - `keys`: a tap on keyDown/keyUp/flagsChanged. Print the key code, autorepeat and flags, including the device masks
    `0x20` (left ⌥) and `0x40` (right ⌥) and `alphaShift`.

- [ ] **Step 1:** Write `Package.swift` and the placeholders, and `SmokeTests.testVersion` (asserts
  `TwinCore.version == "1"`). Run `scripts/test_twin.sh`. Expected: 1 test passes.
- [ ] **Step 2:** Write `TwinSpike`. Run `swift build --product TwinSpike`. Expected: it builds.
- [ ] **Step 3: Commit** `chore(twin): Swift package scaffold and platform spike`.
- [ ] **Step 4 (controller with the user; not a subagent).** With Mixxx frontmost, run each mode from Terminal.
  Terminal needs Accessibility. Record a verdict per question in HANDOFF.md:
  - does multitouch deliver touch-down and lift-off within one frame, at what rate, and with what permission?
  - is the search-box focus visible through AX, and does the notification fire?
  - does the cursor stay frozen while the deltas still arrive?
  - are left and right ⌥ told apart?
- [ ] **Step 5 (gate).** Act on the verdicts:
  - multitouch fails → Task 9 uses the movement fallback (touch starts on the first movement and ends after 150 ms
    still), and the controller tells the user that holding the record still isn't possible;
  - AX focus fails → stop and ask the user (typing mode needs another trigger);
  - freeze fails → ask the user whether a moving cursor in platter mode is acceptable.

### Task 2: Protocol v1 codec, feedback decoder and the 1:1 coverage check

**Files:**
- Create: `src/twin/TwinCore/Protocol.swift`, `src/twin/TwinCore/MixxxState.swift`.
- Test: `tests/twin/TwinCoreTests/ProtocolTests.swift`, `FeedbackTests.swift`, `CoverageTests.swift`.

**Interfaces:**
- Produces:
  - `struct MidiMessage: Equatable { status, data1, data2: UInt8 }`.
  - `enum Deck: Int { case one = 1, two = 2 }`.
  - `enum PadMode: Int, CaseIterable { case cues, auto, manual, sampler }`.
  - `enum TwinInput: Equatable`, with these cases:
    - `play`, `cue`, `sync`, `pfl`, `load` (each `(Deck, down: Bool)`);
    - `pad(Deck, PadMode, Int, down: Bool)` and `padClear(Deck, Int, down: Bool)`;
    - `jogTouch(Deck, down: Bool)` and `jogTicks(Deck, Int)`;
    - `knob(Deck, Double)` and `tempo(Deck, Int)`;
    - `crossfader(Double)`, `masterGain(Double)`, `headGain(Double)`;
    - `browse(Int)`, `browsePush(down: Bool)`, `refresh`, `takeOver`.
  - `enum ProtocolV1`:
    - `static func encode(_: TwinInput) -> [MidiMessage]`. Exact bytes per the Global Constraints table. `jogTicks`
      with |n| > 63 splits into several messages; `browse(n)` sends |n| messages;
    - `static func sevenBit(_ p: Double) -> UInt8`.
  - `struct DeckState`:
    - `tempoFader`, `bpm`, `timeLeft`, `knob`, `key`, `phrase`, `bar`, `beat`, `knobMode`, `echo`, `stemCount`,
      `trackLoaded`, `phraseStart` — all optionals until first heard;
    - `func led(_ note: UInt8, padStatus: Bool) -> Bool`.
  - `struct MixxxState`:
    - `decks: [Deck: DeckState]`;
    - `crossfader`, `smartFade`, `owner`, `version`, `masterGain`, `headGain`;
    - `mutating func apply(_: MidiMessage) -> [StateChange]`. It returns what changed, for the LOG and for
      expectations; it drops echoes; it treats Note Off as off.
  - `enum StateChange: Equatable { case led(status: UInt8, note: UInt8, on: Bool), deck(Deck, field: String, value: Double), global(field: String, value: Double) }`.
  - `func samplerPadLit(_ deck: Deck, _ i: Int, state: MixxxState, now: TimeInterval) -> Bool`: the pad 2–4 rule.

- [ ] **Step 1: Write the failing tests.**
  - `ProtocolTests`:
    - one assertion per table row;
    - jog ticks +1 → `B0 06 01`, −1 → `B0 06 7F`, +63 → `3F`, +100 → `[3F, 25]`;
    - tempo 8192 → `B0 09 40`, `B0 29 00`; tempo 12287 → `5F`, `7F`;
    - `sevenBit`: 0 → 0, 0.5 → 64, 1 → 127, and 0.25 → 32;
    - a release is `0x80…` with velocity 0.
  - `FeedbackTests`:
    - `9C 34 7F` then `8C 34 40` → `led` on, then off;
    - `98 00 7F` then `98 00 00` → on, then off;
    - `BA 04 5F`, `BA 24 7F` → knob 12287/16383, applied only after the LSB;
    - `90 00 7F` (an echo) → no change;
    - `BE 04 02` → version 2 and a `protocol mismatch` flag;
    - the pad 2–4 rule: cc 9 = 2 blinks (lit at t = 0, dark at 0.25 s, lit at 0.5 s).
  - `CoverageTests`: parse `src/mapping/Numark_DJ2GO2_Touch_FX.midi.xml` (path from `#filePath`). For each of its
    116 input `(status, midino)` pairs, some `TwinInput` encodes to it. A Note Off status counts as covered by that
    input's release.
- [ ] **Step 2: Run `scripts/test_twin.sh`.** Expected: these FAIL to compile or fail.
- [ ] **Step 3: Implement** `Protocol.swift` and `MixxxState.swift` to the Interfaces.
- [ ] **Step 4: Run `scripts/test_twin.sh`.** Expected: all PASS.
- [ ] **Step 5: Commit** `feat(twin): protocol v1 codec, feedback decoder, 1:1 input coverage`.

### Task 3: CoreMIDI link on "IAC Driver Bus 1"

**Files:**
- Create: `src/twin/TwinCore/MidiLink.swift` (the protocol and `LinkSession`; pure, so they're testable),
  `src/twin/TwinMIDI/IACLink.swift` (CoreMIDI; it depends on TwinCore).
- Test: `tests/twin/TwinCoreTests/LinkSessionTests.swift` (fake link).

**Interfaces:**
- Consumes: `MidiMessage`, `ProtocolV1`.
- Produces:
  - `protocol MidiLink: AnyObject`:
    - `var isUp: Bool { get }`;
    - `func send(_: [MidiMessage])`;
    - `var onReceive: ((MidiMessage) -> Void)? { get set }`;
    - `var onLinkChange: ((Bool) -> Void)? { get set }`.
  - `final class IACLink: MidiLink`, `init(portName: String = "IAC Driver Bus 1")`:
    - a CoreMIDI client with one input and one output port;
    - finds the source and destination by display name, and re-finds them on `kMIDIMsgSetupChanged`;
    - receives MIDI 1.0 (`MIDIInputPortCreateWithProtocol(._1_0)`), and parses running status and multi-message packets;
    - delivers on the main queue.
  - `final class LinkSession` (in TwinCore, link-agnostic):
    - `init(link: MidiLink)`;
    - on every link-up it sends `startupReleases()`, then `refresh`;
    - `startupReleases()` = Note Off for play, cue, sync, PFL, jog touch, all 16 pad notes and 4 clear notes per deck,
      load ×2 and browse push.

- [ ] **Step 1: Write the failing tests.** With a `FakeLink`:
  - link-up → the first messages are the releases (count = 2 × (5 + 16 + 4) + 2 + 1 = 53), then `96 00 7F`;
  - link down, then up again → the same again;
  - no sends while down.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `MidiLink`, `IACLink`, `LinkSession`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5 (controller, live, Mixxx closed).** Using a tiny `TwinSpike loopback` mode:
  - send `84 01 00` and `B0 06 7F` on the bus, and read them back on the bus;
  - expected: the same bytes come back. This proves Note Off velocity 0 survives IAC;
  - record the result in HANDOFF.md.
- [ ] **Step 6: Commit** `feat(twin): CoreMIDI IAC link with reconnect; startup releases + refresh`.

### Task 4: Twin model: controls, ramps, springs, follow rule, PAD MODE

**Files:**
- Create: `src/twin/TwinCore/TwinModel.swift`, `src/twin/TwinCore/Continuous.swift`.
- Test: `tests/twin/TwinCoreTests/TwinModelTests.swift`.

**Interfaces:**
- Consumes: `TwinInput`, `ProtocolV1`, `MixxxState`, `LinkSession` (sending through a closure).
- Produces:
  - `enum ContinuousControl: Hashable { case knob(Deck), tempo(Deck), crossfader, masterGain, headGain }`.
  - `enum Button: Hashable { case play(Deck), cue(Deck), sync(Deck), pfl(Deck), load(Deck), browsePush }`.
  - `final class TwinModel`:
    - `init(send: @escaping ([MidiMessage]) -> Void, now: @escaping () -> TimeInterval)`;
    - `var state: MixxxState`, `var padMode: PadMode`, and `var padModeHeld: Bool`;
    - `func value(_: ContinuousControl) -> Double`. The local value is 0–1; for tempo it is v/16383;
    - `func button(_: Button, down: Bool)`;
    - `func pad(_ deck: Deck, _ i: Int, mode: PadMode?, down: Bool)`. If `mode` is nil it uses `padMode`. While
      `padModeHeld && padMode == .cues && mode == nil`, it sends `padClear`;
    - `func padModeKey(down: Bool)`: a release within 300 ms with no pad in between = next mode; held = `padModeHeld`;
    - `func ramp(_: ContinuousControl, direction: Int, fine: Bool)`: direction −1/0/+1; 0 stops;
    - `func spring(_ deck: Deck, side: Int, held: Bool, fine: Bool)`: −1 left, +1 right;
    - `func cut(side: Int, held: Bool)`;
    - `func nudge(_: Deck, direction: Int, strong: Bool, held: Bool)`;
    - `func tempoStep(_: Deck, direction: Int, big: Bool)`;
    - `func set(_: ContinuousControl, _ x: Double)` (mouse and scroll);
    - `func scroll(_: ContinuousControl, delta: Double)`;
    - `func feedback(_: MidiMessage)`;
    - `func tick()`: call every 8 ms. It advances the ramps, springs and nudges, and sends only values whose 7-bit or
      14-bit encoding changed;
    - `func takeOver()`;
    - `var passive: Bool { state.owner == 1 }`;
    - `func releaseAll()`: releases every held button and pad; springs and cuts return.
  - The follow rule and every timing value come from the Global Constraints.

- [ ] **Step 1: Write the failing tests** (fake clock, collecting the sent messages):
  - the knob ramp reaches 1.0 after 1.5 s of ticks (±1 tick), and sends at most one `B0 16` per distinct 7-bit value;
  - spring: right held 0.6 s → `B0 16 7F`; released → `B0 16 40` at once;
  - cut: right held → `BF 08 7F`; released → the previous position;
  - follow:
    - feedback knob 0.75 with no touch → `value(.knob(.one)) == 0.75`, and nothing is sent;
    - a ramp touched 100 ms ago ignores feedback;
  - restart safety: a ramp or spring on a control with no fed-back value yet sends nothing for up to 200 ms, waiting for
    the refresh to bring the value. It then starts from that value, or, if none came, from 0.5 (knob, crossfader,
    gains) or 8192 (tempo). Test both paths;
  - PAD MODE: a tap cycles CUES → AUTO → MANUAL → SAMPLER → CUES. Held + pad 2 in CUES → `94 0A 7F`, then `84 0A 00`;
  - tempo step "+" lowers v by 64 (Shift: 512), clamped to 0–16383;
  - `passive` follows global cc 3; `takeOver()` sends `96 01 7F`;
  - `releaseAll()` while cue and pad 3 are held → `80 01 00`, `84 03 00`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(twin): twin control model with ramps, springs, follow rule and PAD MODE`.

### Task 5: Jog model (touch, scratch, release, coast, backspin, presets)

**Files:**
- Create: `src/twin/TwinCore/JogModel.swift`.
- Test: `tests/twin/TwinCoreTests/JogModelTests.swift`.

**Interfaces:**
- Consumes: `TwinInput.jogTouch` and `.jogTicks`, via a `send` closure.
- Produces:
  - `struct JogPreset { tau, mu, stopBelow, topSpeed, backspinGain: Double; static let flx4, heavy, light, vinyl }`.
  - `final class JogModel`:
    - `init(deck: Deck, preset: JogPreset, send: @escaping ([TwinInput]) -> Void, now: @escaping () -> TimeInterval)`;
    - `func touch()`: catches a coasting platter (ω = 0) and sends touch-down;
    - `func move(ticks: Double)`: fractional; the remainder carries;
    - `func release()`;
    - `func tick()`: call at ≥ 250 Hz. It flushes pending ticks (each message clamped to ±63) and integrates the coast,
      `dω/dt = −ω/τ − μ·sign(ω)`;
    - `var angle: Double` (rev, for drawing) and `var omega: Double` (rev/s);
    - `static func ticks(forDegrees: Double) -> Double` (× 2) and `static func ticks(forMm: Double) -> Double` (× 2.3).
  - **Release rules:**
    - ω = movement over the last 40 ms;
    - if ω < −1.5 rev/s: stay touched, and feed coast ticks × `backspinGain` as scratch ticks until |ω| < 0.3, then
      touch-up;
    - otherwise touch-up at once, and send coast ticks × 0.25 untouched until |ω| < `stopBelow`;
    - |ω| is capped at `topSpeed`.

- [ ] **Step 1: Write the failing tests:**
  - 1000 calls of `move(0.3)` → the ticks sent sum to exactly 300;
  - no message ever has |value| > 63;
  - release after 40 ms still → no coast ticks;
  - a forward flick at 2 rev/s → touch-up first, then untouched ticks summing to ≈ 0.25 × the coast integral (±5%), with
    ω falling below 0.03 within the FLX4 coast time;
  - a backward flick at −3 rev/s → no touch-up until |ω| < 0.3, and negative scratch ticks;
  - `touch()` during a coast → ω = 0, and touch-down is sent;
  - presets: the vinyl coast lasts longer than FLX4, which lasts longer than light.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(twin): FLX-style jog model with coast, backspin and presets`.

### Task 6: Key map and key engine (layouts, modifiers, ⌥ toggle, typing mode, quit guard, watchdog)

**Files:**
- Create: `src/twin/TwinCore/KeyMap.swift` (the data, one table per layout), `src/twin/TwinCore/KeyEngine.swift`.
- Test: `tests/twin/TwinCoreTests/KeyEngineTests.swift`.

**Interfaces:**
- Consumes: `TwinModel`, `JogModel` (platter state only).
- Produces:
  - `enum KeyAction: Equatable`. One case per row of the Global Constraints key map, for example:
    - `.button(Button)`, `.pad(Deck, Int, PadMode?)`, `.padModeKey`;
    - `.knobSpring(Deck, Int)`, `.knobRamp(Deck, Int)`, `.nudge(Deck, Int)`, `.tempoStep(Deck, Int)`;
    - `.xfRamp(Int)`, `.xfCut(Int)`, `.gainRamp(ContinuousControl, Int)`, `.browse(Int)`;
    - `.cheatSheet`, `.stateLog`.
  - `struct KeyMap`:
    - `static func action(keyCode: UInt16, flags: KeyFlags, layout: Layout) -> KeyAction?`;
    - `static func label(for: KeyAction, layout: Layout) -> String` (for the cheat sheet and the key labels);
    - `enum Layout { case faithful, allAtOnce }`;
    - `KeyFlags` holds `shift`, `option`, `control`, `command` and `capsLock`, and which side each modifier is on.
  - `final class KeyEngine`:
    - `init(model:, platter: (Deck?) -> Void, ui: (UIEvent) -> Void, now:)`;
    - `func keyDown(code:flags:isRepeat:) -> Bool` and `func keyUp(code:flags:) -> Bool` (true = swallow);
    - `func flagsChanged(flags:) -> Bool`;
    - `var typing: Bool { get set }` (set by the AX watcher);
    - `var djActive: Bool { get set }` (Mixxx or the twin frontmost, and not typing);
    - `var anyDeckPlaying: () -> Bool`;
    - `func focusLost()`: everything is released, and the platter is let go;
    - `func held() -> Set<UInt16>`;
    - `func keyStillDown(_ code: UInt16, isDown: Bool)`: the watchdog verdict for a held key. Not down → release it,
      and `ui(.warning("lost key-up: …"))`.
  - `enum UIEvent: Equatable { case cheatSheet, stateLog, hud(String), warning(String), platter(Deck?) }`.
  - **Rules:**
    - ⌃ or ⌘ chords pass through (return false). The one exception is ⌘Q or ⌘W while `anyDeckPlaying()`: the first press
      is swallowed with `hud("⌘Q again within 1 s to quit — a deck is playing")`, and a second press within 1.0 s
      passes.
    - In typing mode, or when not `djActive`, every key passes.
    - Autorepeats of held DJ keys are swallowed and ignored.
    - ⌥ is a platter toggle only when no other key went down between its down and up. Left ⌥ → deck 1, right → deck 2.
      The same side again → off.
    - Caps Lock → layout. Its own event passes through, so the LED changes.

- [x] **Step 1 (controller gate, before any code):** done 2026-11-22. The user approved the key map as drafted and
  confirmed that a PAD MODE tap cycles.
- [ ] **Step 2: Write the failing tests:**
  - every key-map row maps as drafted in both layouts;
  - Shift + A in faithful → SAMPLER pad 1; ⌥ + A → MANUAL pad 1; ⌥⇧ + A → AUTO pad 1;
  - typing on → `keyDown` returns false for A, and the model gets nothing;
  - ⌃Q passes;
  - quit guard: ⌘Q while playing → swallowed plus the HUD; again after 0.5 s → passes; again after 1.5 s → swallowed;
  - ⌘Q while stopped → passes;
  - ⌥ tap alone → `platter(.one)`; ⌥ + ← → `xfCut`, with no toggle;
  - `focusLost` while a spring is held → the knob is back at 0.5 and pads are released;
  - `keyStillDown(…, isDown: false)` → released, plus the warning.
- [ ] **Step 3: Run.** Expected: FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(twin): key map and key engine`.

### Task 7: App shell and the schematic twin (full and strip forms, jog-centre display, cheat sheet)

**Files:**
- Create in `src/twin/TwinUI/`:
  - `TwinLayout.swift`: normalized rects per control, for both forms;
  - `TwinView.swift`: the CALayer tree;
  - `JogCentreLayer.swift`, `CheatSheetView.swift`, `Fonts.swift`.
- Create: `src/twin/DJTwin/main.swift`, `src/twin/DJTwin/AppDelegate.swift`.
- Test: `tests/twin/TwinUITests/LayoutTests.swift`, `SnapshotTests.swift`.

**Interfaces:**
- Consumes: `TwinModel`, `MixxxState`, `JogModel.angle`, `KeyMap.label`.
- Produces:
  - `enum TwinForm { case full, strip }`.
  - `enum ControlID: Hashable`: every drawn control:
    - per deck: jog, `pad(Int)` (1–4), `padCell(PadMode, Int)` (the 16-cell grid), PAD MODE, play, cue, sync, PFL,
      load, knob, pitch;
    - shared: browse, crossfader, master gain, headphone gain.
  - `struct TwinLayout { static func rects(_: TwinForm, _: KeyMap.Layout) -> [ControlID: CGRect] }`:
    - rects are in a unit space: full is 3.0 × 1.2, strip is 10 × 1;
    - take the full form's geometry from the Mixxx manual drawing,
      `https://raw.githubusercontent.com/mixxxdj/manual/2.6/source/_static/controllers/numark_dj2go2_touch.svg`
      (positions only; draw our own wireframe).
  - **Pad area by layout** (user decision 2026-11-22):
    - `faithful`: the board's 4 pads per deck, showing the current PAD MODE (with the mode name);
    - `allAtOnce`: the same area becomes a 4 × 4 grid per deck (rows CUES, AUTO, MANUAL, SAMPLER, top to bottom, each
      labelled). Every cell shows its own light live, and its key label (1–4/7–0, Q–R/U–P, A–F/J–;, Z–V/M–/);
    - toggling Caps Lock switches the area within one display-link frame.
    The SAMPLER row's pads 2–4 follow the state-CC rule (pad 2 blinks in Echo).
  - `final class TwinView: NSView`:
    - `init(model:, form:)`;
    - `func update()`: call from the display link (`NSView.displayLink`); it changes layers only when a value changed;
    - `func hit(_ p: CGPoint) -> ControlID?`.
  - **Look:**
    - 1 px outlines (`lineWidth = 1 / backingScaleFactor`);
    - LEDs are solid fills;
    - every control has a number (value, mode or count) and its key label for the current layout;
    - the platter rotates by `JogModel.angle`;
    - `PLATTER D1`/`D2` is shown large when platter mode is on;
    - a PASSIVE banner with a `TAKE OVER` hit area when `model.passive`.
  - **Jog-centre display:** phrase / bar / beat, BPM, key (Camelot, from cc 5 via the 0–24 Mixxx key table), time left
    (`m:ss`), and the knob mode name.
  - **App:**
    - `NSPanel` with `[.nonactivatingPanel, .titled, .resizable]`, `becomesKeyOnlyIfNeeded = true`, `level = .floating`;
    - a status-bar item with a menu: Show/Hide STATE/LOG, Form → Full/Strip, Jog preset → 4 presets, Take over, Quit;
    - fonts registered at launch.

- [ ] **Step 1: Write the failing tests:**
  - `LayoutTests`: for both forms × both layouts:
    - every drawn `ControlID` has a rect inside the unit bounds, and no two rects overlap;
    - pads 1–4 go left to right;
    - `faithful` has 4 `pad` rects and no `padCell` per deck; `allAtOnce` has 16 `padCell` rects and no `pad`, with
      CUES at the top;
  - `SnapshotTests`, extra: a full-form `allAtOnce` render with stems 1, 2 and 4 audible and a hotcue 3 LED lit. The
    MANUAL-row cells 1, 2 and 4 and the CUES-row cell 3 are lit;
  - `SnapshotTests`:
    - render `TwinView` offscreen (`CALayer.render(in:)`) for full at 1500 × 600 and strip at 2000 × 200, with a
      fixture state (deck 1 playing, knob 0.75, Echo mode, P5·8·4);
    - write the PNGs to `build/snapshots/`;
    - assert that the image isn't blank and that the play-LED pixel for deck 1 is lit.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the views and the app shell.
- [ ] **Step 4: Run.** Expected: PASS. Then look at both PNGs (Read the image files) and fix anything misdrawn.
- [ ] **Step 5: Commit** `feat(twin): schematic twin views (full + strip), jog centre, cheat sheet, app shell`.

### Task 8: Mouse and trackpad on the twin (clicks, drags, platter drag, scroll)

**Files:**
- Modify: `src/twin/TwinUI/TwinView.swift`. Create: `src/twin/TwinUI/PointerController.swift`.
- Test: `tests/twin/TwinUITests/PointerTests.swift`.

**Interfaces:**
- Consumes: `TwinView.hit`, `TwinModel`, `JogModel`.
- Produces `final class PointerController`, with `mouseDown(at:)`, `mouseDragged(to:)`, `mouseUp()`, and
  `scroll(at:, deltaY:, phase:, momentumPhase:)`. The rules:
  - buttons and pads: press on down, release on up;
  - knobs and faders: vertical drag, 200 pt = full range, starting from the current value;
  - platter: angular drag around its centre at 2 ticks/degree; touch on down, release on up;
  - scroll over a knob or fader: finger phase only (an event with a momentum phase is ignored), 1 pt = 1/300 of the
    range;
  - scroll over a platter: an outer-ring nudge (untouched ticks, 1 pt = 1 tick), momentum allowed;
  - a click on `TAKE OVER` → `model.takeOver()`.
- [ ] **Step 1: Write the failing tests:**
  - a drag of 90° on the deck 1 platter sends ticks summing to 180;
  - a scroll with `momentumPhase` set over the knob changes nothing;
  - a vertical drag of 100 pt on the crossfader moves it by 0.5;
  - pad down/up sends on/off.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(twin): mouse and trackpad on the twin`.

### Task 9: System input: event tap, typing mode, watchdog, platter mode

**Files:**
- Create in `src/twin/TwinSystem/`:
  - `EventTap.swift`: CGEventTap, frontmost gating, re-enable;
  - `FocusWatcher.swift`: frontmost app plus AX typing;
  - `KeyWatchdog.swift`;
  - `TouchSource.swift`: the multitouch source and the movement fallback, chosen by the Task 1 verdict.
- Modify: `src/twin/DJTwin/AppDelegate.swift` (wiring).
- Test: `tests/twin/TwinCoreTests/TouchFallbackTests.swift` (the fallback's pure logic). The rest is live-tested.

**Interfaces:**
- Consumes: `KeyEngine`, `JogModel`, `TwinModel`.
- Produces:
  - `EventTap.start(engine:)`:
    - a `.cghidEventTap` tap for key events, plus mouse moved/dragged/down/up only while platter mode is on;
    - it swallows when the engine says so;
    - on `.tapDisabledByTimeout`/`ByUserInput` it calls `CGEvent.tapEnable(…, true)` and logs a warning.
  - `FocusWatcher`:
    - sets `engine.djActive` and `engine.typing`;
    - frontmost comes from `NSWorkspace.didActivateApplicationNotification`;
    - typing = Mixxx's AX focused element role ∈ {`AXTextField`, `AXTextArea`, `AXComboBox`, `AXSearchField`}, using
      the mechanism the spike proved (observer or 150 ms poll).
  - `KeyWatchdog`: every 100 ms, `CGEventSource.keyState(.hidSystemState, key:)` for each `engine.held()` key →
    `keyStillDown`.
  - `protocol TouchSource { var onTouch: ((Bool) -> Void)?; var onMove: ((Double /* mm, x */) -> Void)? }`, with two
    implementations:
    - `MultitouchSource`: the first finger down → true, the last finger up → false, x movement in mm from the sensor
      dimensions;
    - `MovementFallback`: fed `mouseEventDeltaX`; it touches on the first movement and releases after 150 ms still.
  - Platter mode on (from `KeyEngine`): the touch source drives `JogModel` for that deck, and mouse events are
    swallowed. It ends on ⌥ again, `focusLost`, or the twin quitting.
  - Accessibility: on launch, `AXIsProcessTrustedWithOptions(prompt: true)`. If it isn't trusted, STATE shows
    `Accessibility: not granted` and the keys are off.
- [ ] **Step 1: Write the failing test.** `MovementFallback`: deltas at t = 0, 10, 20 ms, then none →
  `touch(true)` at 0, `touch(false)` at 170 ms ± one 10 ms tick.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** all four files and the wiring.
- [ ] **Step 4: Run.** Expected: PASS. `swift build` is clean.
- [ ] **Step 5: Commit** `feat(twin): event tap, typing mode, key watchdog, platter mode`.

### Task 10: STATE/LOG debugger window

**Files:**
- Create: `src/twin/TwinCore/ActionLog.swift`, `src/twin/TwinUI/DebuggerWindow.swift`.
- Test: `tests/twin/TwinCoreTests/ActionLogTests.swift`.

**Interfaces:**
- Consumes: `StateChange`, `TwinModel`, `KeyEngine` UI events, `MidiLink.isUp`, and the camera's status:
  `NSRunningApplication` with bundle id `local.dj.camera`.
- Produces `final class ActionLog`:
  - `init(now:)`;
  - `func input(_ text: String, action: String, expect: Expectation?)`;
  - `func observe(_: [StateChange])`;
  - `func tick()`;
  - `var lines: [String]` (the last 500).
  - Line format: `HH:mm:ss.SSS  INPUT → ACTION → RESULT`, for example `21:14:11.250  P → ECHO kill d1 → ✓ p5.8.4`.
  - `struct Expectation { match: (StateChange) -> Bool; timeout: 0.5 }`: ✓ when matched, ✗ on timeout.
  - Warnings are lines starting `!`: lost key-up, MIDI link down, event tap disabled, quit blocked, protocol mismatch,
    passive.
- `DebuggerWindow`: a normal `NSWindow`, the IDE split.
  - STATE pane on the left, refreshed at 10 Hz:
    - per deck: play, BPM, rate, knob value and mode, pad mode, Phrase Start, echo or cut;
    - the crossfader, Smart Fade, key mode (DJ/typing), layout, camera, MIDI link, owner.
  - LOG on the right: monospace and auto-scrolling.
- [ ] **Step 1: Write the failing tests:**
  - a play expectation met by `led(0x98, 0x00, on)` within 0.2 s → a `✓` line;
  - not met → `✗` after 0.5 s;
  - 600 lines → 500 kept;
  - a warning line starts with `!`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(twin): STATE/LOG debugger window`.

### Task 11: Launcher, placement and packaging

**Files:**
- Create: `src/twin/TwinSystem/Launcher.swift`, `src/twin/TwinSystem/Placement.swift`,
  `src/twin/DJTwin/Info.plist`, `scripts/build_twin.sh`.
- Test: `tests/twin/TwinCoreTests/PlacementTests.swift` (the pure frame maths and setup detection).

**Interfaces:**
- Produces:
  - `enum Setup { case desk, g5, laptop; static func detect(screenNames: [String]) -> Setup }`:
    - "S34CG50" and "T24i" → desk;
    - a name containing "Odyssey G5" → g5;
    - else laptop.
  - `struct Placement { static func frames(setup:, screens: [(name: String, frame: CGRect)]) -> [Window: CGRect?] }`:
    - `enum Window { case twin, mixxx, camera, stateLog }`;
    - it follows the spec §3.1 table. A nil frame means hidden (laptop STATE/LOG);
    - laptop: the twin strip is 18% of the screen height at the bottom, Mixxx fills the rest, and the camera is a
      480 × 270 tile in the top-right corner;
    - a saved user frame for that setup wins.
  - `Launcher.run()`, at app launch:
    1. Check that CoreMIDI has "IAC Driver Bus 1" and "IAC Driver DJ Camera". If either is missing, show an alert with
       the Audio MIDI Setup steps.
    2. If Mixxx isn't running (`NSRunningApplication` `org.mixxx.mixxx`), open `/Applications/Mixxx.app` after the 2.6
       version check, and open the camera app at `UserDefaults cameraAppPath` (default
       `~/Desktop/songFiles/dj-camera/build/DJ Camera.app`) if it exists. Then wait up to 20 s for their AX windows,
       and place everything with AX `kAXPositionAttribute`/`kAXSizeAttribute`.
    3. If Mixxx was already running, place only the twin's own windows: a mid-set restart must not move Mixxx.
    4. On quit, and whenever the user moves a window, save the frames per setup in `UserDefaults`.
  - `scripts/build_twin.sh`:
    - `swift build -c release --product DJTwin`;
    - assembles `build/DJ.app`: `Contents/MacOS/DJTwin`, `Info.plist` (bundle id `local.dj.twin`, `LSUIElement`,
      `CFBundleName` DJ), and `Resources/Fonts/*.ttf`;
    - `codesign --force -s "DJ Twin Dev" build/DJ.app`;
    - if `security find-identity -v -p codesigning` lacks "DJ Twin Dev", exit 3 and print the Keychain Access steps
      (Certificate Assistant → Create a Certificate → Self Signed Root, Code Signing).
- [ ] **Step 1: Write the failing tests:**
  - detect: `["Color LCD"]` → laptop; `["Color LCD", "S34CG50", "LEN T24i-20"]` → desk;
    `["Color LCD", "Odyssey G5"]` → g5;
  - laptop frames on a 1512 × 982 point screen → the twin at y 0 with height ≈ 177, and Mixxx above it;
  - a saved frame overrides.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS. Without the identity, `scripts/build_twin.sh` exits 3 with the steps.
- [ ] **Step 5: Commit** `feat(twin): DJ launcher, per-setup placement, signed app bundle`.

### Task 12: Live session with the user (controller; not for a subagent)
- [ ] **Step 1:** The user creates the "DJ Twin Dev" certificate once, and adds the "DJ Camera" IAC port if the camera
  plan hasn't done that yet. Run `scripts/build_twin.sh`, open `build/DJ.app`, and grant Accessibility.
- [ ] **Step 2:** Run the 1:1 checklist: every key-map row, every on-screen control, and the PASSIVE and take-over
  flow (with the board if it's around). Log each in LOG. Expected: a ✓ for every expectation.
  - With the board, also: hold PAD MODE + a CUES pad. A listener sees notes `0x09`–`0x0C`, and the hotcue clears. If it
    doesn't, make the twin match what the board really does.
- [ ] **Step 3: Feel tests.** Jog presets, `ticksPerMm`, the ramp and spring times, nudge strength, scratching in
  platter mode. Change the Global Constraints values the user asks for, re-run the tests, rebuild.
- [ ] **Step 4:** A practice set of 20–30 minutes with no board. Collect the LOG warnings. Fix, or record as follow-ups.
- [ ] **Step 5:** Push, open the PR, and update HANDOFF.md (the spike verdicts, the tuned values, the key map as
  approved).
