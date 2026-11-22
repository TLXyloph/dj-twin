// Custom variant of the stock Numark DJ2GO2 Touch mapping.
//
// AUTO pad mode is stock (1/2/4/8-beat loops).
//
// MANUAL pad mode (stock: loop in/out/toggle/reloop) is replaced by stem
// mutes (Mixxx 2.6 stem files):
//   Pads 1-4: mute stem 1-4 (drums, bass, other, vocals). Tap toggles; hold
//             longer than holdMs to mute only while held. A pad is lit while
//             its stem is audible, dark when muted or the track has no stems.
//
// SAMPLER pad mode is replaced by FX and transitions, using effect unit N
// for deck N (deck 1 -> EffectUnit1, deck 2 -> EffectUnit2):
//   Pad 1: deck FX on/off. Tap toggles; hold longer than holdMs for a
//          momentary throw (FX switches off again on release).
//   Pad 2: deck knob mode (dark = Smart CFX, lit = plain filter, blinking =
//          3/4 echo), in Numark_DJ2GO2_Touch_FX_knobmode.js.
//   Pad 3: Phrase Start (and Brake Out, which has no pad now), in
//          Numark_DJ2GO2_Touch_FX_transitions.js. Pad 4: Smart Fade on/off,
//          together with Smart Fade on the crossfader, in
//          Numark_DJ2GO2_Touch_FX_smartfade.js.
//
// When a virtual DJ2GO2 runs the same scripts in a second engine, only one of
// them runs the shared parts: Numark_DJ2GO2_Touch_FX_owner.js.
var DJ2GO2Touch = {};
// Jog wheel resolution (intervals per revolution) given to scratchEnable; 236 is
// the DJ2GO2 hardware, a virtual controller can set its own.
DJ2GO2Touch.jogIntervalsPerRev = 236;
// deck -> this engine's jog touch started a scratch that it hasn't ended yet
// (Owner.brainDown ends only those; scratch2_enable is shared by all engines).
DJ2GO2Touch.scratchedHere = {};

DJ2GO2Touch.ControllerStatusSysex = [0xF0, 0x00, 0x01, 0x3F, 0x3C, 0x48, 0xF7];
DJ2GO2Touch.padsPerDeck = 4;
DJ2GO2Touch.samplerCount = 2 * DJ2GO2Touch.padsPerDeck;
DJ2GO2Touch.holdMs = 300;

// Phrase counter for the LateNightPhrase skin ([PhraseCounter],deckN_phrase,
// deckN_bar, deckN_beat). Counting starts at the main cue point snapped to the
// beat grid: the cue is phrase 1, bar 1, beat 1. Before the cue the phrase
// number is 0 or negative.
DJ2GO2Touch.beatsPerBar = 4;
DJ2GO2Touch.barsPerPhrase = 8; // the skin labels assume 8 ("Bar n/8")
DJ2GO2Touch.counterDecks = 4;
DJ2GO2Touch.counterIntervalMs = 40;
DJ2GO2Touch.counterLast = {};

// Beats elapsed since the cue point's beat (0 = the cue beat), or null.
DJ2GO2Touch.beatIndex = function(group) {
    var b = DJ2GO2Touch.beatPosition(group);
    return b === null ? null : Math.floor(b + 1e-6);
};

// Fractional beats since the cue point's beat, or null without a beat grid.
DJ2GO2Touch.beatPosition = function(group) {
    if (!engine.getValue(group, "track_loaded")) {
        return null;
    }
    var samples = engine.getValue(group, "track_samples");
    var rate = engine.getValue(group, "track_samplerate");
    var bpm = engine.getValue(group, "local_bpm");
    if (samples <= 0 || rate <= 0 || bpm <= 0) {
        return null;
    }
    // Positions are in interleaved stereo samples (2 per frame).
    var samplesPerBeat = rate * 2 * 60 / bpm;
    var pos = engine.getValue(group, "playposition") * samples;
    var cue = Math.max(0, engine.getValue(group, "cue_point"));
    var gridBeat = engine.getValue(group, "beat_closest");
    var anchor = gridBeat >= 0
        ? gridBeat + Math.round((cue - gridBeat) / samplesPerBeat) * samplesPerBeat
        : cue;
    return (pos - anchor) / samplesPerBeat;
};

DJ2GO2Touch.positionInPhrase = function(beat) {
    var perBar = DJ2GO2Touch.beatsPerBar;
    var perPhrase = perBar * DJ2GO2Touch.barsPerPhrase;
    var mod = function(a, n) {
        return ((a % n) + n) % n;
    };
    return {
        phrase: Math.floor(beat / perPhrase) + 1,
        bar: Math.floor(mod(beat, perPhrase) / perBar) + 1,
        beat: mod(beat, perBar) + 1,
    };
};

