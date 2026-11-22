// Virtual DJ2GO2 Touch on the macOS IAC bus ("IAC Driver Bus 1"). Loaded after
// Numark_DJ2GO2_Touch_FX_owner.js, before Numark_DJ2GO2_Touch_Virtual_feedback.js.
//
// The on-screen twin sends exactly the DJ2GO2's MIDI messages, so the shared
// scripts run unchanged in this second controller engine. This adapter only
// changes what has to differ from the board:
//   - Lights go out on channel + 8 (0x90 -> 0x98, 0x9F -> 0x97). The IAC bus
//     echoes everything sent to it back to its own input, and Mixxx pairs the
//     bus's input and output into one controller, so an LED-on on the input's
//     own channel would come back as a press. No input entry uses channels
//     7-14 (Numark_DJ2GO2_Touch_Virtual.midi.xml).
//   - Input runs only while this engine owns the brain (Owner.active). While
//     the board owns it, a twin press would act on the decks the board is
//     playing; the twin only mirrors the lights then. The one exception: the
//     release of a press this engine accepted while it owned the brain (a
//     held CUE, hotcue or jog touch lets go after a hand-over). Any other
//     release is dropped, so the twin's link-up Note Offs can't write 0 to
//     the board's pfl, cue_default or hotcue_N_activate.
//   - The tempo fader is 14 bit: CC 0x09 MSB, then CC 0x29 LSB.
//   - The mixer faders are script handlers instead of <normal/> entries, so
//     they can be gated too.
//   - Commands on note channel 6 (0x96): note 0x00 refresh, note 0x01 take
//     over the brain. They are never gated: take-over is how a passive twin
//     gets the brain when the board's cable is knocked out.
//   - Jog resolution 720 intervals per revolution (the twin's wheel), and no
//     controller status sysex (there is no hardware to ask).

DJ2GO2Touch.Owner.id = 2;
DJ2GO2Touch.jogIntervalsPerRev = 720;
DJ2GO2Touch.ControllerStatusSysex = null;

DJ2GO2Touch.Virtual = {};

// The output status for an input status: same message type, channel + 8.
DJ2GO2Touch.Virtual.outStatus = function(status) {
    return (status & 0xF0) | (((status & 0x0F) + 8) & 0x0F);
};

// Mixxx's own 7-bit MIDI -> parameter conversion (centre 64 = exactly 0.5), as
// the hardware XML's <normal/> mixer entries get it.
DJ2GO2Touch.Virtual.midiToParam = function(value) {
    return value > 64 ? (value - 1) / 126 : value / 128;
};

// Every light goes through Component.prototype.send (no component in these
// scripts overrides it), and init() builds the decks after this file loads,
// so replacing it here remaps all LED output. The components library is this
// engine's own copy, so the board's engine is untouched. The stock send also
// handles sendShifted; nothing here sets it (the DJ2GO2 has no shift button).
components.Component.prototype.send = function(value) {
    if (this.midi === undefined || this.midi[0] === undefined || this.midi[1] === undefined) {
        return;
    }
    midi.sendShortMsg(DJ2GO2Touch.Virtual.outStatus(this.midi[0]), this.midi[1], value);
};

// A release: Note Off, or Note On with value 0.
DJ2GO2Touch.Virtual.isRelease = function(value, status) {
    var type = status & 0xF0;
    return type === 0x80 || (type === 0x90 && value === 0);
};

// The presses this engine accepted while it owned the brain and that are not
// released yet, keyed "channel:note".
DJ2GO2Touch.Virtual.held = {};

// fn, run while this engine owns the brain. While passive only the release of
// a held press passes, so a button or jog touch held across a hand-over lets
// go; every other release and every CC is dropped.
DJ2GO2Touch.Virtual.gate = function(fn) {
    return function(_channel, control, value, status) {
        var held = DJ2GO2Touch.Virtual.held, key = (status & 0x0F) + ":" + control;
        if (DJ2GO2Touch.Virtual.isRelease(value, status)) {
            if (!DJ2GO2Touch.Owner.active && !held[key]) {
                return;
            }
            delete held[key];
        } else if (!DJ2GO2Touch.Owner.active) {
            return;
        } else if ((status & 0xF0) === 0x90) {
            held[key] = true;
        }
        return fn.apply(this, arguments);
    };
};

