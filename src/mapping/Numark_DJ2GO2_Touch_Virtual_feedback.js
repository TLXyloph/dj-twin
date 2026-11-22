// State feedback for the Numark DJ2GO2 Touch virtual (IAC) mapping: protocol v1.
// Loaded right after Numark_DJ2GO2_Touch_Virtual.js, which starts and stops it.
// The LEDs already mirror through the remapped components; this publishes the
// state the lights cannot carry to the Swift twin, as MIDI CC.
//
// Protocol v1 (the contract the twin implements). A 14-bit value goes out as
// the MSB at cc N, then the LSB at cc N+32. Everything is clamped (14-bit to
// 0..16383, 7-bit to 0..127), sent on change only, polled every 50 ms.
// LED off may arrive as Note Off (0x8n, any velocity) — receivers must treat 0x8n nn xx and 0x9n nn 00 as off.
//
// Per deck: deck 1 on 0xBA, deck 2 on 0xBB.
//   cc 1/33   tempo fader position, 0..16383 (input scale: 1 - rate parameter)
//   cc 2/34   bpm x 50
//   cc 3/35   time left, in 0.1 s (0 with no track)
//   cc 4/36   deck knob, 0..16383 *
//   cc 5      key (0..24)
//   cc 6      phrase + 64
//   cc 7      bar
//   cc 8      beat
//   cc 9      knob mode (0 smart, 1 filter, 2 echo) *
//   cc 10     echo state (0 idle, 1 engaged, 2 kill pending, 3 cut) *
//   cc 11     stem count
//   cc 12     track loaded
//   cc 14     Phrase Start (0 none, 1 this deck is the source, 2 this deck starts) *
// Global on 0xBE:
//   cc 1/33   crossfader, 0..16383
//   cc 2      Smart Fade (0 off, 1 idle, 2 blending, 3 gliding, 4 yielded) *
//   cc 3      brain owner (0 none or no skin, 1 hardware, 2 virtual)
//   cc 4      protocol version = 1
//   cc 5/37  [Master] gain, 0..16383 (parameter)
//   cc 6/38  [Master] headGain, 0..16383 (parameter)
//   cc 7      brain state valid: 1 while the * values reflect the brain, else 0
// * Valid while global cc 7 = 1. That is while this engine owns the brain
//   (they come from its own JS state), or while it is passive and the owner
//   has published its state ([PhraseCounter],brain_state = 1; they come from
//   the owner's published [PhraseCounter] controls). cc 7 = 0: before the
//   owner's first publish and for up to 40 ms after a skin re-load, when they
//   are not sent at all (the twin keeps the last values); or with an older
//   skin that lacks the state controls, when they are this engine's own state,
//   idle while the board owns the brain. Twins draw SAMPLER pads 2-4 from cc 9
//   (0 dark, 1 lit, 2 blink 250 ms), cc 14 (!= 0 lit) and global cc 2 (!= 0
//   lit), not from their LED messages. Everything else reads Mixxx controls
//   and is valid whoever owns the brain.
//
// 0xBA/0xBB/0xBE are output-only channels, so these go straight to
// midi.sendShortMsg: only the components' LED sends are remapped.

DJ2GO2Touch.Feedback = {
    tickMs: 50,
    cache: {},  // "status:cc" of the MSB (or the only byte) -> last value sent
    timer: 0,
};

DJ2GO2Touch.Feedback.clamp = function(value, max) {
    return Math.max(0, Math.min(max, Math.round(value) || 0));
};

DJ2GO2Touch.Feedback.send7 = function(status, cc, value) {
    var v = this.clamp(value, 127);
    var key = status + ":" + cc;
    if (this.cache[key] === v) {
        return;
    }
    this.cache[key] = v;
    midi.sendShortMsg(status, cc, v);
};

// Both bytes go out whenever the 14-bit value changes, MSB first, so the twin
// never sees a torn pair.
DJ2GO2Touch.Feedback.send14 = function(status, cc, value) {
    var v = this.clamp(value, 16383);
    var key = status + ":" + cc;
    if (this.cache[key] === v) {
        return;
    }
    this.cache[key] = v;
    midi.sendShortMsg(status, cc, v >> 7);
    midi.sendShortMsg(status, cc + 32, v & 0x7F);
};