DJ2GO2Touch.updateCounters = function() {
    for (var d = 1; d <= DJ2GO2Touch.counterDecks; d++) {
        var beat = DJ2GO2Touch.beatIndex("[Channel" + d + "]");
        var p = beat === null ? {phrase: 0, bar: 0, beat: 0} : DJ2GO2Touch.positionInPhrase(beat);
        ["phrase", "bar", "beat"].forEach(function(item) {
            var key = "deck" + d + "_" + item;
            if (DJ2GO2Touch.counterLast[key] !== p[item]) {
                DJ2GO2Touch.counterLast[key] = p[item];
                engine.setValue("[PhraseCounter]", key, p[item]);
            }
        });
    }
    DJ2GO2Touch.Commands.publish(); // the brain state (Numark_DJ2GO2_Touch_FX_commands.js)
};

// The LateNightPhrase skin sets [PhraseCounter],enabled to 1 when it loads.
// Poll only when it is active so other skins don't get "unknown control"
// warnings on every tick. Retry quickly while Mixxx starts (the skin can load
// after this script), then once a minute so switching skins mid-session works.
// The skin also declares the Brake Out keyboard triggers, brain_owner and the
// brain command and state controls, so Owner.onSkin (Numark_DJ2GO2_Touch_FX_owner.js)
// decides here whether this engine runs the brain, and starts the counter, the
// brake keys and the commands if it does.
DJ2GO2Touch.startCounters = function(attempt) {
    if (engine.getValue("[PhraseCounter]", "enabled")) {
        DJ2GO2Touch.Owner.onSkin();
        return;
    }
    var delay = attempt < 4 ? 2000 * (attempt + 1) : 60000;
    DJ2GO2Touch.retryTimer = engine.beginTimer(delay, function() {
        DJ2GO2Touch.retryTimer = 0;
        DJ2GO2Touch.startCounters(attempt + 1);
    }, true);
};

DJ2GO2Touch.isPadPress = function(value, status) {
    return (status & 0xF0) === 0x90 && value > 0;
};

// One stem-mute pad. Needs options: midi, group ([ChannelN_StemM]),
// deckGroup ([ChannelN]) and number (M).
DJ2GO2Touch.StemPad = function(options) {
    components.Button.call(this, options);
};
DJ2GO2Touch.StemPad.prototype = new components.Button({
    outKey: "mute",
    connect: function() {
        this.connections[0] = engine.makeConnection(this.group, "mute", this.output.bind(this));
        this.connections[1] = engine.makeConnection(this.deckGroup, "stem_count", this.output.bind(this));
    },
    output: function(_value, _group, _control) {
        var hasStem = engine.getValue(this.deckGroup, "stem_count") >= this.number;
        var muted = engine.getValue(this.group, "mute");
        this.send(hasStem && !muted ? this.on : this.off);
    },
    // Every release clears mutedByPress, so only the release paired with the
    // press can end a hold: a stray one later (the twin's link-up Note Offs)
    // must not unmute a stem a tap muted.
    input: function(_channel, _control, value, status, _group) {
        if (DJ2GO2Touch.isPadPress(value, status)) {
            this.mutedByPress = !engine.getValue(this.group, "mute");
            engine.setValue(this.group, "mute", this.mutedByPress ? 1 : 0);
            this.pressedAt = Date.now();
        } else {
            if (this.mutedByPress && Date.now() - this.pressedAt > DJ2GO2Touch.holdMs) {
                engine.setValue(this.group, "mute", 0);
            }
            this.mutedByPress = false;
        }
    },
});

DJ2GO2Touch.init = function() {
    if (engine.getValue("[App]", "num_samplers") < DJ2GO2Touch.samplerCount) {
        engine.setValue("[App]", "num_samplers", DJ2GO2Touch.samplerCount);
    }
    DJ2GO2Touch.leftDeck = new DJ2GO2Touch.Deck([1], 0);
    DJ2GO2Touch.rightDeck = new DJ2GO2Touch.Deck([2], 1);
    if (DJ2GO2Touch.ControllerStatusSysex) { // null for a virtual (no hardware) controller
        midi.sendSysexMsg(DJ2GO2Touch.ControllerStatusSysex, DJ2GO2Touch.ControllerStatusSysex.length);
    }
    // The board runs Smart Fade and the knob modes from the start, skin or not;
    // a virtual device starts nothing until the skin is up (Owner.onSkin).
    if (DJ2GO2Touch.Owner.id === 1) {
        DJ2GO2Touch.Owner.brainUp();
    }
    DJ2GO2Touch.startCounters(0);
};

