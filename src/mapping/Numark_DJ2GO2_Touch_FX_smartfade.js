// Smart Fade for the Numark DJ2GO2 Touch FX mapping (crossfader + SAMPLER
// pad 4). Split out of Numark_DJ2GO2_Touch_FX_transitions.js to keep each file
// under 500 lines. Loaded after Numark_DJ2GO2_Touch_FX_transitions.js, which
// provides DJ2GO2Touch.clamp; DJ2GO2Touch.LowEq (knobmode.js, loaded next) is
// only used at run time, so the load order does not matter for it.
//
// While both decks play and the fader is between the ends, it does the EQ work
// the DJ2GO2 has no knobs for:
//   - bass swap: the incoming deck's low EQ is cut, and the lows cross over
//     around the fader's centre (42-58 % of travel), so two kick drums and
//     basslines never stack;
//   - tempo glide: if the decks are beatmatched (SYNC, or by hand within
//     0.5 %) and the incoming track's own tempo is within 8 %, the tempo moves
//     from the outgoing track's to the incoming track's as the fader travels,
//     at most 1.5 BPM per second. Bigger gaps: no glide (cut or Brake Out).
// At either end of the fader (last 4 % of travel), or when a deck stops, the
// low EQs go back to where they were, so cueing in headphones is unaffected.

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
    yielded: false,      // someone else changed either deck's tempo: no more glide this transition
    buttons: [],
    connections: [],
};

DJ2GO2Touch.lowEq = function(deck) {
    return "[EqualizerRack1_[Channel" + deck + "]_Effect1]";
};

// 0 = off, 1 = idle, 2 = blending (EQs taken over), 3 = tempo glide running,
// 4 = glide given up to the user for the rest of this transition.
DJ2GO2Touch.SmartFade.state = function() {
    if (!this.enabled) {
        return 0;
    }
    if (this.yielded) {
        return 4;
    }
    if (this.glide && this.glideTimer) {
        return 3;
    }
    return this.active ? 2 : 1;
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
    this.yielded = false;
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
            target: startBpm, done: false,
            lastBpm: engine.getValue("[Channel" + to + "]", "bpm"),
            lastFromBpm: startBpm};
    }
};

// Hand the EQs back; let a running glide settle on the side the fader reached.
DJ2GO2Touch.SmartFade.end = function(t) {
    if (this.active) {
        DJ2GO2Touch.LowEq.set(1, "fade", 1);
        DJ2GO2Touch.LowEq.set(2, "fade", 1);
        this.active = false;
        this.yielded = false; // the transition is over; the next one may glide again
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
    var now = engine.getValue(toG, "bpm");
    var synced = engine.getValue(fromG, "sync_enabled") && engine.getValue(toG, "sync_enabled");
    // Our own writes are tracked in lastBpm (incoming deck) and lastFromBpm
    // (outgoing deck); anything else (a tempo fader, SYNC, the on screen
    // slider) on either deck means the user is driving: stand down (spec §2
    // item 7). With SYNC on both decks the outgoing deck follows our writes to
    // the incoming one, so only the incoming deck tells; a change on the
    // outgoing deck reaches the incoming one through SYNC.
    var fromTouched = !synced && g.lastFromBpm !== null &&
        Math.abs(engine.getValue(fromG, "bpm") - g.lastFromBpm) > 0.01;
    if (Math.abs(now - g.lastBpm) > 0.01 || fromTouched) {
        this.yielded = true;
        this.stopGlide();
        return;
    }
    var cur = now / g.mult;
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
    g.lastBpm = next * g.mult;
    if (synced) {
        g.lastFromBpm = null; // SYNC moves it: not ours to track until we write it again
    } else {
        engine.setValue(fromG, "bpm", next);
        g.lastFromBpm = next;
    }
};

DJ2GO2Touch.SmartFadeButton = function(options) {
    components.Button.call(this, options);
};
DJ2GO2Touch.SmartFadeButton.prototype = new components.Button({
    input: function(_channel, _control, value, status, _group) {
        if (DJ2GO2Touch.Owner.active && DJ2GO2Touch.isPadPress(value, status)) {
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
