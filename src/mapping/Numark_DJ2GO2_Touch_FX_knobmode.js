// Deck knob modes for the Numark DJ2GO2 Touch FX mapping. Loaded after
// Numark_DJ2GO2_Touch_FX_transitions.js.
//
// SAMPLER pad 2 cycles its deck's knob (which drives the deck's Quick Effect
// chain, Smart CFX) through three modes:
//   Smart CFX (pad dark): left = low-pass + echo, right = high-pass + echo +
//             reverb (the Smart CFX chain as before).
//   Filter    (pad lit): plain filter. Left = low-pass, right = high-pass.
//   3/4 Echo  (pad blinks): Yousuke Yukimatsu's Firestarter -> Kuliki move
//             (Boiler Room Tokyo, ~19:16-19:23). Turning the knob either way
//             from the centre builds a 3/4-beat echo (more send and feedback
//             the further you turn) and dips the deck's low EQ a little (to
//             -6 dB at the end of travel). Back to the centre: the echo is
//             killed on the nearest beat (tail cut dead, not left ringing) and
//             the lows come straight back. On entering the mode the knob does
//             nothing until it has passed the centre once (pick-up).
//             Auto-cut: if the knob is still off-centre when the deck's next
//             phrase starts, the track is cut on that beat 1 and only the echo
//             tail rings on; back to the centre then kills the tail on the beat
//             and stops the deck.
//
// Uses the Smart CFX chain's slots: Effect1 filter, Effect2 echo, Effect3
// reverb. Low EQ writes go through DJ2GO2Touch.LowEq so the echo dip and
// Smart Fade's bass swap multiply instead of overwriting each other.

DJ2GO2Touch.knobModes = ["smart", "filter", "echo"];

DJ2GO2Touch.EchoMode = {
    deadZone: 0.05,      // knob travel either side of the centre that counts as the centre
    beats: 0.75,         // echo time: 3/4 beat
    feedbackFrom: 0.4,   // feedback at the first touch...
    feedbackTo: 0.75,    // ...and at the end of travel (more repeats as it builds)
    lowDip: 0.5,         // low EQ gain at the end of travel (0.5 = -6 dB)
    killLate: 0.25,      // centre reached up to this far past a beat: kill now; later: on the next beat
    killLead: 0.03,      // fire this many beats early to cover the 20 ms poll
    autoCut: true,       // knob still off-centre when the next phrase starts: cut the track there
    cutLead: 0.03,       // fire the cut this many beats early (20 ms poll)
    restoreMs: 150,      // after a cut deck stops, wait this long before giving its gain back
    blinkMs: 250,
    resetMs: 50,         // Smart CFX re-sync: slots stay off this long while super1 is re-applied
    smartFeedback: 0.55, // Smart CFX.xml echo settings, restored when leaving the echo mode
};

// ---- Low EQ arbitration -------------------------------------------------
// Each deck's low EQ = the user's own level x Smart Fade factor x echo factor.
// A value that differs from the last one written here was set by the user
// (screen, keyboard) and becomes the new base.
DJ2GO2Touch.LowEq = {
    base: {},
    written: {},
    factors: {},
};

DJ2GO2Touch.LowEq.userLevel = function(deck) {
    var now = engine.getValue(DJ2GO2Touch.lowEq(deck), "parameter1");
    var w = this.written[deck];
    if (w === undefined || Math.abs(now - w) > 1e-6) {
        this.base[deck] = now;
    }
    return this.base[deck];
};

DJ2GO2Touch.LowEq.factor = function(deck, source) {
    var f = this.factors[deck];
    return f ? f[source] : 1;
};

// source: "fade" (Smart Fade) or "echo" (echo knob mode); factor 1 = untouched.
DJ2GO2Touch.LowEq.set = function(deck, source, factor) {
    var base = this.userLevel(deck);
    var f = this.factors[deck] || (this.factors[deck] = {fade: 1, echo: 1});
    f[source] = factor;
    var v = base * f.fade * f.echo;
    this.written[deck] = v;
    engine.setValue(DJ2GO2Touch.lowEq(deck), "parameter1", v);
};

