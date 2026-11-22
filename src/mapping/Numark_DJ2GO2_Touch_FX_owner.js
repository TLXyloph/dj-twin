// Brain owner for the Numark DJ2GO2 Touch FX mapping. Loaded after
// Numark_DJ2GO2_Touch_FX_knobmode.js.
//
// The same scripts can run in two Mixxx controller engines at once: the real
// board (Owner.id 1) and a virtual DJ2GO2 on the macOS IAC bus (Owner.id 2,
// set by its adapter at load time, before init()). Each engine has its own JS
// globals, but the Mixxx controls are shared, so only one engine may run the
// "brain": the phrase counter, Smart Fade, the knob modes, Phrase Start and the
// Brake Out keys. Two Smart Fades would fight over the low EQs, and two
// counters would write every value twice.
//
// The engines agree through [PhraseCounter],brain_owner, which the
// LateNightPhrase skin declares: 0 = none, 1 = board, 2 = virtual.
//   - The board wins at startup: once the skin is up, it always writes 1.
//   - The virtual takes the brain at skin-up only if nobody has it; later only
//     through claim() (the twin's take-over command).
//   - Each engine watches brain_owner: changed to its own id -> brain up;
//     changed to the other engine's id -> brain down.
//   - Changed to 0 while this engine owns the brain: a skin re-load. Mixxx
//     re-applies the skin's attributes on every skin load (skin or colour
//     scheme change, Developer > Reload Skin), which writes the declared 0
//     through every engine's connection. The owner writes its id straight back
//     and keeps its brain running: no down/up, so the echo, Phrase Start and
//     the knob modes survive. Nothing else sends 0 to the owner, because each
//     engine's own release() disconnects before it writes 0.
//   - Changed to 0 while this engine is passive (the board's engine disabled,
//     or its script reloading): the virtual takes the brain if it is still
//     unowned reclaimMs later. The wait lets a reloading board claim 1 again
//     first. The board never takes an unowned brain, only at skin-up.
// Without the skin there is no brain_owner to agree on: the board runs Smart
// Fade and the knob modes from init() as before, and the virtual stays down.
// The same goes for an older LateNightPhrase that doesn't declare brain_owner:
// the board runs its brain (counter and brake keys included), the virtual
// stays down and says why once in the log.
//
// Mixxx 2.6 calls an engine's connections for that engine's own writes too
// (ControlObjectScript::slotValueChanged ignores the setter), but queued: the
// callback runs after the current script call returns (the test stubs call it
// at once). So every write here is followed by a direct brainUp(), which puts
// the brain up now; brainUp() and brainDown() are idempotent, so the echoed
// callback is harmless.

DJ2GO2Touch.Owner = {
    id: 1,          // 1 = board, 2 = virtual device (its adapter sets 2)
    active: false,  // this engine runs the brain
    skin: false,    // the skin is up: brain_owner and the brake key controls exist
    conn: null,     // connection to brain_owner, made once the skin is up (null: no brain_owner)
    reclaimMs: 1000,  // virtual: wait this long before taking an unowned brain
    reclaimTimer: 0,
    group: "[PhraseCounter]",
    key: "brain_owner",
};

// brain_owner, or 0 if it doesn't exist (no skin, or a skin without it): Mixxx
// logs "Unknown control" on every read of a missing control.
DJ2GO2Touch.Owner.owner = function() {
    return this.conn ? engine.getValue(this.group, this.key) : 0;
};

// Called by startCounters once it finds the skin. Connect first: the
// connection is also how this engine learns whether brain_owner exists. The
// brain commands probe their controls first, in every engine, so brainUp()
// below knows whether to adopt and connect them.
DJ2GO2Touch.Owner.onSkin = function() {
    DJ2GO2Touch.Commands.onSkin();
    this.skin = true;
    if (!this.conn) {
        // Mixxx returns undefined for a control that doesn't exist.
        this.conn = engine.makeConnection(this.group, this.key, this.onChange.bind(this)) || null;
    }
    if (!this.conn) {
        // Nothing to agree on. A write to the missing control would do nothing,
        // so a claim would start a second brain next to the board's.
        if (this.id === 1) {
            this.brainUp();
        } else {
            console.warn("DJ2GO2 Touch (Virtual): skin lacks [PhraseCounter],brain_owner" +
                " \u2014 virtual brain stays off");
        }
        return;
    }
    var now = this.owner();
    // The board always takes it. The virtual takes it if nobody has it, or if
    // it is already its own (left over from an engine that never released it).
    if (this.id === 1 || now === 0 || now === this.id) {
        this.claim();
    }
};

// brain_owner changed, written by the other engine (or anything else in Mixxx).
DJ2GO2Touch.Owner.onChange = function(_delivered) {
    // Callbacks are queued, so the delivered value may be stale (an engine's own
    // writes come back too): decide on the current owner.
    var value = this.owner();
    this.cancelReclaim(); // ownership changed: a pending re-claim is stale
    if (value === 0 && this.active) {
        this.claim(); // a skin re-load (see the top of this file): re-assert, stay up
        return;
    }
    if (value === this.id) {
        this.brainUp();
    } else {
        this.brainDown();
    }
    if (this.id === 2 && value === 0) { // unowned, and this virtual is passive now
        this.reclaimTimer = engine.beginTimer(this.reclaimMs, function() {
            this.reclaimTimer = 0;
            if (this.skin && this.owner() === 0) {
                this.claim();
            }
        }.bind(this), true);
    }
};

