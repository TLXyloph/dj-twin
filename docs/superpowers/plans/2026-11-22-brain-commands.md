# Brain Commands, Shared Brain State and Deferred Phase 0 Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let any controller engine (the board, the twin's virtual device, and later the "DJ Camera" mapping) reach the
brain's features, and see the brain's state whoever owns it. Also fix the Phase 0 items deferred to before the twin's
first live session.

**Architecture:**
- A new brain module, `_FX_commands.js`, runs in whichever engine owns the brain.
  - It listens to command controls (`[PhraseCounter],cmd_*`, declared by the skin) and runs them through the same
    brain code as the pads and the knob.
  - Every counter tick, it publishes the brain's state into `[PhraseCounter]` state controls.
- A passive engine reads the published state. The virtual feedback reports it, so protocol v1's "valid only while
  cc 3 = 2" caveat goes away whenever the skin has the new attributes.
- A new owner takes over Smart Fade on/off, the knob modes and the knob positions from the published state.
- This plan is mapping-only (JS, bash, one Python helper). The Swift twin and the camera app consume it in their own
  plans.

**Tech Stack:** Mixxx 2.6 controller JS (legacy engine, `midi-components-0.0.js`), tested with JavaScriptCore `jsc`;
bash; Python 3.12 (stdlib only) for the skin patcher.

**Spec:** `/Users/samvrithbandi/Desktop/songFiles/.plans/virtual-dj-twin-spec.md`: §1 (camera route, decided
2026-11-21), §2, §3.5. Project facts: `/Users/samvrithbandi/Desktop/songFiles/HANDOFF.md`, sections "Controller
mapping", "Virtual DJ twin project: Phase 0 state" and "Mixxx 2.6 facts". Protocol v1: the Global Constraints of
`docs/superpowers/plans/2026-11-21-phase0-iac-mapping.md`.

## Global Constraints
- Repo: `~/Desktop/songFiles/dj-twin`, on branch `brain-commands` off `main` (`d83b496`). Relative paths are from the
  repo root.
- All Phase 0 Global Constraints still hold: Mixxx 2.6 only, `pgrep -fl -i mixxx`, write into `$S` only with Mixxx
  closed, every JS file under 500 lines, no virtual input on channels 7–14.
- `scripts/test_mapping.sh` must stay green. Today it runs 243 JS checks and 15 smoke-logic checks. Every new test file
  is `tests/mapping/test_*.js` and loads `stubs.js`, as the existing tests do.
- **Verified Mixxx 2.6 facts this plan relies on** (checked in source on 2026-11-21):
  - Script connections are called for the engine's own writes too: `ControlObjectScript::slotValueChanged` ignores the
    setter. The HANDOFF line saying otherwise is wrong, and the stubs already behave like Mixxx here.
  - A skin `<attribute>` creates a `ControlPushButton` (Toggle mode) with `bIgnoreNops = false`. `engine.setValue`
    stores any double, unclamped, and every write emits, even the same value again.
  - A skin re-load (e.g. a colour-scheme change) re-writes every attribute to its declared value, here 0.