// ---- Knob mode (one per deck) ---------------------------------------------
DJ2GO2Touch.KnobMode = function(deck) {
    this.deck = deck;
    this.group = "[QuickEffectRack1_[Channel" + deck + "]]";
    this.mode = 0;
    this.knob = 0.5;      // last knob position, 0..1
    this.echoOn = false;  // echo mode: echo engaged (knob away from the centre)
    this.armed = true;    // echo mode: knob has passed the centre since entering the mode
    this.killAt = null;
    this.killTimer = 0;
    this.cutTarget = null; // echo mode: phrase start (beats from the cue) to cut the track on
    this.cutTimer = 0;
    this.cutGain = null;   // the deck's pregain before an auto-cut; null = not cut
    this.restoreTimer = 0;
    this.blinkTimer = 0;
    this.blinkLit = false;
    this.resetTimer = 0;
    this.button = null;
};

DJ2GO2Touch.KnobMode.prototype.slot = function(n) {
    return "[QuickEffectRack1_[Channel" + this.deck + "]_Effect" + n + "]";
};

DJ2GO2Touch.KnobMode.prototype.name = function() {
    return DJ2GO2Touch.knobModes[this.mode];
};

DJ2GO2Touch.KnobMode.prototype.setSlots = function(filter, echo, reverb) {
    engine.setValue(this.slot(1), "enabled", filter);
    engine.setValue(this.slot(2), "enabled", echo);
    engine.setValue(this.slot(3), "enabled", reverb);
};

DJ2GO2Touch.KnobMode.prototype.init = function() {
    this.setSlots(1, 1, 1); // Smart CFX, also after a script reload mid-mode
    this.showLed();
};

DJ2GO2Touch.KnobMode.prototype.shutdown = function() {
    this.leaveEcho();
    this.stopWatch();
    [this.blinkTimer, this.resetTimer, this.restoreTimer].forEach(function(t) {
        if (t) {
            engine.stopTimer(t);
        }
    });
    this.blinkTimer = this.resetTimer = this.restoreTimer = 0;
    if (this.cutGain !== null) { // no timers after this: stop the cut deck, gain back now
        engine.setValue(this.deckGroup(), "play", 0);
        this.restoreGain();
    }
    this.setSlots(1, 1, 1);
};

DJ2GO2Touch.KnobMode.prototype.cycle = function() {
    this.setMode((this.mode + 1) % DJ2GO2Touch.knobModes.length);
};

DJ2GO2Touch.KnobMode.prototype.setMode = function(m) {
    var E = DJ2GO2Touch.EchoMode;
    if (this.name() === "echo") {
        this.leaveEcho();
    }
    this.mode = m;
    var to = this.name();
    if (to === "smart") {
        this.resyncSmart();
    } else if (to === "filter") {
        this.setSlots(1, 0, 0);
    } else {
        this.setSlots(0, 0, 0); // filter bypassed, reverb off, echo waits for the knob
        engine.setValue(this.slot(2), "parameter1", E.beats);
        engine.setValue(this.slot(2), "parameter4", 0);
        this.echoOn = false;
        this.armed = Math.abs(this.knob - 0.5) <= E.deadZone;
    }
    this.showLed();
};

// Back to Smart CFX: the knob may have moved while super1 was ignored, and a
// big super1 jump would be swallowed by soft takeover twice over: the
// script's own (components.Pot enables it, and it filters engine.setParameter
// too) and each effect slot's meta knob. So: script soft takeover off for
// the write; slots off (Mixxx then applies super1 to the linked parameters
// unconditionally, EffectSlot::slotEffectMetaParameter); echo settings back;
// super1 = knob; slots on again shortly after.
DJ2GO2Touch.KnobMode.prototype.resyncSmart = function() {
    var self = this, E = DJ2GO2Touch.EchoMode;
    this.setSlots(0, 0, 0);
    engine.setValue(this.slot(2), "parameter1", E.beats);
    engine.setValue(this.slot(2), "parameter2", E.smartFeedback);
    engine.softTakeover(this.group, "super1", false);
    engine.setParameter(this.group, "super1", this.knob);
    engine.softTakeover(this.group, "super1", true);
    if (this.resetTimer) {
        engine.stopTimer(this.resetTimer);
    }
    this.resetTimer = engine.beginTimer(E.resetMs, function() {
        self.resetTimer = 0;
        if (self.name() === "smart") {
            self.setSlots(1, 1, 1);
        }
    }, true);
};