// After the base init() built the decks: every mapped input runs only while
// this engine owns the brain. The XML calls each key as a method at call time,
// so an own `input` on the component replaces the prototype's for every entry.
// The tempo fader's inputMSB/inputLSB call this.input, so they are gated too
// (a passive MSB is still stored, which keeps the next LSB right).
DJ2GO2Touch.Virtual.gateInputs = function() {
    var gate = DJ2GO2Touch.Virtual.gate;
    [DJ2GO2Touch.leftDeck, DJ2GO2Touch.rightDeck].forEach(function(deck) {
        deck.forEachComponent(function(c) {
            c.input = gate(c.input);
        });
        deck.wheelTouch = gate(deck.wheelTouch);
        deck.wheelTurn = gate(deck.wheelTurn);
    });
    DJ2GO2Touch.browseEncoder.input = gate(DJ2GO2Touch.browseEncoder.input);
};

// Mixer fader handler for a [Master] control, gated like every other input.
DJ2GO2Touch.Virtual.mixerFader = function(key) {
    return function(_channel, _control, value, _status, _group) {
        if (DJ2GO2Touch.Owner.active) {
            engine.setParameter("[Master]", key, DJ2GO2Touch.Virtual.midiToParam(value));
        }
    };
};
DJ2GO2Touch.Virtual.crossfader = DJ2GO2Touch.Virtual.mixerFader("crossfader");
DJ2GO2Touch.Virtual.masterGain = DJ2GO2Touch.Virtual.mixerFader("gain");
DJ2GO2Touch.Virtual.headGain = DJ2GO2Touch.Virtual.mixerFader("headGain");

// The twin's commands (0x96). DJ2GO2Touch.Feedback comes from
// Numark_DJ2GO2_Touch_Virtual_feedback.js, which may not be there yet.
//   note 0x00, value > 0: refresh. The twin started after Mixxx, or restarted,
//     so resend every light (and, with Feedback, every state value). Without
//     Feedback, re-trigger every deck component's output.
//   note 0x01, value > 0: take over the brain. While passive, pads 2-4 show this
//     engine's own idle brain, not the board's (the other lights follow Mixxx
//     controls and are right), so twins must draw pads 2-4 from the state CCs
//     (Numark_DJ2GO2_Touch_Virtual_feedback.js). A taken claim refreshes every
//     light and value. A claim is ignored without the skin, or with a skin that lacks
//     brain_owner: nothing changed, no refresh.
DJ2GO2Touch.Virtual.command = function(_channel, control, value, _status, _group) {
    var feedback = DJ2GO2Touch.Feedback;
    if (control === 0x00 && value > 0) {
        if (feedback) {
            feedback.refresh();
        } else {
            [DJ2GO2Touch.leftDeck, DJ2GO2Touch.rightDeck].forEach(function(deck) {
                deck.forEachComponent(function(c) {
                    c.trigger();
                });
            });
        }
    } else if (control === 0x01 && value > 0) {
        if (DJ2GO2Touch.Owner.claim() && feedback) {
            feedback.refresh();
        }
    }
};

// init: the base init (which builds the decks), then the input gates, then the
// state publisher. shutdown: the publisher stops first, so it doesn't report
// the teardown, then the base shutdown.
DJ2GO2Touch.Virtual.baseInit = DJ2GO2Touch.init;
DJ2GO2Touch.Virtual.baseShutdown = DJ2GO2Touch.shutdown;

DJ2GO2Touch.init = function() {
    DJ2GO2Touch.Virtual.baseInit.apply(this, arguments);
    DJ2GO2Touch.Virtual.gateInputs();
    if (DJ2GO2Touch.Feedback) {
        DJ2GO2Touch.Feedback.start();
    }
};

DJ2GO2Touch.shutdown = function() {
    if (DJ2GO2Touch.Feedback) {
        DJ2GO2Touch.Feedback.stop();
    }
    DJ2GO2Touch.Virtual.baseShutdown.apply(this, arguments);
};