DJ2GO2Touch.shutdown = function() {
    DJ2GO2Touch.Owner.release();
    if (DJ2GO2Touch.counterTimer) {
        engine.stopTimer(DJ2GO2Touch.counterTimer);
    }
    if (DJ2GO2Touch.retryTimer) {
        engine.stopTimer(DJ2GO2Touch.retryTimer);
    }
    // A passive engine started none of this, and must not reset the owner's
    // knob slots or EQs on its way out.
    if (DJ2GO2Touch.Owner.active) {
        DJ2GO2Touch.SmartFade.shutdown();
        DJ2GO2Touch.BrakeKeys.shutdown();
        DJ2GO2Touch.leftDeck.knobMode.shutdown();
        DJ2GO2Touch.rightDeck.knobMode.shutdown();
        DJ2GO2Touch.Owner.active = false;
    }
    DJ2GO2Touch.leftDeck.shutdown();
    DJ2GO2Touch.rightDeck.shutdown();
};

DJ2GO2Touch.browseEncoder = new components.Encoder({
    previewSeekEnabled: false,
    onKnobEvent: function(rotateValue) {
        if (rotateValue !== 0) {
            if (this.previewSeekEnabled) {
                var oldPos = engine.getValue("[PreviewDeck1]", "playposition");
                var newPos = Math.max(0, oldPos + (0.05 * rotateValue));
                engine.setValue("[PreviewDeck1]", "playposition", newPos);
                if (engine.getValue("[PreviewDeck1]", "play") === 0) {
                    engine.setValue("[PreviewDeck1]", "play", 1);
                }
            } else {
                engine.setValue("[Playlist]", "SelectTrackKnob", rotateValue);
            }
        }
    },
    onButtonEvent: function() {
        if (engine.getValue("[PreviewDeck1]", "play")) {
            script.triggerControl("[PreviewDeck1]", "stop");
            this.previewSeekEnabled = false;
        } else {
            engine.setValue("[PreviewDeck1]", "LoadSelectedTrackAndPlay", 1);
            this.previewSeekEnabled = true;
        }
    },
    input: function(channel, control, value, status, _group) {
        switch (status) {
        case 0xBF:
            var rotateValue = (value === 127) ? -1 : ((value === 1) ? 1 : 0);
            this.onKnobEvent(rotateValue);
            break;
        case 0x9F:
            this.onButtonEvent();
        }
    }
});