// Knob moved (0..1). Returns true when the knob mode handled it; otherwise
// the caller drives super1 as usual.
DJ2GO2Touch.KnobMode.prototype.input = function(value) {
    this.knob = value;
    if (this.name() !== "echo") {
        return false;
    }
    var E = DJ2GO2Touch.EchoMode;
    var d = DJ2GO2Touch.clamp((Math.abs(value - 0.5) - E.deadZone) / (0.5 - E.deadZone), 0, 1);
    if (!this.armed) {
        this.armed = d === 0;
        return true;
    }
    if (d > 0) {
        this.cancelKill();
        if (!this.echoOn) {
            this.echoOn = true;
            engine.setValue(this.slot(2), "enabled", 1);
            this.watchPhrase();
        }
        engine.setValue(this.slot(2), "parameter4", d);
        engine.setValue(this.slot(2), "parameter2", E.feedbackFrom + (E.feedbackTo - E.feedbackFrom) * d);
        DJ2GO2Touch.LowEq.set(this.deck, "echo", 1 - (1 - E.lowDip) * d);
    } else if (this.echoOn && this.killAt === null) {
        this.scheduleKill();
    }
    return true;
};

// Knob back at the centre: stop feeding the echo now, cut the tail and bring
// the lows back on the nearest beat of this deck's grid.
DJ2GO2Touch.KnobMode.prototype.scheduleKill = function() {
    var E = DJ2GO2Touch.EchoMode, g = "[Channel" + this.deck + "]";
    engine.setValue(this.slot(2), "parameter4", 0);
    var b = DJ2GO2Touch.beatPosition(g);
    if (b === null || !engine.getValue(g, "play") || b - Math.floor(b) <= E.killLate) {
        this.kill();
        return;
    }
    this.killAt = Math.floor(b) + 1;
    this.killTimer = engine.beginTimer(DJ2GO2Touch.pollMs, this.killTick.bind(this));
};

DJ2GO2Touch.KnobMode.prototype.killTick = function() {
    var g = "[Channel" + this.deck + "]";
    var b = DJ2GO2Touch.beatPosition(g);
    if (b === null || !engine.getValue(g, "play") || b >= this.killAt - DJ2GO2Touch.EchoMode.killLead) {
        this.kill();
    }
};

DJ2GO2Touch.KnobMode.prototype.cancelKill = function() {
    if (this.killTimer) {
        engine.stopTimer(this.killTimer);
        this.killTimer = 0;
    }
    this.killAt = null;
};

// Disabling the echo slot makes Mixxx clear its delay buffer (EchoEffect,
// EffectEnableState::Disabling), so the tail stops dead.
DJ2GO2Touch.KnobMode.prototype.kill = function() {
    this.cancelKill();
    engine.setValue(this.slot(2), "enabled", 0);
    engine.setValue(this.slot(2), "parameter4", 0);
    this.echoOn = false;
    if (DJ2GO2Touch.LowEq.factor(this.deck, "echo") !== 1) {
        DJ2GO2Touch.LowEq.set(this.deck, "echo", 1);
    }
    this.stopWatch();
    if (this.cutGain !== null) { // the track was cut on the phrase: it's over, stop it
        engine.setValue(this.deckGroup(), "play", 0);
        this.restoreSoon();
    }
};

// ---- Auto-cut on the phrase (echo mode) -------------------------------------
// If the knob is still off-centre when the deck's next phrase starts, the track
// is cut on that beat 1: pregain to 0. Mixxx applies pregain before the Quick
// Effect chain (EngineDeck::process), so the dry track stops dead while the
// echo tail keeps ringing over whatever comes in. The deck keeps running
// silently on its grid; knob back to the centre kills the tail on the beat as
// usual and then stops the deck. The gain comes back once the deck has stopped.
// Needs a beat grid and a main cue (the phrase grid); without one, no cut.
// 0 = no echo, 1 = echo engaged, 2 = kill scheduled on the beat, 3 = the deck
// was auto-cut and waits for the gain to be restored.
DJ2GO2Touch.KnobMode.prototype.echoState = function() {
    if (this.cutGain !== null) {
        return 3;
    }
    if (this.killAt !== null) {
        return 2;
    }
    return this.echoOn ? 1 : 0;
};

DJ2GO2Touch.KnobMode.prototype.deckGroup = function() {
    return "[Channel" + this.deck + "]";
};

DJ2GO2Touch.KnobMode.prototype.watchPhrase = function() {
    if (!DJ2GO2Touch.EchoMode.autoCut || this.cutTimer || this.cutGain !== null) {
        return;
    }
    this.cutTarget = DJ2GO2Touch.nextPhraseBoundary(this.deckGroup());
    this.cutTimer = engine.beginTimer(DJ2GO2Touch.pollMs, this.phraseTick.bind(this));
};

