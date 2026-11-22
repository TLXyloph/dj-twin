// Brain commands and the published brain state for the Numark DJ2GO2 Touch FX
// mapping. Loaded after Numark_DJ2GO2_Touch_FX_owner.js.
//
// Any controller engine (the board, the twin's virtual device, a camera
// mapping) can drive the brain through command controls and read its state,
// whoever owns it. All are [PhraseCounter] controls that the LateNightPhrase
// skin declares with value 0 (not persisted):
//
//   control                  written by    values
//   cmd_knob_deck1/2         any engine    0 idle; 1 + position (1.0-2.0) = set the deck knob to position 0-1
//                                          (above 2 = 2; below 1 is a forgotten offset: ignored, warned once per deck)
//   cmd_knob_mode_deck1/2    any engine    0 idle; 1 cycle; 2 Smart CFX; 3 Filter; 4 Echo
//                                          (setting the mode the deck is already in does nothing)
//   cmd_phrase_start         any engine    0 idle; 1 = press pad 3 (arms, or cancels if armed)
//   cmd_smart_fade           any engine    0 idle; 1 toggle; 2 off; 3 on
//   brain_state              brain owner   1 once the owner has published; 0 = nothing published since the skin loaded
//   knob_deck1/2             brain owner   deck knob position 0-1 (km.knob)
//                                          (adopt clamps what it reads to 0-1)
//   knob_mode_deck1/2        brain owner   0 Smart CFX, 1 Filter, 2 Echo
//   echo_deck1/2             brain owner   km.echoState(): 0 idle, 1 engaged, 2 kill pending, 3 cut
//   phrase_start_deck1/2     brain owner   0 none, 1 this deck is the source, 2 this deck starts
//   smart_fade               brain owner   SmartFade.state(): 0 off, 1 idle, 2 blending, 3 gliding, 4 yielded
//
// brake_out_deck1/2 (BrakeKeys, _FX_transitions.js) are commands of this kind.
//
// cmd_knob bypasses only the script's soft takeover on super1. In Smart CFX or
// Filter a big jump may still not be heard at once: each effect slot's own
// soft takeover on its meta knob can swallow it (KnobMode.resyncSmart,
// _FX_knobmode.js).
//
// Commands: only the brain owner connects them (Owner.brainUp), and runs them
// through the same brain code as the pads and the knob. A handler acts only on
// a value above 0, then writes 0 back; that 0 comes back and is ignored, as is
// the 0 a skin re-load writes. So a command is never handled twice; this
// assumes Mixxx delivers queued script callbacks in order, on the controller
// thread. A command written while nobody owns the brain is not acted on
// later: connecting doesn't fire, only a new write does (the skin's controls
// emit on every write, even of the same value).
//
// State: the owner's counter tick (updateCounters, 40 ms) publishes it. Each
// value is read back from its control and written only if it differs, not
// checked against a cache of the last write: a skin re-load re-writes every
// attribute to 0 behind the owner's back, and a cache would keep those 0s.
// Read back, they are written again on the next tick, within 40 ms.
// brain_state is written last: once it is 1, every other value has been written.
// Readers in other engines (the twin's feedback, a camera mapping) must read
// the state only while brain_state = 1, checked before and after the values:
// it is 0 before the first publish, and a skin re-load zeroes it first (it
// comes before the state controls in scripts/skin_attributes.txt; keep it
// there), then the values, until the owner's next tick.
//
// A new owner adopts the published Smart Fade on/off, knob modes and knob
// positions (adopt), so a take-over doesn't reset them. Not the echo, a cut or
// Phrase Start: the old owner killed and disarmed those when it stood down.
// The knob modes wait adoptMs: the old owner's stand-down is queued behind the
// claim and puts the shared effect slots back on Smart CFX, and hands the low
// EQs back mid-blend, so Smart Fade updates once then too. The board adopts
// nothing: it takes the brain only at its own init(), before the skin is up
// (so a mid-set script reload, a developer action, starts from the defaults).
//
// An older skin without these controls: `present` is false, and nothing here
// reads or writes them (Mixxx logs "Unknown control" on every access) after
// the one brain_state probe at skin-up.