- **New `[PhraseCounter]` controls** (all declared in the skin with value 0, not persisted):

  | Control | Who writes | Values |
  |---|---|---|
  | `cmd_knob_deck1`, `cmd_knob_deck2` | any engine | 0 idle; 1 + position (1.0–2.0) = set the deck knob to position 0–1 |
  | `cmd_knob_mode_deck1`, `cmd_knob_mode_deck2` | any engine | 0 idle; 1 cycle; 2 Smart CFX; 3 Filter; 4 Echo |
  | `cmd_phrase_start` | any engine | 0 idle; 1 = press pad 3 (arms, or cancels if armed) |
  | `cmd_smart_fade` | any engine | 0 idle; 1 toggle; 2 off; 3 on |
  | `brain_state` | brain owner only | 1 once the owner has published; 0 = nothing published since the skin loaded |
  | `knob_deck1`, `knob_deck2` | brain owner only | deck knob position 0–1 (`km.knob`) |
  | `knob_mode_deck1`, `knob_mode_deck2` | brain owner only | 0 Smart CFX, 1 Filter, 2 Echo |
  | `echo_deck1`, `echo_deck2` | brain owner only | `km.echoState()`: 0 idle, 1 engaged, 2 kill pending, 3 cut |
  | `phrase_start_deck1`, `phrase_start_deck2` | brain owner only | 0 none, 1 this deck is the source, 2 this deck starts |
  | `smart_fade` | brain owner only | `SmartFade.state()`: 0 off, 1 idle, 2 blending, 3 gliding, 4 yielded |

  - The existing `brake_out_deck1/2` are already commands of this kind; leave them as they are.
  - A command handler acts only on a value > 0, then writes 0 back. It ignores its own 0 write.
- Skin file (outside the repo): `$S/skins/LateNightPhrase/skin.xml`. Its `[PhraseCounter]` attributes sit at lines
  40–44 today, next to `brain_owner`.

## Review Focus
1. **A skin re-load mid-set** zeroes every attribute. The published state must be back within one counter tick (40 ms),
   and the zeroed commands must not fire. Test in Task 2.
2. **An older skin without the new attributes:** commands are absent and nothing is published. Nothing reads or writes
   the missing controls, so there's no "Unknown control" log spam. The virtual feedback falls back to its own JS state,
   as today. Test in Tasks 2 and 3.
3. **The twin takes over while the board has Smart Fade off and deck 1 in Filter mode:** the virtual brain comes up with
   Smart Fade off and deck 1 in Filter, with the board's knob positions. Test in Task 2.
4. **A command written while nobody owns the brain** (the 1 s re-claim window) is not acted on later, when an owner
   connects. Test in Task 2.
5. **The twin dies holding CUE or a jog touch, then the board takes the brain:** the hold must not stick. Releases pass
   the gate, and a stand-down ends any scratch this engine started. Test in Task 1.

---

### Task 1: Deferred Phase 0 fixes (owner race, holds on stand-down, passive pads, take-over value)

**Files:**
- Modify: `src/mapping/Numark_DJ2GO2_Touch_FX_owner.js`: `onChange` (lines ~85–105) and `brainDown` (~153–178).
- Modify: `src/mapping/Numark_DJ2GO2_Touch_Virtual.js`: `gate`, `gateInputs`, `command`, the comment at ~96–98.
- Modify: `src/mapping/Numark_DJ2GO2_Touch_FX_knobmode.js` (`KnobModeButton` ~392),
  `_FX_transitions.js` (`PhraseStartButton` ~126), `_FX_smartfade.js` (`SmartFadeButton` ~226).
- Modify: `tests/mapping/stubs.js`: make `isScratching` and `scratchDisable` record per deck.
- Test: `tests/mapping/test_owner.js`, `tests/mapping/test_virtual.js` (extend).

**Interfaces:**
- Produces:
  - `Owner.onChange(value)` decides on `this.owner()` (the current value), not the delivered one. The delivered value
    may be stale: callbacks are queued.
  - `Virtual.gate(fn)` lets a **release** through while passive. A release is a Note Off (`(status & 0xF0) === 0x80`)
    or a Note On with value 0. CCs stay gated.
  - `Owner.brainDown()` calls `engine.scratchDisable(d)` for each deck `d` where `engine.isScratching(d)`.
  - SAMPLER pads 2–4 (`KnobModeButton`, `PhraseStartButton`, `SmartFadeButton`) ignore presses while
    `!DJ2GO2Touch.Owner.active`. Their LEDs still update.
  - `Virtual.command`: take-over (note 0x01) acts only on value > 0, like refresh.
  - Stubs: `scratching` (object deck → bool), set by `scratchEnable`, cleared by `scratchDisable`, read by
    `isScratching`; `scratchOff` (array of deck numbers passed to `scratchDisable`). `reloadMapping` resets both.

