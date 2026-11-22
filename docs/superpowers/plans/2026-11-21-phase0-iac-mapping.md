# Phase 0: No-Board Fix (IAC Virtual Mapping) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the user's custom DJ2GO2 Touch mapping on the macOS IAC bus, so the phrase counter, Smart Fade, knob modes,
Phrase Start and ⌃Q/⌃P Brake Out work without the board. Ship the MIDI protocol the Swift twin will speak.

**Architecture:**
- The three existing scripts stay the shared "brain" and gain four small hooks:
  - the jog resolution;
  - a sysex guard;
  - Smart Fade glide-yield and state;
  - the knob-mode echo state.
- A new owner module arbitrates which engine runs the brain (board vs virtual) through a skin-declared control.
- A new virtual adapter plus its XML runs the same brain on "IAC Driver Bus 1". It moves LED output to channels that
  never map as input, gates input while passive, accepts 14-bit tempo, and publishes extra state for the twin.
- Source of truth moves to the **dj-twin** repo (`~/Desktop/songFiles/dj-twin/`, `src/mapping/`), and a deploy script
  copies it into Mixxx.

**Tech Stack:**
- Mixxx 2.6 controller JS (legacy engine, `midi-components-0.0.js`), tested headlessly with JavaScriptCore `jsc`;
- bash deploy and test scripts;
- Python 3.12 + python-rtmidi 1.5.8, for the one live smoke test.

**Spec:** `/Users/samvrithbandi/Desktop/songFiles/.plans/virtual-dj-twin-spec.md` (§1 Architecture, §2 Phase 0, §3.4 Jog
model units, §7 Testing). Project facts: `/Users/samvrithbandi/Desktop/songFiles/HANDOFF.md`.

## Global Constraints
- Repo: `~/Desktop/songFiles/dj-twin` (git, work on branch `phase0-iac-mapping`). Every relative path in this plan is
  relative to that repo root. The camera lives in a separate repo (`dj-camera`) and is out of scope here.
- Target Mixxx 2.6.0-beta at `/Applications/Mixxx.app`. Never launch or touch `~/Mixxx-2.5.6-backup-2026-10-31/Mixxx 2.5.6.app`.
- Check "is Mixxx running" with `pgrep -fl -i mixxx`.
- Mixxx data dir:
  `$S = ~/Library/Containers/org.mixxx.mixxx/Data/Library/Application Support/Mixxx`.
  - Controllers: `$S/controllers/`.
  - Skin: `$S/skins/LateNightPhrase/skin.xml`.
  - Config: `$S/mixxx.cfg`.
- Write into `$S` only with Mixxx closed. Mixxx auto-reloads controller scripts on change, and it overwrites `mixxx.cfg` on
  exit.
- Before any write into `$S`, back up into `~/Mixxx-2.5.6-backup-2026-10-31/pre-iac-virtual-2026-11-21/`.
- The hardware mapping must keep behaving exactly as today. The existing harness (copied into the repo in Task 1) must
  stay all-PASS (150 checks today):
  `/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc tests/mapping/test_fx_pads.js -- /Applications/Mixxx.app/Contents/Resources/controllers src/mapping`