DJ2GO2Touch.Commands = {
    group: "[PhraseCounter]",
    present: false,   // the skin declares the state controls (probed at skin-up)
    probe: null,      // the probe's connection to brain_state, kept
    connections: [],  // the owner's command connections
    adoptMs: 150,     // knob modes are adopted (and Smart Fade updated) this long after the claim
    adoptTimer: 0,
    knobWarned: {},   // deck -> warned about a cmd_knob value below 1
};

DJ2GO2Touch.Commands.knobMode = function(deck) {
    return deck === 1 ? DJ2GO2Touch.leftDeck.knobMode : DJ2GO2Touch.rightDeck.knobMode;
};

// Owner.onSkin, in every engine, before the owner is decided: brainUp() then
// knows whether to adopt and connect, a passive engine whether to read.
DJ2GO2Touch.Commands.onSkin = function() {
    if (!this.probe) {
        // Mixxx returns undefined for a control that doesn't exist.
        this.probe = engine.makeConnection(this.group, "brain_state", function() {}) || null;
    }
    this.present = !!this.probe;
};

// A published state control, or 0 without them (never reads a missing control).
DJ2GO2Touch.Commands.read = function(name) {
    return this.present ? engine.getValue(this.group, name) : 0;
};

// Deck knob to pos (0..1), as if the knob had moved there. The Echo mode takes
// it itself; otherwise super1, written as KnobMode.resyncSmart writes it, so
// the script's soft takeover doesn't swallow the jump.
DJ2GO2Touch.Commands.knob = function(deck, pos) {
    var km = this.knobMode(deck);
    pos = DJ2GO2Touch.clamp(pos, 0, 1);
    if (!km.input(pos)) {
        engine.softTakeover(km.group, "super1", false);
        engine.setParameter(km.group, "super1", pos);
        engine.softTakeover(km.group, "super1", true);
    }
};

// 1 cycles, as pad 2 does; 2/3/4 set Smart CFX/Filter/Echo. Setting the mode
// the deck is already in does nothing (setMode would kill an engaged echo and
// re-arm the pick-up). Other values do nothing.
DJ2GO2Touch.Commands.knobModeCommand = function(deck, value) {
    var km = this.knobMode(deck);
    if (value === 1) {
        km.cycle();
    } else if ((value === 2 || value === 3 || value === 4) && km.mode !== value - 2) {
        km.setMode(value - 2);
    }
};

// 1 toggles, as pad 4 does; 2 off; 3 on. Other values do nothing.
DJ2GO2Touch.Commands.smartFadeCommand = function(value) {
    var sf = DJ2GO2Touch.SmartFade;
    if (value === 1 || value === 2 || value === 3) {
        sf.setEnabled(value === 1 ? !sf.enabled : value === 3);
    }
};

// cmd_knob_deckN, value > 0: 1 + position. A value below 1 is a forgotten
// offset (a bare 0-1 position): ignored, not taken as "fully left", with one
// warning per deck. Above 2 is position 1.
DJ2GO2Touch.Commands.knobCommand = function(deck, value) {
    if (value < 1) {
        if (!this.knobWarned[deck]) {
            this.knobWarned[deck] = true;
            console.warn("DJ2GO2 Touch: [PhraseCounter],cmd_knob_deck" + deck + " = " + value +
                " ignored: the value is 1 + the knob position (1.0-2.0)");
        }
        return;
    }
    this.knob(deck, Math.min(value, 2) - 1);
};

// Command control -> handler(value), value > 0.
DJ2GO2Touch.Commands.handlers = {
    cmd_knob_deck1: function(v) { this.knobCommand(1, v); },
    cmd_knob_deck2: function(v) { this.knobCommand(2, v); },
    cmd_knob_mode_deck1: function(v) { this.knobModeCommand(1, v); },
    cmd_knob_mode_deck2: function(v) { this.knobModeCommand(2, v); },
    cmd_phrase_start: function() { DJ2GO2Touch.PhraseStart.press(); },
    cmd_smart_fade: function(v) { this.smartFadeCommand(v); },
};

