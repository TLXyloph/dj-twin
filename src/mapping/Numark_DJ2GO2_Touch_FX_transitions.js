// Transitions for the Numark DJ2GO2 Touch FX mapping. Loaded after
// Numark_DJ2GO2_Touch_FX_scripts.js (which defines DJ2GO2Touch and the
// phrase-grid helpers used here).
//
// SAMPLER pads:
//   Pad 2: deck knob mode (Numark_DJ2GO2_Touch_FX_knobmode.js). Brake Out
//          below no longer has a pad but is kept for a future gesture.
//   Pad 3: Phrase Start (either deck). The stopped deck starts on beat 1 of
//          the playing deck's next phrase.
//   Pad 4: Smart Fade on/off (Numark_DJ2GO2_Touch_FX_smartfade.js; on by
//          default; pad 4 on both decks is lit).
//
// Smart Fade (pad 4 and the crossfader) lives in
// Numark_DJ2GO2_Touch_FX_smartfade.js, loaded right after this file.

DJ2GO2Touch.nextPhraseBoundary = function(group) {
    var perPhrase = DJ2GO2Touch.beatsPerBar * DJ2GO2Touch.barsPerPhrase;
    var b = DJ2GO2Touch.beatPosition(group);
    return b === null ? null : (Math.floor(b / perPhrase + 1e-6) + 1) * perPhrase;
};

// First slot of an effect unit with an effect loaded (Effect1 if none), so
// Echo works in any slot of the unit.
DJ2GO2Touch.activeFxSlot = function(fxUnit) {
    var base = fxUnit.slice(0, -1);
    for (var i = 1; i <= 4; i++) {
        if (engine.getValue(base + "_Effect" + i + "]", "loaded")) {
            return base + "_Effect" + i + "]";
        }
    }
    return base + "_Effect1]";
};

DJ2GO2Touch.clamp = function(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
};

// ---- Phrase Start (SAMPLER pad 3) ------------------------------------------
// Press pad 3 on either deck while one deck plays and the other is loaded and
// stopped: the stopped deck starts on beat 1 of the playing deck's next 8-bar
// phrase (the phrase counter's grid). Park the incoming deck on its first
// downbeat first (CUE). Quantize is switched on for the start, so Mixxx lines
// the beats up exactly even though this polls every 20 ms; it fires a tenth of
// a beat early and Mixxx shifts the start into phase. Pad 3 is lit on both
// decks while armed; press either again to cancel. Disarms if the playing deck
// stops or the other deck is started by hand. No beat grid: starts at once.
DJ2GO2Touch.pollMs = 20;
DJ2GO2Touch.phraseStartLeadBeats = 0.1;
DJ2GO2Touch.quantizeRestoreMs = 1000;

DJ2GO2Touch.PhraseStart = {
    armed: null, // {from, to, target}
    timer: 0,
    buttons: [],
};

DJ2GO2Touch.PhraseStart.playing = function(deck) {
    return engine.getValue("[Channel" + deck + "]", "play") > 0;
};

DJ2GO2Touch.PhraseStart.press = function() {
    if (this.armed) {
        this.disarm();
        return;
    }
    var p1 = this.playing(1), p2 = this.playing(2);
    if (p1 === p2) { // needs exactly one deck playing
        return;
    }
    var from = p1 ? 1 : 2, to = 3 - from;
    if (!engine.getValue("[Channel" + to + "]", "track_loaded")) {
        return;
    }
    this.armed = {from: from, to: to,
        target: DJ2GO2Touch.nextPhraseBoundary("[Channel" + from + "]")};
    this.timer = engine.beginTimer(DJ2GO2Touch.pollMs, this.tick.bind(this));
    this.showLeds();
    this.tick();
};