- [ ] **Step 1: Write the failing tests**
  - `test_owner.js`: "onChange uses the current owner".
    - Virtual (id 2) active. Set `values[k(PC,"brain_owner")] = 2` directly (no callback), then call
      `O().onChange(0)`.
    - Check that the brain stays up (`O().active === true`) and that no claim write happened.
  - `test_owner.js`: "stand-down ends this engine's scratch". Virtual active, `engine.scratchEnable(1, …)`, then the
    board claims. Check `scratchOff` contains 1 and `scratching[1] === false`.
  - `test_owner.js`: "passive pads 2–4 are inert".
    - Board passive (owner 2). Press SAMPLER pad 2, 3 and 4 on the left deck (`0x94 0x32/0x33/0x34 0x7F`).
    - Check that `km.mode` is unchanged, `PhraseStart.armed === null`, `SmartFade.enabled` is unchanged, and no
      `_Effect1..3,enabled` write happened.
  - `test_virtual.js`: "releases pass the gate".
    - Bring the skin up and set owner 1 (passive). Send CUE Note Off `0x80 0x01 0x00` and jog-touch Note Off
      `0x80 0x06 0x00`.
    - Check that `cue_default` was written 0 and `scratchOff` contains 1.
    - Send CUE Note On `0x90 0x01 0x7F` and check `cue_default` is not written 1.
  - `test_virtual.js`: "take-over needs value > 0". `command(6, 0x01, 0, 0x96)` leaves `brain_owner` unchanged.
- [ ] **Step 2: Run `scripts/test_mapping.sh`.** Expected: those 5 checks FAIL, everything else PASS.
- [ ] **Step 3: Implement the Interfaces above.**
  - `onChange`: compute `var now = this.owner();` first, then use `now` everywhere the function used `value`.
  - Fix the comment at `Virtual.js` ~96–98. While passive, pads 2–4 show this engine's own idle brain, not the board's.
    Twins must draw them from the state CCs (Task 3).
- [ ] **Step 4: Run `scripts/test_mapping.sh`.** Expected: all PASS, exit 0.
- [ ] **Step 5: Commit** `fix(mapping): owner decides on the current value; releases pass the gate; passive pads 2-4 inert`.

### Task 2: Brain commands and published brain state

**Files:**
- Create: `src/mapping/Numark_DJ2GO2_Touch_FX_commands.js` (target ≤ 180 lines).
- Modify: `src/mapping/Numark_DJ2GO2_Touch_FX_owner.js`: `onSkin`, `brainUp`, `brainDown`.
- Modify: `src/mapping/Numark_DJ2GO2_Touch_FX_scripts.js`: `updateCounters` (~85) calls `Commands.publish()`.
- Modify: both `*.midi.xml` (add the file after `_FX_owner.js`), `tests/mapping/stubs.js` (`MAPPING_SCRIPTS`),
  `tests/mapping/test_fx_pads.js` (its `load` list, after `_FX_owner.js`).
- Test: `tests/mapping/test_commands.js`.

**Interfaces:**
- Consumes: `KnobMode.prototype.input(value) -> bool`, `.setMode(m)`, `.cycle()`, `.knob`, `.mode`,
  `.echoState()`; `PhraseStart.press()`, `.armed`; `SmartFade.setEnabled(on)`, `.enabled`, `.state()`; the
  `Owner` lifecycle.