// The phrase counter's controls are written by whichever engine owns the
// brain, so read them rather than this engine's private cache. Without the
// skin they don't exist, and Mixxx logs "Unknown control" on every read (7
// per tick, 140 a second), so send what the counter shows with no track.
DJ2GO2Touch.Feedback.phraseControl = function(deck, name) {
    if (!DJ2GO2Touch.Owner.skin) {
        return 0;
    }
    return engine.getValue("[PhraseCounter]", "deck" + deck + "_" + name);
};

// The brain state the twin shows (the * values), as name -> value with the
// names of Commands.state(), or null: skip those sends this tick, so the
// cache and the twin keep the last good values. While this engine owns the
// brain, or with an older skin, it is this engine's own JS state. While
// passive, it is the owner's published controls, read only while
// brain_state = 1: it is 0 before the owner's first publish and from the
// start of a skin re-load (which zeroes it before the state controls, in
// the skin's file order) until the owner's next tick writes them all back,
// brain_state last. So brain_state is read before the values and again
// after them (it is last in Commands.state()).
DJ2GO2Touch.Feedback.brain = function() {
    var C = DJ2GO2Touch.Commands, own = DJ2GO2Touch.Owner.active || !C.present, out = {};
    if (!own && C.read("brain_state") !== 1) {
        return null;
    }
    C.state().forEach(function(kv) {
        out[kv[0]] = own ? kv[1] : C.read(kv[0]);
    });
    return out.brain_state === 1 ? out : null;
};

DJ2GO2Touch.Feedback.tickDeck = function(deck, status, brain) {
    var g = "[Channel" + deck + "]";
    var duration = engine.getValue(g, "duration");
    this.send14(status, 1, (1 - engine.getParameter(g, "rate")) * 16383);
    this.send14(status, 2, engine.getValue(g, "bpm") * 50);
    this.send14(status, 3, duration > 0 ? duration * (1 - engine.getValue(g, "playposition")) * 10 : 0);
    this.send7(status, 5, engine.getValue(g, "key"));
    this.send7(status, 6, this.phraseControl(deck, "phrase") + 64);
    this.send7(status, 7, this.phraseControl(deck, "bar"));
    this.send7(status, 8, this.phraseControl(deck, "beat"));
    this.send7(status, 11, engine.getValue(g, "stem_count"));
    this.send7(status, 12, engine.getValue(g, "track_loaded"));
    if (brain) {
        this.send14(status, 4, brain["knob_deck" + deck] * 16383);
        this.send7(status, 9, brain["knob_mode_deck" + deck]);
        this.send7(status, 10, brain["echo_deck" + deck]);
        this.send7(status, 14, brain["phrase_start_deck" + deck]);
    }
};

// cc 7 goes last, so a twin sees the values of a valid tick before cc 7 = 1.
DJ2GO2Touch.Feedback.tick = function() {
    var brain = this.brain();
    var valid = DJ2GO2Touch.Owner.active || (brain !== null && DJ2GO2Touch.Commands.present);
    this.tickDeck(1, 0xBA, brain);
    this.tickDeck(2, 0xBB, brain);
    this.send14(0xBE, 1, engine.getParameter("[Master]", "crossfader") * 16383);
    if (brain) {
        this.send7(0xBE, 2, brain.smart_fade);
    }
    this.send14(0xBE, 5, engine.getParameter("[Master]", "gain") * 16383);
    this.send14(0xBE, 6, engine.getParameter("[Master]", "headGain") * 16383);
    this.send7(0xBE, 3, DJ2GO2Touch.Owner.skin ? DJ2GO2Touch.Owner.owner() : 0); // no skin: no brain_owner
    this.send7(0xBE, 4, 1);
    this.send7(0xBE, 7, valid ? 1 : 0);
};

// The twin started (or restarted) after Mixxx: forget what it has seen and
// resend every light and every value.
DJ2GO2Touch.Feedback.refresh = function() {
    this.cache = {};
    [DJ2GO2Touch.leftDeck, DJ2GO2Touch.rightDeck].forEach(function(deck) {
        deck.forEachComponent(function(c) {
            c.trigger();
        });
    });
    this.tick();
};

DJ2GO2Touch.Feedback.start = function() {
    this.stop();
    this.timer = engine.beginTimer(this.tickMs, this.tick.bind(this));
    this.tick();
};

DJ2GO2Touch.Feedback.stop = function() {
    if (this.timer) {
        engine.stopTimer(this.timer);
        this.timer = 0;
    }
};