DJ2GO2Touch.PhraseStart.tick = function() {
    var a = this.armed;
    if (!a) {
        return;
    }
    if (!this.playing(a.from) || this.playing(a.to)) {
        this.disarm();
        return;
    }
    var toG = "[Channel" + a.to + "]";
    var b = DJ2GO2Touch.beatPosition("[Channel" + a.from + "]");
    // Fire early only if the incoming deck has a grid, so quantize can align it.
    var lead = engine.getValue(toG, "local_bpm") > 0 ? DJ2GO2Touch.phraseStartLeadBeats : 0;
    if (a.target === null || b === null || a.target - b <= lead) {
        this.fire(toG);
    }
};

DJ2GO2Touch.PhraseStart.fire = function(toG) {
    var hadQuantize = engine.getValue(toG, "quantize");
    engine.setValue(toG, "quantize", 1);
    engine.setValue(toG, "play", 1);
    if (!hadQuantize) {
        engine.beginTimer(DJ2GO2Touch.quantizeRestoreMs, function() {
            engine.setValue(toG, "quantize", 0);
        }, true);
    }
    this.disarm();
};

DJ2GO2Touch.PhraseStart.disarm = function() {
    if (this.timer) {
        engine.stopTimer(this.timer);
        this.timer = 0;
    }
    this.armed = null;
    this.showLeds();
};

DJ2GO2Touch.PhraseStart.showLeds = function() {
    this.buttons.forEach(function(b) {
        b.output();
    });
};

DJ2GO2Touch.PhraseStartButton = function(options) {
    components.Button.call(this, options);
};
DJ2GO2Touch.PhraseStartButton.prototype = new components.Button({
    input: function(_channel, _control, value, status, _group) {
        if (DJ2GO2Touch.Owner.active && DJ2GO2Touch.isPadPress(value, status)) {
            DJ2GO2Touch.PhraseStart.press();
        }
    },
    connect: function() {
        if (DJ2GO2Touch.PhraseStart.buttons.indexOf(this) === -1) {
            DJ2GO2Touch.PhraseStart.buttons.push(this);
        }
    },
    disconnect: function() {},
    trigger: function() {
        this.output();
    },
    output: function() {
        this.send(DJ2GO2Touch.PhraseStart.armed ? this.on : this.off);
    },
});

// ---- Brake Out (keyboard ⌃Q / ⌃P; SAMPLER pad 2 is the knob mode now) ------
// Construct with options {deckGroup, deckNumber} (midi optional, for a pad LED)
// and call press(). Press during the outgoing track's last phrase: Mixxx's
// vinyl brake then stops the deck on the next phrase's beat 1, where the
// incoming track drops. The brake takes about brakeBeats beats to stop, and a
// slowing deck covers only about half the ground it would at full speed, so it
// starts where the travel left equals the brake's travel: about a beat before
// the phrase ends. Pressed later than that, a shorter (harder) brake still
// lands on the downbeat. No beat grid: a 1 s brake right away. Lit while armed.
// Once armed, another press is ignored: nothing shows on screen while it waits
// (about a phrase), and a second press out of doubt used to cancel it. To
// cancel, double-tap (two presses within brakeDoubleTapMs). A press during the
// brake itself cancels it at once (the deck plays on).
DJ2GO2Touch.brakeBeats = 2;
DJ2GO2Touch.brakeDoubleTapMs = 400;
// engine.brake() factor -> [factor, ms to stop, travel]. The travel is the
// distance the deck covers while braking, in ms of full-speed playback (the
// integral of its rate over the stop time). From Mixxx 2.6's brake filter
// (controllerscriptinterfacelegacy.cpp brake() and scratchProcess(): an
// alpha-beta filter on a 1 ms timer that stops the deck below rate 0.01), as
// simulated by tests/mapping/brake_sim.js with m_rampFactor 0 (the deck's jog
// never touched in this engine). After a jog touch (0.001) a brake travels up
// to 1.3 % (14 ms) further.
DJ2GO2Touch.brakeTable = [[1, 2342, 1092.1], [3, 1923, 949.7], [7, 1470, 772.7], [15, 1061, 590.1],
    [30, 753, 436.8], [60, 523, 312.9], [120, 361, 220.6], [250, 244, 151.4], [500, 169, 106],
    [1000, 118, 74.3], [2000, 82, 52.2], [4000, 58, 36.7], [8000, 41, 25.9], [16000, 29, 18.2],
    [32000, 20, 12.9]];