// The owner's brainUp(), once the skin is up. Idempotent.
DJ2GO2Touch.Commands.connect = function() {
    if (!this.present || this.connections.length) {
        return;
    }
    Object.keys(this.handlers).forEach(function(name) {
        var handler = this.handlers[name].bind(this);
        var conn = engine.makeConnection(this.group, name, function(value) {
            if (value > 0) {
                handler(value);
                engine.setValue(this.group, name, 0);
            }
        }.bind(this));
        if (conn) {
            this.connections.push(conn);
        }
    }, this);
};

// The owner's brainDown(). The brain_state probe stays.
DJ2GO2Touch.Commands.disconnect = function() {
    this.connections.forEach(function(c) { c.disconnect(); });
    this.connections = [];
};

// [control, value] for every published state control, brain_state last.
DJ2GO2Touch.Commands.state = function() {
    var a = DJ2GO2Touch.PhraseStart.armed, out = [];
    var role = function(d) { return !a ? 0 : (a.from === d ? 1 : (a.to === d ? 2 : 0)); };
    [1, 2].forEach(function(d) {
        var km = this.knobMode(d);
        out.push(["knob_deck" + d, km.knob], ["knob_mode_deck" + d, km.mode],
            ["echo_deck" + d, km.echoState()], ["phrase_start_deck" + d, role(d)]);
    }, this);
    out.push(["smart_fade", DJ2GO2Touch.SmartFade.state()], ["brain_state", 1]);
    return out;
};

// The owner's counter tick (updateCounters). Writes only what differs (top of file: heals a skin re-load).
DJ2GO2Touch.Commands.publish = function() {
    if (!this.present) {
        return;
    }
    this.state().forEach(function(kv) {
        if (engine.getValue(this.group, kv[0]) !== kv[1]) {
            engine.setValue(this.group, kv[0], kv[1]);
        }
    }, this);
};

// brainUp() on the way from passive to owner, after SmartFade.init() and the
// knob modes' init(): take over the last owner's Smart Fade on/off, knob modes
// and knob positions. Only if an owner has published since the skin loaded:
// the skin's declared 0s would read as Smart Fade off and both knobs fully left.
// The knob modes are read now (by the time the timer fires, this engine's own
// publish has written 0) and set adoptMs later, after the old owner's
// stand-down has reset the slots; a deck whose mode changed meanwhile keeps it.
// Then Smart Fade updates once: mid-blend, that stand-down handed the low EQs
// back after this engine's setEnabled() took them, and nothing else re-applies
// the bass swap until the crossfader or a play button moves.
DJ2GO2Touch.Commands.adopt = function() {
    this.cancelAdopt();
    if (!this.present || this.read("brain_state") !== 1) {
        return;
    }
    var modes = {}, adoptable = function(m) { return m === 1 || m === 2; };
    [1, 2].forEach(function(d) {
        this.knobMode(d).knob = DJ2GO2Touch.clamp(this.read("knob_deck" + d), 0, 1); // Echo's pick-up uses it
        modes[d] = this.read("knob_mode_deck" + d);
    }, this);
    DJ2GO2Touch.SmartFade.setEnabled(this.read("smart_fade") !== 0);
    this.adoptTimer = engine.beginTimer(this.adoptMs, function() {
        this.adoptTimer = 0;
        if (!DJ2GO2Touch.Owner.active) {
            return;
        }
        [1, 2].forEach(function(d) {
            var km = this.knobMode(d);
            if (km.mode === 0 && adoptable(modes[d])) {
                km.setMode(modes[d]);
            }
        }, this);
        DJ2GO2Touch.SmartFade.update();
    }.bind(this), true);
};

// brainDown(), and a new up edge (adopt): no stale adoption fires.
DJ2GO2Touch.Commands.cancelAdopt = function() {
    if (this.adoptTimer) {
        engine.stopTimer(this.adoptTimer);
        this.adoptTimer = 0;
    }
};