DJ2GO2Touch.Owner.cancelReclaim = function() {
    if (this.reclaimTimer) {
        engine.stopTimer(this.reclaimTimer);
        this.reclaimTimer = 0;
    }
};

// Take the brain: the board at skin-up, the virtual on the twin's take-over
// command (or after the brain was left unowned). Without the skin, or with a
// skin that lacks brain_owner, there is no brain_owner to tell the board, so
// the board keeps running its brain and a second one must not start. Returns
// true if this engine now owns the brain, false if the claim was ignored, so
// the virtual's take-over command knows whether to refresh the twin.
DJ2GO2Touch.Owner.claim = function() {
    if (!this.skin || !this.conn) {
        return false;
    }
    this.cancelReclaim(); // now: our own write's onChange (which cancels it too) is queued
    engine.setValue(this.group, this.key, this.id);
    this.brainUp();
    return true;
};

// Smart Fade and the knob modes start only on the way from down to up: the
// board is already up from init(), and re-initialising would reset its knob
// slots and LEDs when the skin comes up. On that edge the new owner also takes
// over the last owner's published Smart Fade on/off, knob modes and knob
// positions (Commands.adopt). The counter, the brake keys and the brain
// commands need the skin's controls, so they wait for it.
DJ2GO2Touch.Owner.brainUp = function() {
    if (!this.active) {
        DJ2GO2Touch.SmartFade.init();
        DJ2GO2Touch.leftDeck.knobMode.init();
        DJ2GO2Touch.rightDeck.knobMode.init();
        DJ2GO2Touch.Commands.adopt();
    }
    if (this.skin) {
        if (!DJ2GO2Touch.counterTimer) {
            // The other engine may have written the counters since our last
            // tick, so the first tick writes every value.
            DJ2GO2Touch.counterLast = {};
            DJ2GO2Touch.counterTimer = engine.beginTimer(
                DJ2GO2Touch.counterIntervalMs, DJ2GO2Touch.updateCounters);
        }
        if (DJ2GO2Touch.BrakeKeys.connections.length === 0) {
            DJ2GO2Touch.BrakeKeys.connect();
        }
        DJ2GO2Touch.Commands.connect(); // idempotent; nothing without the skin's command controls
    }
    this.active = true;
};

// Stand down cleanly for the other engine: nothing keeps running or holds a
// control (echo killed, Smart CFX slots on, low EQs back, brakes cancelled,
// Phrase Start disarmed). A passive engine started none of this, and must not
// reset the owner's knob slots or EQs, so it does nothing.
DJ2GO2Touch.Owner.brainDown = function() {
    if (!this.active) {
        return;
    }
    if (DJ2GO2Touch.counterTimer) {
        engine.stopTimer(DJ2GO2Touch.counterTimer);
        DJ2GO2Touch.counterTimer = 0;
    }
    DJ2GO2Touch.SmartFade.shutdown();
    DJ2GO2Touch.BrakeKeys.shutdown();
    DJ2GO2Touch.Commands.disconnect();
    DJ2GO2Touch.Commands.cancelAdopt();
    [DJ2GO2Touch.leftDeck.knobMode, DJ2GO2Touch.rightDeck.knobMode].forEach(function(km) {
        km.shutdown();
        // shutdown() left the slots on Smart CFX; record that, so a later
        // brainUp() (init(): Smart CFX slots and LED) matches the mode, and
        // show it now, so a lit (Filter) or blinking (Echo) pad 2 goes dark.
        km.mode = 0;
        km.showLed();
    });
    if (DJ2GO2Touch.PhraseStart.armed) {
        DJ2GO2Touch.PhraseStart.disarm();
    }
    // A jog touch held across the hand-over would keep the deck held until its
    // release arrives; end it now. Only the scratches this engine started:
    // engine.isScratching() reads the shared scratch2_enable, so it would end
    // the other engine's scratch too.
    [1, 2].forEach(function(d) {
        if (DJ2GO2Touch.scratchedHere[d]) {
            engine.scratchDisable(d);
            DJ2GO2Touch.scratchedHere[d] = false;
        }
    });
    this.active = false;
};

// For DJ2GO2Touch.shutdown(): stop listening first, so this engine's own write
// below can't take the brain down halfway through shutdown(), then give
// brain_owner back if this engine holds it.
DJ2GO2Touch.Owner.release = function() {
    this.cancelReclaim();
    var mine = this.owner() === this.id; // read while connected: 0 without brain_owner
    if (this.conn) {
        this.conn.disconnect();
        this.conn = null;
    }
    if (mine) {
        engine.setValue(this.group, this.key, 0);
    }
};