// Table column `from` = value -> column `to`, clamped to the table's ends.
// Interpolates on log scales. The times fall as a power of the factor Mixxx
// actually uses, 1 + (factor - 1) / 10 = (factor + 9) / 10, so the factor
// column is taken as log(factor + 9): plain log(factor) is off by up to 15 ms
// of travel between the first rows.
DJ2GO2Touch.brakeLookup = function(from, value, to) {
    var t = DJ2GO2Touch.brakeTable, last = t.length - 1;
    var key = function(col, v) { return Math.log(col === 0 ? v + 9 : v); };
    var unkey = function(col, x) { return col === 0 ? Math.exp(x) - 9 : Math.exp(x); };
    var rising = t[last][from] > t[0][from]; // factors rise down the table, times fall
    var reached = function(row) { return rising ? value <= row[from] : value >= row[from]; };
    if (reached(t[0])) {
        return t[0][to];
    }
    for (var i = 1; i <= last; i++) {
        if (reached(t[i])) {
            var a = t[i - 1], b = t[i];
            var f = (key(from, value) - key(from, a[from])) / (key(from, b[from]) - key(from, a[from]));
            return unkey(to, key(to, a[to]) + f * (key(to, b[to]) - key(to, a[to])));
        }
    }
    return t[last][to];
};

// Factor for a brake that stops in `ms`.
DJ2GO2Touch.brakeFactor = function(ms) {
    return DJ2GO2Touch.brakeLookup(1, ms, 0);
};

// Factor for a brake that covers `ms` of full-speed playback before it stops.
DJ2GO2Touch.brakeFactorForTravel = function(ms) {
    return DJ2GO2Touch.brakeLookup(2, ms, 0);
};

DJ2GO2Touch.BrakeOut = function(options) {
    components.Button.call(this, options);
};
DJ2GO2Touch.BrakeOut.prototype = new components.Button({
    // Needs options: deckGroup, deckNumber (midi optional).
    state: null, // null | "armed" | "braking"
    trigger: function() {
        this.send(this.state ? this.on : this.off);
    },
    input: function(_channel, _control, value, status, _group) {
        if (DJ2GO2Touch.isPadPress(value, status)) {
            this.press();
        }
    },
    press: function() {
        this.trace("press (state " + this.state + ")");
        var now = Date.now();
        var doubleTap = this.lastPressAt !== undefined && now - this.lastPressAt <= DJ2GO2Touch.brakeDoubleTapMs;
        this.lastPressAt = now;
        if (this.state === "braking") {
            engine.brake(this.deckNumber, false);
            this.reset();
        } else if (this.state === "armed") {
            if (doubleTap) {
                this.reset();
            }
        } else if (engine.getValue(this.deckGroup, "play")) {
            this.target = DJ2GO2Touch.nextPhraseBoundary(this.deckGroup);
            this.state = "armed";
            this.send(this.on);
            this.timer = engine.beginTimer(DJ2GO2Touch.pollMs, this.tick.bind(this));
            this.tick();
        }
    },
    tick: function() {
        var playing = engine.getValue(this.deckGroup, "play");
        if (this.state === "braking") { // Mixxx stops the deck when the brake ends
            if (!playing || Date.now() > this.deadline) {
                this.trace(playing ? "deadline passed, still playing" : "stopped");
                this.reset();
            }
            return;
        }
        if (!playing) {
            this.trace("disarmed: deck stopped before the brake");
            this.reset();
            return;
        }
        var bpm = engine.getValue(this.deckGroup, "bpm");
        var b = DJ2GO2Touch.beatPosition(this.deckGroup);
        if (this.target === null || b === null || bpm <= 0) {
            this.brake(DJ2GO2Touch.brakeFactor(1000));
            return;
        }
        var beatMs = 60000 / bpm;
        var travel = Math.max(this.target - b, 0) * beatMs; // to beat 1, in ms at full speed
        var reach = DJ2GO2Touch.brakeLookup(1, DJ2GO2Touch.brakeBeats * beatMs, 2); // a brakeBeats-long brake's travel
        if (DJ2GO2Touch.brakeTrace && Math.floor(b) !== this.lastTraceBeat) {
            this.lastTraceBeat = Math.floor(b);
            this.trace("armed: travel " + travel.toFixed(0) + " ms, reach " + reach.toFixed(0) + " ms");
        }
        // Start within half a poll either side of that point, so the brake
        // stays within 10 ms of brakeBeats long. It is sized to the travel
        // actually left, so where the poll lands doesn't move the stop.
        if (travel <= reach + DJ2GO2Touch.pollMs / 2) {
            this.brake(DJ2GO2Touch.brakeFactorForTravel(travel));
        }
    },
    brake: function(factor) {
        this.trace("brake factor " + factor.toFixed(2));
        this.state = "braking";
        this.deadline = Date.now() + DJ2GO2Touch.brakeLookup(0, factor, 1) + 3000;
        engine.brake(this.deckNumber, true, factor);
    },
    reset: function() {
        if (this.state !== null) {
            this.trace("reset (state " + this.state + ")");
        }
        if (this.timer) {
            engine.stopTimer(this.timer);
            this.timer = 0;
        }
        this.state = null;
        this.send(this.off);
    },
});