DJ2GO2Touch.KnobMode.prototype.stopWatch = function() {
    if (this.cutTimer) {
        engine.stopTimer(this.cutTimer);
        this.cutTimer = 0;
    }
    this.cutTarget = null;
};

DJ2GO2Touch.KnobMode.prototype.phraseTick = function() {
    var E = DJ2GO2Touch.EchoMode, g = this.deckGroup();
    var perPhrase = DJ2GO2Touch.beatsPerBar * DJ2GO2Touch.barsPerPhrase;
    if (this.cutGain !== null) { // already cut: give the gain back once the deck stops
        if (!engine.getValue(g, "play")) {
            this.stopWatch();
            this.restoreSoon();
        }
        return;
    }
    if (!this.echoOn) {
        this.stopWatch();
        return;
    }
    var b = DJ2GO2Touch.beatPosition(g);
    if (b === null || !engine.getValue(g, "play")) {
        return;
    }
    if (this.cutTarget === null || b < this.cutTarget - perPhrase - E.cutLead || b > this.cutTarget + 1) {
        this.cutTarget = DJ2GO2Touch.nextPhraseBoundary(g); // grid appeared, or the deck jumped
        return;
    }
    if (b >= this.cutTarget - E.cutLead) {
        if (this.killAt === null) {
            this.cut();
        } else {
            this.cutTarget += perPhrase; // knob already back at the centre: no cut
        }
    }
};

DJ2GO2Touch.KnobMode.prototype.cut = function() {
    var g = this.deckGroup();
    this.cutGain = engine.getValue(g, "pregain");
    engine.setValue(g, "pregain", 0);
};

// Gain back a moment after the stop, so Mixxx's pause fade-out stays silent.
DJ2GO2Touch.KnobMode.prototype.restoreSoon = function() {
    var self = this;
    if (this.restoreTimer) {
        engine.stopTimer(this.restoreTimer);
    }
    this.restoreTimer = engine.beginTimer(DJ2GO2Touch.EchoMode.restoreMs, function() {
        self.restoreTimer = 0;
        self.restoreGain();
    }, true);
};

DJ2GO2Touch.KnobMode.prototype.restoreGain = function() {
    if (this.cutGain !== null) {
        engine.setValue(this.deckGroup(), "pregain", this.cutGain);
        this.cutGain = null;
    }
};

DJ2GO2Touch.KnobMode.prototype.leaveEcho = function() {
    if (this.echoOn || this.killAt !== null) {
        this.kill();
    }
    if (DJ2GO2Touch.LowEq.factor(this.deck, "echo") !== 1) {
        DJ2GO2Touch.LowEq.set(this.deck, "echo", 1);
    }
};

// Pad 2 LED: dark = Smart CFX, lit = Filter, blinking = 3/4 Echo.
DJ2GO2Touch.KnobMode.prototype.showLed = function() {
    var self = this, b = this.button;
    if (this.name() === "echo") {
        if (!this.blinkTimer) {
            this.blinkLit = true;
            this.blinkTimer = engine.beginTimer(DJ2GO2Touch.EchoMode.blinkMs, function() {
                self.blinkLit = !self.blinkLit;
                if (self.button) {
                    self.button.send(self.blinkLit ? self.button.on : self.button.off);
                }
            });
        }
        if (b) {
            b.send(this.blinkLit ? b.on : b.off);
        }
        return;
    }
    if (this.blinkTimer) {
        engine.stopTimer(this.blinkTimer);
        this.blinkTimer = 0;
    }
    if (b) {
        b.send(this.name() === "filter" ? b.on : b.off);
    }
};

DJ2GO2Touch.KnobModeButton = function(options) {
    components.Button.call(this, options);
};
DJ2GO2Touch.KnobModeButton.prototype = new components.Button({
    // Needs options: midi, knobMode.
    input: function(_channel, _control, value, status, _group) {
        if (DJ2GO2Touch.Owner.active && DJ2GO2Touch.isPadPress(value, status)) {
            this.knobMode.cycle();
        }
    },
    connect: function() {
        this.knobMode.button = this;
    },
    disconnect: function() {},
    trigger: function() {
        this.knobMode.showLed();
    },
    output: function() {
        this.knobMode.showLed();
    },
});