DJ2GO2Touch.Deck = function(deckNumbers, midiChannel) {
    components.Deck.call(this, deckNumbers);
    this.playButton = new components.PlayButton([0x90 + midiChannel, 0x00]);
    this.cueButton = new components.CueButton([0x90 + midiChannel, 0x01]);
    this.syncButton = new components.SyncButton([0x90 + midiChannel, 0x02]);

    this.pflButton = new components.Button({
        midi: [0x90 + midiChannel, 0x1B],
        key: "pfl"
    });

    this.loadButton = new components.Button({
        midi: [0x9F, 0x02 + midiChannel],
        key: "LoadSelectedTrack",
        input: function(channel, control, value, status, _group) {
            this.send(this.isPress(channel, control, value, status) ? this.on : this.off);
            components.Button.prototype.input.apply(this, arguments);
        }
    });

    // Deck knob: drives the Quick Effect chain (Smart CFX) unless the knob
    // mode (SAMPLER pad 2) is the 3/4 echo, which takes the knob itself.
    this.knobMode = new DJ2GO2Touch.KnobMode(script.deckFromGroup(this.currentDeck));
    this.preGain = new components.Pot({
        midi: [0xB0 + midiChannel, 0x16],
        group: "[QuickEffectRack1_" + this.currentDeck + "]",
        key: "super1",
        knobMode: this.knobMode,
        input: function(_channel, _control, value, _status, _group) {
            if (!this.knobMode.input(this.inValueScale(value))) {
                components.Pot.prototype.input.apply(this, arguments);
            }
        },
    });

    this.tempoFader = new components.Pot({
        group: "[Channel" + script.deckFromGroup(this.currentDeck) + "]",
        midi: [0xB0 + midiChannel, 0x09],
        key: "rate",
        invert: true
    });

    this.hotcueButtons = [];
    this.beatloopButtons = [];
    for (var i = 1; i <= 4; i++) {
        this.hotcueButtons[i] = new components.HotcueButton({
            group: "[Channel" + script.deckFromGroup(this.currentDeck) + "]",
            midi: [0x94 + midiChannel, 0x00 + i],
            number: i,
            input: function(channel, control, value, _status, _group) {
                // DJ2GO2/DJ2GO2 Touch does not have a "shift" button,
                // but when in CUES Pad Mode, holding the PAD MODE button will
                // cause the controller to send messages where the originating midi
                // control is offset by 8.
                // this "feature" only applies to the CUES PAD MODE. Holding the button
                // in other modes does nothing.
                if (control <= 8) {
                    engine.setValue(this.group, "hotcue_" + this.number + "_activate", value);
                } else {
                    engine.setValue(this.group, "hotcue_" + this.number + "_clear", value);
                }
            },
        });
        this.beatloopButtons[i] = new components.Button({
            group: "[Channel" + script.deckFromGroup(this.currentDeck) + "]",
            midi: [0x94 + midiChannel, 0x10 + i],
            number: i,
            key: "beatloop_" + Math.pow(2, i-1) + "_toggle"
        });
    }

    var deckNum = script.deckFromGroup(this.currentDeck);
    var fxUnit = "[EffectRack1_EffectUnit" + deckNum + "]";
    var routeKey = "group_[Channel" + deckNum + "]_enable";
    var isPadPress = DJ2GO2Touch.isPadPress;

    this.stemButtons = [];
    for (var s = 1; s <= 4; s++) {
        this.stemButtons[s] = new DJ2GO2Touch.StemPad({
            midi: [0x94 + midiChannel, 0x20 + s],
            group: "[Channel" + deckNum + "_Stem" + s + "]",
            deckGroup: "[Channel" + deckNum + "]",
            number: s,
        });
    }

    this.fxButtons = [];
    this.fxButtons[1] = new components.Button({
        midi: [0x94 + midiChannel, 0x31],
        group: fxUnit,
        outKey: routeKey,
        // Every release clears turnedOn, as for the stem pads: a stray release
        // later must not switch off FX a tap turned on.
        input: function(_channel, _control, value, status, _group) {
            if (isPadPress(value, status)) {
                this.turnedOn = !engine.getValue(this.group, routeKey);
                if (this.turnedOn) {
                    engine.setValue(this.group, "enabled", 1);
                    engine.setValue(DJ2GO2Touch.activeFxSlot(fxUnit), "enabled", 1);
                }
                engine.setValue(this.group, routeKey, this.turnedOn ? 1 : 0);
                this.pressedAt = Date.now();
            } else {
                if (this.turnedOn && Date.now() - this.pressedAt > DJ2GO2Touch.holdMs) {
                    engine.setValue(this.group, routeKey, 0);
                }
                this.turnedOn = false;
            }
        },
    });
    this.fxButtons[2] = new DJ2GO2Touch.KnobModeButton({
        midi: [0x94 + midiChannel, 0x32],
        knobMode: this.knobMode,
    });
    this.fxButtons[3] = new DJ2GO2Touch.PhraseStartButton({
        midi: [0x94 + midiChannel, 0x33],
    });
    this.fxButtons[4] = new DJ2GO2Touch.SmartFadeButton({
        midi: [0x94 + midiChannel, 0x34],
    });

    this.wheelTouch = function(channel, control, value, status, _group) {
        var deck = script.deckFromGroup(this.currentDeck);
        if ((status & 0xF0) === 0x90 && value > 0) { // Note On with value 0 is a release
            var alpha = 1.0/8;
            var beta = alpha/32;
            engine.scratchEnable(deck, DJ2GO2Touch.jogIntervalsPerRev, 33+1/3, alpha, beta);
            DJ2GO2Touch.scratchedHere[deck] = true;
        } else {
            engine.scratchDisable(deck);
            DJ2GO2Touch.scratchedHere[deck] = false;
        }
    };

    this.wheelTurn = function(channel, control, value, _status, _group) {
        // When the jog wheel is turned in counter-clockwise direction, value is
        // greater than 64 (= 0x40). If it's turned in clockwise
        // direction, the value is smaller than 64.
        var newValue = value > 64 ? (value - 128) : value;
        var deck = script.deckFromGroup(this.currentDeck);
        if (engine.isScratching(deck)) {
            engine.scratchTick(deck, newValue); // Scratch!
        } else {
            engine.setValue(this.currentDeck, "jog", newValue); // Pitch bend
        }
    };

    this.reconnectComponents(function(c) {
        if (c.group === undefined) {
            c.group = this.currentDeck;
        }
    });
};

DJ2GO2Touch.Deck.prototype = new components.Deck();
