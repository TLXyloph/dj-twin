// Transitions for the Numark DJ2GO2 Touch FX mapping. Loaded after
// Numark_DJ2GO2_Touch_FX_scripts.js (which defines DJ2GO2Touch and the
// phrase-grid helpers used here).
//
// SAMPLER pads:
//   Pad 2: deck knob mode (Numark_DJ2GO2_Touch_FX_knobmode.js). Brake Out
//          below no longer has a pad but is kept for a future gesture.
//   Pad 3: Phrase Start (either deck). The stopped deck starts on beat 1 of
//          the playing deck's next phrase.
//   Pad 4: Smart Fade on/off (on by default; pad 4 on both decks is lit).
//
// Smart Fade (crossfader). While both decks play and the fader is between the
// ends, it does the EQ work the DJ2GO2 has no knobs for:
//   - bass swap: the incoming deck's low EQ is cut, and the lows cross over
//     around the fader's centre (42-58 % of travel), so two kick drums and
//     basslines never stack;
//   - tempo glide: if the decks are beatmatched (SYNC, or by hand within
//     0.5 %) and the incoming track's own tempo is within 8 %, the tempo moves
//     from the outgoing track's to the incoming track's as the fader travels,
//     at most 1.5 BPM per second. Bigger gaps: no glide (cut or Brake Out).
// At either end of the fader (last 4 % of travel), or when a deck stops, the
// low EQs go back to where they were, so cueing in headphones is unaffected.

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
        if (DJ2GO2Touch.isPadPress(value, status)) {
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
// and call press(). Press during the outgoing track's last phrase. brakeBeats before the phrase
// ends it starts Mixxx's vinyl brake, sized so the deck stops on the next
// phrase's beat 1, where the incoming track drops. Pressed later than that,
// the brake is shortened to still land on the downbeat. No beat grid: a 1 s
// brake right away. Press again to cancel (also mid-brake). Lit while armed.
DJ2GO2Touch.brakeBeats = 2;
// engine.brake() factor -> time to stop in ms, from the brake filter in Mixxx
// 2.6 (controllerscriptinterfacelegacy.cpp, 1 ms scratch timer).
DJ2GO2Touch.brakeTable = [[1, 2413], [3, 1967], [6, 1583], [10, 1291], [15, 1074], [22, 891],
    [32, 735], [45, 615], [65, 505], [90, 424], [130, 348], [200, 277], [300, 223]];

DJ2GO2Touch.brakeFactor = function(ms) {
    var t = DJ2GO2Touch.brakeTable;
    if (ms >= t[0][1]) {
        return t[0][0];
    }
    for (var i = 1; i < t.length; i++) {
        if (ms >= t[i][1]) { // interpolate on log scales between rows i-1 and i
            var f = Math.log(ms / t[i - 1][1]) / Math.log(t[i][1] / t[i - 1][1]);
            return t[i - 1][0] * Math.pow(t[i][0] / t[i - 1][0], f);
        }
    }
    return t[t.length - 1][0];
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
        if (this.state === "braking") {
            engine.brake(this.deckNumber, false);
            this.reset();
        } else if (this.state === "armed") {
            this.reset();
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
                this.reset();
            }
            return;
        }
        if (!playing) {
            this.reset();
            return;
        }
        var bpm = engine.getValue(this.deckGroup, "bpm");
        var b = DJ2GO2Touch.beatPosition(this.deckGroup);
        if (this.target === null || b === null || bpm <= 0) {
            this.brake(1000);
            return;
        }
        var toGo = this.target - b;
        if (toGo <= DJ2GO2Touch.brakeBeats) {
            this.brake(Math.max(toGo, 0.25) * 60000 / bpm);
        }
    },
    brake: function(ms) {
        this.state = "braking";
        this.deadline = Date.now() + ms + 3000;
        engine.brake(this.deckNumber, true, DJ2GO2Touch.brakeFactor(ms));
    },
    reset: function() {
        if (this.timer) {
            engine.stopTimer(this.timer);
            this.timer = 0;
        }
        this.state = null;
        this.send(this.off);
    },
});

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
                if (value > 0) {
                    engine.setValue("[PhraseCounter]", key, 0);
                    this.outs[d].press();
                }
            }.bind(this));
            if (conn) {
                this.connections.push(conn);
            }
        }, this);
    },
    disconnect: function() {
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

// ---- Smart Fade (crossfader + SAMPLER pad 4) -------------------------------
DJ2GO2Touch.SmartFade = {
    enabled: true,
    edge: 0.04,          // fader travel (0 = left/deck 1, 1 = right/deck 2) counted as an end
    swapFrom: 0.42,      // bass swap window
    swapTo: 0.58,
    beatmatchPct: 0.5,   // glide only when the decks already run in time
    maxGlidePct: 8,      // glide only for tempo gaps up to this
    glideBpmPerSec: 1.5,
    glideMs: 50,
    active: false,       // blend in progress (EQs taken over, via DJ2GO2Touch.LowEq)
    fromDeck: null,      // deck the fader last rested on
    glide: null,
    glideTimer: 0,
    buttons: [],
    connections: [],
};

DJ2GO2Touch.lowEq = function(deck) {
    return "[EqualizerRack1_[Channel" + deck + "]_Effect1]";
};

DJ2GO2Touch.SmartFade.playing = function(deck) {
    return engine.getValue("[Channel" + deck + "]", "play") > 0;
};

// Reacts to the crossfader control itself (hardware fader or on screen) and
// to either deck starting or stopping.
DJ2GO2Touch.SmartFade.init = function() {
    var update = this.update.bind(this);
    this.connections = [
        engine.makeConnection("[Master]", "crossfader", update),
        engine.makeConnection("[Channel1]", "play", update),
        engine.makeConnection("[Channel2]", "play", update),
    ];
};

DJ2GO2Touch.SmartFade.shutdown = function() {
    this.connections.forEach(function(c) {
        c.disconnect();
    });
    this.end(engine.getParameter("[Master]", "crossfader"));
    this.stopGlide();
};

DJ2GO2Touch.SmartFade.setEnabled = function(on) {
    this.enabled = on;
    this.update();
    this.buttons.forEach(function(b) {
        b.output();
    });
};

DJ2GO2Touch.SmartFade.update = function() {
    var t = engine.getParameter("[Master]", "crossfader");
    if (t <= this.edge) {
        this.fromDeck = 1;
    } else if (t >= 1 - this.edge) {
        this.fromDeck = 2;
    }
    var both = this.playing(1) && this.playing(2);
    if (!this.enabled || !both || t <= this.edge || t >= 1 - this.edge) {
        this.end(t);
        return;
    }
    if (!this.active) {
        this.start(t);
    }
    var s = DJ2GO2Touch.clamp((t - this.swapFrom) / (this.swapTo - this.swapFrom), 0, 1);
    s = s * s * (3 - 2 * s); // smoothstep
    DJ2GO2Touch.LowEq.set(1, "fade", 1 - s);
    DJ2GO2Touch.LowEq.set(2, "fade", s);
    var g = this.glide;
    if (g && !g.done) {
        var travel = g.from === 1 ? t : 1 - t;
        var p = DJ2GO2Touch.clamp((travel - this.edge) / (1 - 2 * this.edge), 0, 1);
        g.target = g.startBpm + (g.endBpm - g.startBpm) * p;
        this.startGlideTimer();
    }
};

DJ2GO2Touch.SmartFade.start = function(t) {
    this.active = true;
    this.stopGlide();
    var from = this.fromDeck || (t < 0.5 ? 1 : 2), to = 3 - from;
    var startBpm = engine.getValue("[Channel" + from + "]", "bpm");
    var toBpm = engine.getValue("[Channel" + to + "]", "bpm");
    var native = engine.getValue("[Channel" + to + "]", "file_bpm");
    if (startBpm <= 0 || toBpm <= 0 || native <= 0) {
        return;
    }
    // Octave of the incoming deck relative to the outgoing one (half/double time)
    var mult = [1, 2, 0.5].reduce(function(best, m) {
        return Math.abs(toBpm / m / startBpm - 1) < Math.abs(toBpm / best / startBpm - 1) ? m : best;
    }, 1);
    var matched = Math.abs(toBpm / mult / startBpm - 1) * 100 <= this.beatmatchPct;
    var endBpm = native / mult;
    var gap = Math.abs(endBpm / startBpm - 1) * 100;
    if (matched && gap > 0.05 && gap <= this.maxGlidePct) {
        this.glide = {from: from, to: to, mult: mult, startBpm: startBpm, endBpm: endBpm,
            target: startBpm, done: false};
    }
};

// Hand the EQs back; let a running glide settle on the side the fader reached.
DJ2GO2Touch.SmartFade.end = function(t) {
    if (this.active) {
        DJ2GO2Touch.LowEq.set(1, "fade", 1);
        DJ2GO2Touch.LowEq.set(2, "fade", 1);
        this.active = false;
    }
    var g = this.glide;
    if (!g) {
        return;
    }
    if (!this.enabled || !this.playing(g.to)) {
        this.stopGlide();
        return;
    }
    if (g.done) {
        return;
    }
    var atTo = g.to === 2 ? t >= 1 - this.edge : t <= this.edge;
    // Incoming deck reached, or the outgoing deck stopped: settle on the
    // incoming track's own tempo. Back at the start: return to the old tempo.
    g.target = (atTo || !this.playing(g.from)) ? g.endBpm : g.startBpm;
    g.done = true;
    this.startGlideTimer();
};

DJ2GO2Touch.SmartFade.startGlideTimer = function() {
    if (!this.glideTimer) {
        this.glideTimer = engine.beginTimer(this.glideMs, this.glideTick.bind(this));
    }
};

DJ2GO2Touch.SmartFade.stopGlide = function() {
    if (this.glideTimer) {
        engine.stopTimer(this.glideTimer);
        this.glideTimer = 0;
    }
    this.glide = null;
};

DJ2GO2Touch.SmartFade.glideTick = function() {
    var g = this.glide;
    if (!g || !this.playing(g.to)) {
        this.stopGlide();
        return;
    }
    var fromG = "[Channel" + g.from + "]", toG = "[Channel" + g.to + "]";
    var cur = engine.getValue(toG, "bpm") / g.mult;
    var diff = g.target - cur;
    if (Math.abs(diff) < 0.005) {
        if (g.done) {
            this.stopGlide();
        }
        return;
    }
    var step = this.glideBpmPerSec * this.glideMs / 1000;
    var next = cur + DJ2GO2Touch.clamp(diff, -step, step);
    // With SYNC on both decks, one change moves both; otherwise move both.
    engine.setValue(toG, "bpm", next * g.mult);
    if (!(engine.getValue(fromG, "sync_enabled") && engine.getValue(toG, "sync_enabled"))) {
        engine.setValue(fromG, "bpm", next);
    }
};

DJ2GO2Touch.SmartFadeButton = function(options) {
    components.Button.call(this, options);
};
DJ2GO2Touch.SmartFadeButton.prototype = new components.Button({
    input: function(_channel, _control, value, status, _group) {
        if (DJ2GO2Touch.isPadPress(value, status)) {
            DJ2GO2Touch.SmartFade.setEnabled(!DJ2GO2Touch.SmartFade.enabled);
        }
    },
    connect: function() {
        if (DJ2GO2Touch.SmartFade.buttons.indexOf(this) === -1) {
            DJ2GO2Touch.SmartFade.buttons.push(this);
        }
    },
    disconnect: function() {},
    trigger: function() {
        this.output();
    },
    output: function() {
        this.send(DJ2GO2Touch.SmartFade.enabled ? this.on : this.off);
    },
});