- Produces `DJ2GO2Touch.Commands`:
  - `group: "[PhraseCounter]"`.
  - `present: bool`: the skin declares the state controls. `onSkin()` sets it with a probe:
    `engine.makeConnection(group, "brain_state", noop)` is truthy. Keep that connection.
  - `onSkin()`: called from `Owner.onSkin()` in **every** engine, before the claim logic.
  - `connect()`: owner only. Called from `brainUp()` once the skin is up and `present`. It connects the six `cmd_*`
    controls; it is idempotent.
  - `disconnect()`: called from `brainDown()`.
  - `publish()`: called from `updateCounters` (the owner's 40 ms tick). For each state control, it writes the value
    only when `engine.getValue` differs. Reading back, rather than keeping a private cache, is what heals a skin
    re-load. It writes `brain_state = 1` last. It does nothing unless `present`.
  - `read(name) -> number`: `engine.getValue(group, name)`, or 0 if not `present`.
  - `adopt()`: called from `brainUp()` on the inactive → active edge, after `SmartFade.init()` and the knob modes'
    `init()`, and only if `present && read("brain_state") === 1`. It does:
    - `km.knob = read("knob_deckN")`;
    - `km.setMode(read("knob_mode_deckN"))` if not 0;
    - `SmartFade.setEnabled(read("smart_fade") !== 0)`.
    It doesn't adopt echo, cut or Phrase Start: the old owner killed and disarmed those when it stood down.
- **Command semantics** (handlers ignore a value ≤ 0; after acting they write 0):
  - `cmd_knob_deckN`:
    - `pos = clamp(value - 1, 0, 1)`;
    - if `!km.input(pos)`, write `super1` exactly as `KnobMode.resyncSmart` does: `softTakeover(…, false)`,
      `setParameter(group, "super1", pos)`, `softTakeover(…, true)`.
  - `cmd_knob_mode_deckN`: 1 → `cycle()`; 2/3/4 → `setMode(0/1/2)`; other values are ignored.
  - `cmd_phrase_start`: `PhraseStart.press()`.
  - `cmd_smart_fade`: 1 toggles, 2 → off, 3 → on.

- [ ] **Step 1: Write the failing tests** in `test_commands.js`. Board engine (id 1), skin up, owner 1:
  - "knob command in Smart CFX": `setValue(PC,"cmd_knob_deck1",1.25)`. Check that `super1` of
    `[QuickEffectRack1_[Channel1]]` is 0.25, the command is back to 0, and `stCalls` shows off then on.
  - "knob command in Echo": first `cmd_knob_mode_deck1 = 4`, then knob 1.5 (centre, which arms the pick-up), then
    1.95. Check that `_Effect2,parameter4` is > 0 and `km.echoState() === 1`.
  - "mode commands": 1 → mode 1; 1 again → mode 2; 2 → mode 0; 7 → unchanged.
  - "Phrase Start command": deck 1 playing, deck 2 loaded; `cmd_phrase_start = 1` arms `{from:1, to:2}`.
  - "Smart Fade commands": 2 → `enabled === false`; 3 → true; 1 → false.
  - "publish": after one `updateCounters()`, `knob_deck1 === 0.5`, `knob_mode_deck1 === 0`, `smart_fade === 1` and
    `brain_state === 1`. The number of writes in a second tick with nothing changed is 0 (count `setValue` calls on
    `PC` in a wrapper).
  - "skin re-load heals": set every state control and `brain_state` to 0. After one tick they all hold the published
    values again.
  - "hand-over": publish with SmartFade off and deck 1 in mode 1. Then, in a fresh virtual engine (`start(2)`, the same
    `values`), take over. Check that the virtual's deck 1 is in mode 1, `SmartFade.enabled === false`, and
    `km.knob === published`. (Keep `values` across the reload by saving and restoring them around `reloadMapping`.)
  - "no owner, stale command": with no engine connected, write `cmd_phrase_start = 1`, then bring an owner up. Check
    that nothing is armed.
  - "older skin": mark every new control `missing`. Check `Commands.present === false`, publish writes nothing, and
    `unknown` holds only the single probe entry.
- [ ] **Step 2: Run `scripts/test_mapping.sh`.** Expected: `test_commands.js` FAILs (`DJ2GO2Touch.Commands` is
  undefined). The others PASS.
- [ ] **Step 3: Write `_FX_commands.js`** to the Interfaces above. Header comment: the control table from the Global
  Constraints, and why read-back heals a skin re-load.
- [ ] **Step 4: Wire the hooks.**
  - `Owner.onSkin()` calls `Commands.onSkin()` first.
  - `brainUp()` calls `adopt()` on the up edge, and `connect()` where it connects `BrakeKeys`.
  - `brainDown()` calls `disconnect()` next to `BrakeKeys.shutdown()`.
  - `updateCounters` calls `Commands.publish()` at its end.
  - Add the new file to both XMLs, the stubs and the harness load list.
- [ ] **Step 5: Run `scripts/test_mapping.sh`.** Expected: all PASS, exit 0. Check `wc -l src/mapping/*.js`: every
  file is under 500 lines.
- [ ] **Step 6: Commit** `feat(mapping): brain command controls and published brain state, with hand-over on take-over`.

### Task 3: Virtual feedback reports the published state; deploy and skin tooling

**Files:**
- Modify: `src/mapping/Numark_DJ2GO2_Touch_Virtual_feedback.js`: `tickDeck`, `tick`, and the protocol header.
- Modify: `docs/superpowers/plans/2026-11-21-phase0-iac-mapping.md`: the protocol table's validity paragraph only.
- Create: `scripts/skin_attributes.txt` (one `[PhraseCounter],name` per line: `enabled`, `brake_out_deck1/2`,
  `brain_owner`, and the 16 new controls).
- Create: `scripts/patch_skin.py`.
- Modify: `scripts/deploy_mapping.sh`, `scripts/test_mapping.sh`.
- Test: `tests/mapping/test_feedback.js` (extend), `tests/smoke/test_patch_skin.py`.

**Interfaces:**
- Consumes: `Commands.present`, `Commands.read(name)`, `Owner.active`.
- Produces:
  - **Feedback source rule.** For per-deck cc 4/36, 9, 10 and 14, and global cc 2:
    - while `Owner.active`, use this engine's JS state (as today; freshest);
    - else, if `Commands.present`, use `Commands.read(...)`: cc 4/36 = `knob_deckN × 16383`, cc 9 = `knob_mode_deckN`,
      cc 10 = `echo_deckN`, cc 14 = `phrase_start_deckN`, global cc 2 = `smart_fade`;
    - otherwise, use the own JS state (today's behaviour; the old caveat applies).
  - **Two new global state CCs** (additive; receivers ignore unknown CCs, so the version stays 1):
    - `0xBE` cc 5/37 = `[Master],gain` parameter × 16383;
    - cc 6/38 = `[Master],headGain` parameter × 16383.
    The twin needs them so its gain knobs start from Mixxx's value, not a jump.
  - **Protocol v1 text change** (the message format is unchanged). Add the two CCs to the table. Replace the "Valid
    only while global cc 3 = 2" paragraph with: "valid whoever owns the brain when the skin declares the brain state controls (`brain_state`
    exists); otherwise only while cc 3 = 2. Twins draw SAMPLER pads 2–4 from cc 9 (0 dark, 1 lit, 2 blink 250 ms),
    cc 14 (≠ 0 lit) and global cc 2 (≠ 0 lit), not from their LED messages."
  - `scripts/patch_skin.py SKIN_XML [--check]`:
    - inserts every attribute from `scripts/skin_attributes.txt` that's missing, as
      `<attribute config_key="[PhraseCounter],NAME">0</attribute>`, right after the last existing `[PhraseCounter]`
      attribute line, with the same indentation;
    - it's idempotent, and leaves every other byte as it was;
    - `--check` prints the missing names and exits 1 if any are missing, 0 if none;
    - it writes nothing in check mode, and in write mode it writes a sibling `skin.xml.bak-<YYYYMMDD-HHMMSS>` first.
  - `deploy_mapping.sh`:
    - backs up into `~/Mixxx-2.5.6-backup-2026-10-31/pre-deploy-<YYYY-MM-DD>/` (one folder per day, via the existing
      atomic copy) instead of the fixed `pre-iac-virtual-2026-11-21` folder, which already exists and so never
      re-backed up;
    - replaces the single `brain_owner` grep with `patch_skin.py "$SKIN" --check`, printing `WARNING:` plus the missing
      names. It's still a warning, not a failure.
  - `test_mapping.sh` runs every `tests/smoke/test_*.py`, not just the one file.

- [ ] **Step 1: Write the failing tests.**
  - `test_feedback.js`: "passive virtual reports the published state". Virtual passive (owner 1), and the state
    controls set to knob 0.75, mode 2, echo 1, phrase start 2, smart fade 3. After `Feedback.tick()`, `0xBA` cc 4/36
    encode 12287, cc 9 = 2, cc 10 = 1, cc 14 = 2, and `0xBE` cc 2 = 3.
  - `test_feedback.js`: "gains". With `[Master],gain` = 0.5 and `headGain` = 0.25, `0xBE` cc 5/37 encode 8192 and
    cc 6/38 encode 4096 (both from `round(param × 16383)`).
  - `test_feedback.js`: "older skin falls back". With the state controls missing, the output equals today's (own JS
    state).
  - `test_patch_skin.py` (unittest, temp dir), using a 6-line sample skin with the 4 existing attributes:
    - check mode lists exactly the 16 new names and exits 1;
    - a patch adds 16 lines after the last `[PhraseCounter]` line and writes a `.bak-*`;
    - a second patch changes nothing;
    - after patching, check mode exits 0.
- [ ] **Step 2: Run `scripts/test_mapping.sh`.** Expected: the new checks FAIL (the patch test fails because the
  script isn't there yet).
- [ ] **Step 3: Implement** the feedback rule, the header and plan text, `skin_attributes.txt`, `patch_skin.py`, and
  the two script changes.
- [ ] **Step 4: Run `scripts/test_mapping.sh` and `scripts/deploy_mapping.sh --dry-run`.** Expected: all PASS. The dry
  run prints `would back up … pre-deploy-<today>` and a WARNING listing the 16 missing names (the live skin hasn't been
  patched yet).
- [ ] **Step 5: Commit** `feat(mapping): feedback reports the published brain state; skin patcher; dated deploy backups`.

### Task 4: Live deploy and checks (controller with the user; not for a subagent)

Subagents can't talk to the user, and these steps write outside the repo (Phase 0 ruling R4).

- [ ] **Step 1:** Run `pgrep -fl -i mixxx`. If Mixxx is running, ask the user to press ⌘Q, and wait.
- [ ] **Step 2:** Back up the skin folder to `~/Mixxx-2.5.6-backup-2026-10-31/pre-brain-commands-<date>/`. Then run
  `python3 -I scripts/patch_skin.py "$S/skins/LateNightPhrase/skin.xml"` and its `--check` (expected: exit 0).
- [ ] **Step 3:** Run `scripts/deploy_mapping.sh`. Expected: tests pass, a dated backup, the files copied, no WARNING.
- [ ] **Step 4:** Open `/Applications/Mixxx.app`. Run `.venv/bin/python -I scripts/iac_smoke.py`. Expected: 4/4 PASS,
  `--owner` 2.
- [ ] **Step 5: The user plays for a few minutes**, using ⌃Q, the knob modes, Phrase Start and Smart Fade from the
  keyboard or board as today. Then ⌘Q. `mixxx.log` must show no `Unknown control`, `TypeError` or `Uncaught`.
- [ ] **Step 6: When the board is next plugged in**, run the four pending Phase 0 board checks (HANDOFF "Next steps"),
  plus one new check: with the board owning the brain, press SAMPLER pad 2 on the board, and a listener on
  "IAC Driver Bus 1" sees `0xBA` cc 9 follow.
- [ ] **Step 7:** Push the branch, open the PR and update HANDOFF.md, including the corrected self-echo fact and the new
  controls.