- Every JS file stays under 500 lines (CLAUDE.md).
- IAC device name: `IAC Driver Bus 1`. Mixxx config key: `IAC_Driver_Bus_1`.
- Jog for the virtual device (spec §3.4): `scratchEnable(deck, 720, 33+1/3, 1/8, 1/256)`. The hardware keeps 236.
- Arbitration control: `[PhraseCounter],brain_owner`, where 0 = none, 1 = board, 2 = virtual. The board wins at startup.
- MIDI protocol v1 (the twin plan consumes this verbatim):

  | Direction | Message | Meaning |
  |---|---|---|
  | twin → Mixxx | every DJ2GO2 input (statuses on channels 0, 1, 4, 5, 15; same notes/CCs) | as the hardware |
  | twin → Mixxx | `0xB0/0xB1` CC `0x09` MSB, then CC `0x29` LSB | 14-bit tempo fader (same orientation as hardware); always send both, MSB first |
  | twin → Mixxx | `0x96` note `0x00` vel `0x7F` | refresh: resend all lights + state |
  | twin → Mixxx | `0x96` note `0x01` vel `0x7F` | take over the brain (`brain_owner` = 2) |
  | Mixxx → twin | LEDs: hardware status with channel `(ch + 8) & 0x0F` (`0x90→0x98`, `0x91→0x99`, `0x94→0x9C`, `0x95→0x9D`, `0x9F→0x97`), same note and value | lights |
  | Mixxx → twin | LED off can arrive as Note Off (`0x8n nn xx`, any velocity; IAC delivers it that way). Treat `0x8n nn xx` and `0x9n nn 00` as off (live finding 2026-11-21) | lights |
  | Mixxx → twin | state CCs, deck 1 on `0xBA`, deck 2 on `0xBB` (14-bit = MSB at cc N, LSB at cc N+32) | 1/33 tempo fader position 0–16383 (input scale); 2/34 bpm×50; 3/35 time left in 0.1 s; 4/36 deck knob 0–16383; 5 key (0–24); 6 phrase+64; 7 bar; 8 beat; 9 knob mode (0 smart, 1 filter, 2 echo); 10 echo (0 idle, 1 engaged, 2 kill pending, 3 cut); 11 stem count; 12 track loaded; 14 Phrase Start (0 none, 1 this deck is the source, 2 this deck starts) |
  | Mixxx → twin | global state on `0xBE` | 1/33 crossfader 0–16383; 2 Smart Fade (0 off, 1 idle, 2 blending, 3 gliding, 4 yielded); 3 brain owner (0/1/2); 4 protocol version = 1; 5/37 `[Master]` gain 0–16383; 6/38 `[Master]` headGain 0–16383; 7 brain state valid (1 = the brain values listed below reflect the brain, else 0; additive, still version 1) |

  14-bit values are clamped to 0–16383; 7-bit values to 0–127. State is sent on change only, polled every 50 ms. A refresh
  clears the cache.

  **Valid while global cc 7 = 1.** Covers per-deck cc 4/36 (knob), 9 (knob mode), 10 (echo) and 14 (Phrase Start), global
  cc 2 (Smart Fade). cc 7 = 1 while the virtual engine owns the brain (these come from its own JS state), or while it is
  passive and the owner has published (`[PhraseCounter],brain_state` = 1; these come from the owner's published
  `[PhraseCounter]` controls). cc 7 = 0 before the owner's first publish and for up to 40 ms after a skin re-load (these
  are then not sent; keep the last values), or with an older skin without the state controls (these are then the virtual
  engine's own idle state). Twins draw SAMPLER pads 2–4 from cc 9 (0 dark, 1 lit, 2 blink 250 ms), cc 14 (≠ 0 lit) and
  global cc 2 (≠ 0 lit), not from their LED messages. All other values read Mixxx controls and are valid whoever owns the
  brain.
- No input entry in the virtual XML may use a status on channels 7–14, so Mixxx ignores its own IAC echoes.

## Review Focus
1. Board plugged in at launch while IAC is also enabled, either init order: the board must end up owner (1), and the
   virtual brain must be down (no second Smart Fade, counter or brake). Test in Task 3.
2. Board cable knocked out mid-set: the twin's take-over command must bring the virtual brain up, and the hardware engine
   must stand down cleanly (echo killed, Smart CFX slots on, Phrase Start disarmed, brake keys disconnected). Tested in
   Task 3 (hardware side) and Task 4 (command).
3. Mixxx reads its own IAC output back: no LED or state message may match an input entry, or LED-on would press play.
   Test in Task 4 (XML scan).
4. LateNightPhrase skin not active (no `[PhraseCounter]` controls): the virtual brain stays down, and global cc 3 reports
   0 so the twin can say why. Test in Task 5.
5. Twin started after Mixxx, or restarted mid-set: a refresh must resend every light and state value, including values
   that didn't change. Test in Task 5.

---

### Task 1: Bring the mapping into the project, with test and deploy scripts

**Files:**
- Create: `src/mapping/` with copies of the 4 files from `$S/controllers/` (`Numark_DJ2GO2_Touch_FX.midi.xml`,
  `_FX_scripts.js`, `_FX_transitions.js`, `_FX_knobmode.js`).
- Create: `scripts/test_mapping.sh`, `scripts/deploy_mapping.sh`.
- Create: `tests/mapping/stubs.js`.
- Create: `tests/mapping/test_fx_pads.js`, a verbatim copy of `~/Desktop/songFiles/tools/test_fx_pads.js` (leave the
  original in place).

**Interfaces:**
- Produces: `tests/mapping/stubs.js` defines globals `values`, `conns`, `leds`, `timers`, `stopped`, `brakes`, `stCalls`,
  `sent` (array of `{s, n, v}`), `sysex` (count), `scratch` (array of `scratchEnable` argument arrays), `k(g, c)`,
  `check(name, cond)`, `fakeNow`, `engine`, `midi`, `finish()` (prints `ALL TESTS PASSED` or `N TEST(S) FAILED`), and
  `loadBrain(SYS, SRC)` (loads common-controller-scripts, lodash, components, then the shared scripts in XML order).
  - The engine and midi stubs match `tests/mapping/test_fx_pads.js` lines 9–35, plus `sent`/`sysex`/`scratch` recording.
  - Leave `leds` keyed exactly as in the harness, so `"98:0"` means status 0x98, note 0x00.
- Produces: `scripts/test_mapping.sh` runs the harness plus every `tests/mapping/test_*.js` (passing `SYS SRC`). It exits
  non-zero if any output line starts with `FAIL` or any file lacks `ALL TESTS PASSED`.
- Produces: `scripts/deploy_mapping.sh [--dry-run]`:
  - refuses (exit 2, prints `Mixxx is running`) if `pgrep -fl -i mixxx` matches;
  - otherwise backs up `$S/controllers` to the Global Constraints backup folder (only if the folder doesn't exist yet);
  - copies `src/mapping/*` into `$S/controllers/`;
  - `--dry-run` prints the copy list only.

- [ ] **Step 1:** Copy the 4 files into `src/mapping/` and the harness into `tests/mapping/test_fx_pads.js`.
- [ ] **Step 2:** Run the harness against `src/mapping`. Expected: 150 `PASS` lines and `ALL TESTS PASSED`.
- [ ] **Step 3:** Write `tests/mapping/stubs.js`, plus a smoke test `tests/mapping/test_stubs.js` that calls
  `loadBrain`, `DJ2GO2Touch.init()`, and checks `sysex === 1` and `scratch.length === 0`.
- [ ] **Step 4:** Write `scripts/test_mapping.sh`. Run it. Expected: exit 0.
- [ ] **Step 5:** Write `scripts/deploy_mapping.sh`. Run `scripts/deploy_mapping.sh --dry-run`. Expected: it lists the
  4 files → `$S/controllers/`, with no writes.
- [ ] **Step 6:** Commit: `chore: bring DJ2GO2 mapping into the repo, with test and deploy scripts`.

### Task 2: Shared brain hooks: glide-yield, Smart Fade state, echo state, jog resolution, sysex guard

**Files:**
- Modify: `src/mapping/Numark_DJ2GO2_Touch_FX_transitions.js`: Smart Fade, lines ~291–457.
- Modify: `src/mapping/Numark_DJ2GO2_Touch_FX_knobmode.js`: add one method.
- Modify: `src/mapping/Numark_DJ2GO2_Touch_FX_scripts.js`: `init` line ~148 and `wheelTouch` line ~322.
- Test: `tests/mapping/test_brain_hooks.js`.

**Interfaces:**
- Produces:
  - `DJ2GO2Touch.SmartFade.state() -> 0|1|2|3|4`. 0 = disabled; 4 = yielded during the current transition; 3 = a glide
    exists and isn't finished (`glide && glideTimer`); 2 = blending (`active`); else 1.
  - `DJ2GO2Touch.SmartFade.yielded: boolean`.
  - `DJ2GO2Touch.KnobMode.prototype.echoState() -> 0|1|2|3`: 3 if `cutGain !== null`, 2 if `killAt !== null`, 1 if
    `echoOn`, else 0.
  - `DJ2GO2Touch.jogIntervalsPerRev` (default 236), used by `wheelTouch`'s `scratchEnable`.
  - `DJ2GO2Touch.ControllerStatusSysex` may be `null`; `init` skips `sendSysexMsg` when it is.
- **Glide-yield rule:**
  - `start()` resets `yielded = false` and records `glide.lastBpm` = the incoming deck's current `bpm`.
  - Each `glideTick()` first compares the incoming deck's current `bpm` with `glide.lastBpm`. A difference above 0.01 BPM
    means someone else changed tempo: set `yielded = true`, call `stopGlide()`, return.
  - After writing, set `glide.lastBpm` to the value written.
  - `start()` is not re-entered until `end()`, so the yield lasts for the rest of the transition.

- [ ] **Step 1: Write the failing tests** in `tests/mapping/test_brain_hooks.js`, using `loadBrain` and `init()`:
  - Setup: decks 1 and 2 playing, both synced; deck 1 at bpm 120 and deck 2 at bpm 120 with `file_bpm` 124; crossfader
    0.0, then moved to 0.3 so `update()` creates a glide.
  - `check("glide: own writes never yield", …)`: run 20 glide ticks, moving the crossfader to 0.6 between ticks. Expect
    `SmartFade.yielded === false`, deck 2 bpm strictly increasing, and `state() === 3`.
  - `check("glide: user tempo change yields", …)`: `values["[Channel2],bpm"] += 0.5`, then one tick. Expect
    `yielded === true`, `state() === 4`, and the bpm no longer written by the next update/tick (unchanged after 5 more
    ticks).
  - `check("glide: yield lasts until the transition ends", …)`: crossfader 0.7 → `update()`. Expect no new glide.
    Crossfader 1.0 (end), then 0.9 (a new transition, now from deck 2). Expect `yielded === false` and a glide created
    again if the tempo conditions hold.
  - `check("state: 0 off, 1 idle, 2 blending", …)`: test via `setEnabled(false)`, the fader at an end, and the fader mid
    with no glide (gap > 8%).
  - `check("echoState mapping", …)`: set `echoOn`, `killAt` and `cutGain` on `leftDeck.knobMode`. Expect 1, 2, 3; cleared,
    expect 0.
  - `check("jog: hardware 236", …)`: `leftDeck.wheelTouch(0, 6, 0x7F, 0x90)`. Expect `scratch[0]` to equal
    `[1, 236, 33+1/3, 1/8, 1/256]`.
  - `check("sysex guarded", …)`: reload with `ControllerStatusSysex = null` before `init()`. Expect `sysex === 0`.
- [ ] **Step 2:** Run `scripts/test_mapping.sh`. Expected: the new checks FAIL (`state is not a function`, etc.).
- [ ] **Step 3:** Implement the hooks per the Interfaces block.
- [ ] **Step 4:** Run `scripts/test_mapping.sh`. Expected: all PASS, and the harness still shows 150 PASS.
- [ ] **Step 5:** Commit: `feat(mapping): smart fade glide yields to the user; expose fade/echo state`.

### Task 3: Brain owner arbitration (board vs virtual)

**Files:**
- Create: `src/mapping/Numark_DJ2GO2_Touch_FX_owner.js`.
- Modify: `src/mapping/Numark_DJ2GO2_Touch_FX_scripts.js`: `init`, `startCounters` success branch, `shutdown`.
- Modify: `src/mapping/Numark_DJ2GO2_Touch_FX.midi.xml`: add `<file filename="Numark_DJ2GO2_Touch_FX_owner.js"/>` after
  knobmode.
- Modify: `tests/mapping/test_fx_pads.js`: one added `load(USR + "/Numark_DJ2GO2_Touch_FX_owner.js")` after the
  knobmode load.
- Modify: `tests/mapping/stubs.js`: `loadBrain` also loads `_owner.js`.
- Test: `tests/mapping/test_owner.js`.

**Interfaces:**
- Consumes: `SmartFade.init/shutdown`, `BrakeKeys.connect/shutdown`, `KnobMode.init/shutdown`, `PhraseStart.disarm`,
  `counterTimer` and `updateCounters` (existing).
- Produces:
  - `DJ2GO2Touch.Owner = { id: 1|2, active: boolean, owner(): number, onSkin(): void, claim(): void, brainUp(): void, brainDown(): void, conn }`.
  - `id` defaults to 1; the virtual adapter sets 2. The control is `[PhraseCounter],brain_owner`.
- **Rules:**
  - `init()`:
    - `id === 1`: start Smart Fade and the knob modes as today and set `active = true` (behaviour unchanged when the skin
      is missing);
    - `id === 2`: start nothing.
  - `startCounters()` success calls `Owner.onSkin()` instead of starting the counter timer and brake keys itself. Then:
    - `id 1`: `setValue(brain_owner, 1)` and `brainUp()`;
    - `id 2`: `brainUp()` and `setValue(…, 2)` only if `owner() === 0`, otherwise stay passive;
    - both: connect `brain_owner`. On a change to `id`, call `brainUp()`; on a change away from `id`, call `brainDown()`.
  - `brainUp()` is idempotent.
    - Only when going from inactive to active: `SmartFade.init()` and both knob modes' `init()`. The hardware is already
      active from `init()`, so it never re-inits them; that keeps the existing harness's LED and slot expectations.
    - Always: start the counter timer if it isn't running and the skin is up, call `BrakeKeys.connect()` if not connected,
      then set `active = true`.
  - `brainDown()` is idempotent: stop the counter timer, `SmartFade.shutdown()`, `BrakeKeys.shutdown()`, both knob modes'
    `shutdown()`, `PhraseStart.disarm()` if armed, then `active = false`.
  - `claim()` sets `brain_owner` to `id` and calls `brainUp()`; the virtual take-over command uses it.
  - `shutdown()`: if `owner() === id`, set `brain_owner` to 0, then shut down as today.
  - Don't rely on your own connection firing for your own `setValue`; call `brainUp()`/`brainDown()` directly.

- [ ] **Step 1: Write the failing tests.** `tests/mapping/test_owner.js` runs two scenarios in one file, resetting
  globals between them:
  - `check("hw: skin up -> owner 1, brain up, counter 40 ms timer, brake keys connected", …)`.
  - `check("hw: owner set to 2 externally -> brain down: smart fade conns removed, slots 111, phrase start disarmed, brake keys 0, counter timer stopped", …)`.
  - `check("virtual (Owner.id=2): skin up with owner 1 -> passive, no smart fade conns, no counter timer", …)`.
  - `check("virtual: skin up with owner 0 -> claims 2, brain up", …)`.
  - `check("both orders end with the board owning", …)`: simulate the virtual claiming 2 first, then the hardware's
    `onSkin` setting 1. The virtual engine's `brain_owner` connection fires and its brain goes down. (Review Focus 1.)
  - `check("virtual claim() after board owner -> owner 2, virtual up", …)`. (Review Focus 2.)
  - `check("hw without skin: smart fade still runs from init", …)`: the existing behaviour.
- [ ] **Step 2:** Run `scripts/test_mapping.sh`. Expected: FAIL (`DJ2GO2Touch.Owner` undefined).
- [ ] **Step 3:** Implement `_owner.js` and the hooks.
- [ ] **Step 4:** Run `scripts/test_mapping.sh`. Expected: all PASS; the harness still shows all 150 PASS (no change in
  timer counts).
- [ ] **Step 5:** Commit: `feat(mapping): brain owner arbitration between board and virtual device`.

### Task 4: Virtual adapter and XML

**Files:**
- Create: `src/mapping/Numark_DJ2GO2_Touch_Virtual.js`.
- Create: `src/mapping/Numark_DJ2GO2_Touch_Virtual.midi.xml`.
- Test: `tests/mapping/test_virtual.js`.

**Interfaces:**
- Consumes: `Owner` (Task 3); `jogIntervalsPerRev` and `ControllerStatusSysex` (Task 2).
- Produces:
  - `DJ2GO2Touch.Virtual.outStatus(status) -> number`: `(status & 0xF0) | (((status & 0x0F) + 8) & 0x0F)`.
  - `DJ2GO2Touch.Virtual.command(channel, control, value, status)`: on note `0x00` with value > 0, call
    `Feedback.refresh()`; on note `0x01`, call `Owner.claim()`. Never gated.
  - `DJ2GO2Touch.Virtual.crossfader`, `.masterGain`, `.headGain`: `(channel, control, value, status)` handlers that set
    `[Master]` `crossfader` / `gain` / `headGain` when `Owner.active`.
    - They call `setParameter(DJ2GO2Touch.Virtual.midiToParam(value))`, with
      `midiToParam(v) = v > 64 ? (v - 1) / 126 : v / 128`. That's Mixxx's own 7-bit conversion (HANDOFF "Mixxx 2.6
      facts"), so the result matches the hardware XML's `<normal/>` entries.
  - `DJ2GO2Touch.Virtual.gateInputs()`, called after the base `init`: wraps every deck component's `input` (via
    `forEachComponent`), `wheelTouch`, `wheelTurn` and `browseEncoder.input` so they run only when `Owner.active`.
- At load time, `Virtual.js`:
  - sets `Owner.id = 2`, `jogIntervalsPerRev = 720` and `ControllerStatusSysex = null`;
  - replaces `components.Component.prototype.send` with one that sends to `outStatus(this.midi[0])`;
  - wraps `DJ2GO2Touch.init` (base init, then `gateInputs()`, then `Feedback.start()` if `Feedback` is defined) and
    `shutdown` (`Feedback.stop()` first).
- **`Virtual.midi.xml`:**
  - the controller id is `DJ2GO2 Virtual`;
  - script files: lodash, components, the 4 shared files, `Numark_DJ2GO2_Touch_Virtual.js`, then
    `Numark_DJ2GO2_Touch_Virtual_feedback.js` (Task 5; until it exists, keep the line and guard on `Feedback` being
    defined);
  - controls: every entry from the hardware XML, except:
    - `0xBF 0x08`, `0x0A` and `0x0C` → the script handlers above;
    - `0xB0/0xB1 0x09` → `…tempoFader.inputMSB`, plus new `0x29` entries → `…tempoFader.inputLSB`;
    - plus `0x96 0x00` and `0x96 0x01` → `DJ2GO2Touch.Virtual.command`.

- [ ] **Step 1: Write the failing tests** in `tests/mapping/test_virtual.js`: `loadBrain`, then `load(SRC + "/Numark_DJ2GO2_Touch_Virtual.js")`,
  then `init()`.
  - `check("leds remapped: play d1 -> 98:0, smart fade pad4 d2 -> 9d:34, nothing on 90/91/94/95/9f", …)`.
  - `check("no sysex", sysex === 0)`.
  - `check("jog 720", …)`: `scratch[0]` equals `[1, 720, 33+1/3, 1/8, 1/256]`.
  - `check("14-bit tempo", …)`: send MSB `0x40` and LSB `0x00` on deck 1. Expect `getParameter("[Channel1]","rate")` ≈
    `1 - 8192/16383`. Then LSB `0x01`. Expect the parameter changed by `1/16383` (±1e-9).
  - `check("passive gates input", …)`: set `brain_owner` 1 (the virtual stands down). A play note, a stem pad and the
    crossfader handler all change nothing. Then `command(6, 0x01, 0x7F, 0x96)`: expect `brain_owner === 2` and the play
    note works.
  - `check("xml parity", …)`: `readFile` both XMLs and extract every `status`/`midino` pair. Every hardware pair exists in
    the virtual XML; the virtual XML adds exactly the `0x29` LSB entries and the two `0x96` entries.
  - `check("echo never matches input", …)`: no virtual XML status has channel 7–14. (Review Focus 3.)
- [ ] **Step 2:** Run `scripts/test_mapping.sh`. Expected: FAIL (missing files).
- [ ] **Step 3:** Implement `Virtual.js` and write `Virtual.midi.xml`. Generate the XML from the hardware XML with a small
  one-off script, then hand-apply the listed exceptions.
- [ ] **Step 4:** Run `scripts/test_mapping.sh`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(mapping): virtual DJ2GO2 mapping for the IAC bus`.

### Task 5: State feedback publisher (protocol v1)

**Files:**
- Create: `src/mapping/Numark_DJ2GO2_Touch_Virtual_feedback.js`.
- Test: `tests/mapping/test_feedback.js`.

**Interfaces:**
- Consumes: `SmartFade.state()`, `KnobMode.echoState()`, `KnobMode.mode` and `.knob`, `PhraseStart.armed`, `Owner.owner()`,
  and the `[PhraseCounter]` `deckN_phrase/bar/beat` controls.
- Produces: `DJ2GO2Touch.Feedback = { tickMs: 50, cache: {}, start(), stop(), refresh(), tick(), send14(status, cc, value), send7(status, cc, value) }`.
  - `refresh()` clears `cache`, calls `trigger()` on every component of both decks (lights resend), then `tick()`.
  - `tick()` computes every protocol v1 value and sends only those whose value differs from `cache`.
  - It sends through `midi.sendShortMsg` directly, with statuses `0xBA/0xBB/0xBE`. These are not remapped, since they're
    already on output-only channels.
- Formulas:
  - tempo fader = `round((1 - getParameter(g, "rate")) * 16383)`;
  - bpm = `round(bpm * 50)`;
  - time left = `round(duration * (1 - playposition) * 10)`;
  - knob = `round(knobMode.knob * 16383)`;
  - phrase = `phrase + 64`;
  - crossfader = `round(getParameter("[Master]","crossfader") * 16383)`.
  - Clamp every value. Global cc 3 = `owner()`, which reads 0 when the control doesn't exist (no skin).

- [ ] **Step 1: Write the failing tests** in `tests/mapping/test_feedback.js`:
  - `check("bpm 128.37 -> 0xBA cc2=50 cc34=19", …)`.
  - `check("time left 200 s at 0.5 -> 1000 -> cc3=7 cc35=104", …)`.
  - `check("tempo fader rate param 0.25 -> 12287 -> cc1=95 cc33=127", …)`.
  - `check("phrase -1 -> cc6=63; bar/beat 8/4", …)`.
  - `check("knob mode echo + kill pending -> cc9=2 cc10=2", …)`.
  - `check("global: version cc4=1, owner cc3=2, smart fade cc2 matches state()", …)`.
  - `check("clamps: bpm 400 -> 16383; 30 min left -> 16383", …)`.
  - `check("second tick with no change sends nothing", …)`.
  - `check("refresh resends every value and every light", …)`: count `sent` entries for `0xBA` cc 1–14 and all remapped
    LEDs. (Review Focus 5.)
  - `check("no skin -> owner cc3=0", …)`: unset the control. (Review Focus 4.)
- [ ] **Step 2:** Run `scripts/test_mapping.sh`. Expected: FAIL.
- [ ] **Step 3:** Implement `_feedback.js` (one `beginTimer(tickMs, tick)` in `start()`, stopped in `stop()`).
- [ ] **Step 4:** Run `scripts/test_mapping.sh`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat(mapping): protocol v1 state feedback for the twin`.

### Task 6: Deploy, enable on IAC, and live-verify

**Files:**
- Modify (in `$S`, Mixxx closed, after backup): `skins/LateNightPhrase/skin.xml` (add
  `<attribute config_key="[PhraseCounter],brain_owner">0</attribute>` next to the `brake_out_deck2` attribute) and
  `mixxx.cfg`. In `mixxx.cfg`, under `[ControllerPreset]`, add `IAC_Driver_Bus_1 <$S>/controllers/Numark_DJ2GO2_Touch_Virtual.midi.xml`;
  under `[Controller]`, add `IAC_Driver_Bus_1 1`.
- Create: `scripts/iac_smoke.py`, plus `requirements-dev.txt` (`python-rtmidi==1.5.8`). The venv lives at `.venv` in the
  repo (git-ignored): `uv venv --python 3.12`, then `uv pip install -r requirements-dev.txt`.
- Modify (outside the repo, not committed): `~/Desktop/songFiles/HANDOFF.md`, the controller-mapping rows of the Paths table and "Controller development". Point them at
  `src/mapping`, `scripts/deploy_mapping.sh`, `scripts/test_mapping.sh`, the virtual mapping and the protocol (this plan's
  Global Constraints).

- [ ] **Step 1:** Ask the user to enable the IAC Driver: Audio MIDI Setup → Window → Show MIDI Studio → IAC Driver → tick
  "Device is online" → Apply. Verify that `Bus 1` shows `offline => 0` in
  `~/Library/Preferences/ByHost/com.apple.MIDI.*.plist`.
- [ ] **Step 2:** Confirm Mixxx is closed (`pgrep -fl -i mixxx` prints nothing). Run `scripts/deploy_mapping.sh` (it backs
  up). Then back up `skin.xml` and `mixxx.cfg` into the same folder and apply the two edits above.
- [ ] **Step 3:** `open -a /Applications/Mixxx.app`. When asked to quit, ask the user to press ⌘Q; `osascript` quit fails
  (HANDOFF). The new log is only complete after quit, so ask for ⌘Q once the checks below are done.
- [ ] **Step 4:** Write `scripts/iac_smoke.py`. With `--owner`, it only sends a refresh and prints the owner value. Run it
  with no flag, with Mixxx open. Expected output, each line PASS:
  - global `0xBE` cc 4 = 1, after sending refresh `0x96 0x00 0x7F`;
  - owner `0xBE` cc 3 = 2 (board not plugged in);
  - after a pad-4 tap on deck 1 (`0x94 0x34 0x7F`, then `0x84 0x34 0x00`), LED `0x9C 0x34` goes to 0; a second tap
    returns it to 127;
  - over 2 s, no message from Mixxx arrives on channels 0, 1, 4, 5 or 15. Filter out our own echoes by channel.
- [ ] **Step 5:** After the user's ⌘Q, check `$S/mixxx.log`:
  - `Scanning PortMIDI devices:` lists `IAC Driver Bus 1`;
  - the virtual mapping loaded;
  - no `Uncaught exception` or `TypeError` lines from `Numark_DJ2GO2_Touch`.
- [ ] **Step 6:** User check: launch Mixxx with no board, load and play a track with a cue point. The phrase counter
  counts, and ⌃Q brakes deck 1 on the phrase. Then plug the board in and restart Mixxx: everything works from the board as
  before, and `iac_smoke.py --owner` reports owner 1.
- [ ] **Step 7:** Update `HANDOFF.md`. Run `scripts/test_mapping.sh` one last time. Commit:
  `chore: deploy virtual mapping, smoke test, handoff`.