// Debug trace, off by default (it found the 2026-11-21 re-press bug): set true to
// log each press, the armed countdown (one line a beat) and each brake/stop with
// the beat position. It uses console.error because Mixxx drops a script's
// console.log unless started with --controller-debug.
DJ2GO2Touch.brakeTrace = false;
DJ2GO2Touch.BrakeOut.prototype.trace = function(what) {
    if (!DJ2GO2Touch.brakeTrace) {
        return;
    }
    var b = DJ2GO2Touch.beatPosition(this.deckGroup);
    console.error("BrakeOut D" + this.deckNumber + " " + what + ": beat " + (b === null ? "none" : b.toFixed(3)) +
        ", target " + this.target + ", bpm " + engine.getValue(this.deckGroup, "bpm").toFixed(2) +
        ", engine " + DJ2GO2Touch.Owner.id);
};

// Keyboard triggers. The LateNightPhrase skin declares [PhraseCounter],
// brake_out_deck1/2 and Custom.kbd.cfg maps ⌃Q / ⌃P to them. A key press sets
// the control above 0; it is reset to 0 here so every press is a change (macOS
// can drop key releases). connect() runs once the skin is up (startCounters).
DJ2GO2Touch.BrakeKeys = {
    decks: [1, 2],
    outs: {},
    connections: [],
    connect: function() {
        this.disconnect();
        this.decks.forEach(function(d) {
            var key = "brake_out_deck" + d;
            if (!this.outs[d]) {
                this.outs[d] = new DJ2GO2Touch.BrakeOut({deckGroup: "[Channel" + d + "]", deckNumber: d});
            }
            var conn = engine.makeConnection("[PhraseCounter]", key, function(value) {
                if (DJ2GO2Touch.brakeTrace) {
                    console.error("BrakeKeys " + key + " = " + value);
                }
                if (value > 0) {
                    engine.setValue("[PhraseCounter]", key, 0);
                    this.outs[d].press();
                }
            }.bind(this));
            if (conn) {
                this.connections.push(conn);
            }
        }, this);
        if (DJ2GO2Touch.brakeTrace) {
            console.error("BrakeKeys connected: " + this.connections.length + " connection(s), engine " + DJ2GO2Touch.Owner.id);
        }
    },
    disconnect: function() {
        if (DJ2GO2Touch.brakeTrace && this.connections.length) {
            console.error("BrakeKeys disconnected, engine " + DJ2GO2Touch.Owner.id);
        }
        this.connections.forEach(function(c) { c.disconnect(); });
        this.connections = [];
    },
    shutdown: function() {
        this.disconnect();
        for (var d in this.outs) {
            if (this.outs[d].state === "braking") {
                engine.brake(this.outs[d].deckNumber, false);
            }
            this.outs[d].reset();
        }
    },
};
