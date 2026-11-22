// Brain owner arbitration between the board (Owner.id 1) and the virtual
// device (Owner.id 2) through [PhraseCounter],brain_owner. One jsc context is
// one controller engine, so the other engine's writes to brain_owner are
// simulated with engine.setValue: the stub fires this engine's connection, as
// the other engine's write does in Mixxx.
var SYS = arguments[0], SRC = arguments[1]; load(arguments[2] + "/stubs.js");
loadBrain(SYS, SRC);

var PC = "[PhraseCounter]";
var O = function() { return DJ2GO2Touch.Owner; };
var owner = function() { return engine.getValue(PC, "brain_owner"); };
var count = function(g, c) { return (conns[k(g, c)] || []).length; };
var fadeConns = function() { return count("[Master]", "crossfader"); };
var keyConns = function() { return count(PC, "brake_out_deck1") + count(PC, "brake_out_deck2"); };
var slots = function(d) {
    return [1, 2, 3].map(function(n) {
        return engine.getValue("[QuickEffectRack1_[Channel" + d + "]_Effect" + n + "]", "enabled");
    }).join("");
};
var counterTimers = function() {
    return timers.filter(function(t) { return t.ms === 40 && !t.oneShot; }).length;
};
// The 40 ms repeating counter timer is running: its id is set and not stopped.
var counting = function() {
    var id = DJ2GO2Touch.counterTimer, t = timers[id - 1];
    return !!id && t.ms === 40 && !t.oneShot && stopped.indexOf(id) === -1;
};

// A fresh engine: the mapping loaded as `id` (the virtual adapter sets 2 at
// load time, before init), then init() while the skin is not up yet.
function start(id) {
    reloadMapping(SRC);
    DJ2GO2Touch.Owner.id = id;
    DJ2GO2Touch.init();
}
// The LateNightPhrase skin comes up; the pending retry finds it.
function skinUp() {
    values[k(PC, "enabled")] = 1;
    timers[DJ2GO2Touch.retryTimer - 1].fn();
}

// ---- Board (Owner.id 1) ----------------------------------------------------
start(1);
skinUp();
var hwTimer = DJ2GO2Touch.counterTimer;
check("hw: skin up -> owner 1, brain up, counter 40 ms timer, brake keys connected",
    owner() === 1 && O().active && fadeConns() === 1 && counting() && counterTimers() === 1 && keyConns() === 2);

// Deck 1 knob in Filter (slots 1/0/0). Deck 1 playing on a beat grid, deck 2
// loaded and stopped: Phrase Start arms for deck 1's next phrase (beat 32).
DJ2GO2Touch.leftDeck.knobMode.cycle();
[["track_loaded", 1], ["track_samples", 44100 * 2 * 240], ["track_samplerate", 44100],
    ["local_bpm", 120], ["play", 1]].forEach(function(kv) { values[k("[Channel1]", kv[0])] = kv[1]; });
values[k("[Channel2]", "track_loaded")] = 1;
DJ2GO2Touch.PhraseStart.press();
var before = slots(1) === "100" && DJ2GO2Touch.PhraseStart.armed !== null && DJ2GO2Touch.PhraseStart.armed.target === 32;
engine.setValue(PC, "brain_owner", 2);   // the virtual device's claim()
check("hw: owner set to 2 externally -> brain down: smart fade conns removed, slots 111, phrase start disarmed, brake keys 0, counter timer stopped, pad 2 LED dark (T3 #1)",
    before && owner() === 2 && !O().active && fadeConns() === 0 && slots(1) === "111" && slots(2) === "111" &&
    DJ2GO2Touch.PhraseStart.armed === null && keyConns() === 0 && stopped.indexOf(hwTimer) !== -1 && !counting() &&
    leds["94:32"] === 0);

engine.setValue(PC, "brain_owner", 1);   // handed back to the board
check("hw: owner back to 1 -> brain up again once: knob modes back in Smart CFX, a new counter timer, brake keys connected",
    O().active && fadeConns() === 1 && DJ2GO2Touch.leftDeck.knobMode.name() === "smart" && slots(1) === "111" &&
    leds["94:32"] === 0 && counting() && DJ2GO2Touch.counterTimer !== hwTimer && counterTimers() === 2 && keyConns() === 2);

start(1);   // no skin: no brain_owner, no counter, no brake keys
var noSkin = O().active && fadeConns() === 1 && slots(1) === "111" && slots(2) === "111" && timers.length === 1 &&
    timers[0].oneShot && keyConns() === 0 && !O().conn && values[k(PC, "brain_owner")] === undefined;
values[k("[Channel1]", "play")] = 1; values[k("[Channel2]", "play")] = 1;
engine.setValue("[Master]", "crossfader", 0.5);
check("hw without skin: smart fade still runs from init", noSkin && DJ2GO2Touch.SmartFade.active === true);

// ---- Virtual device (Owner.id 2) -------------------------------------------
start(2);
var quietInit = !O().active && fadeConns() === 0 && slots(1) === "000" && slots(2) === "000";
engine.setValue(PC, "brain_owner", 1);   // the board's engine is already up
skinUp();
check("virtual (Owner.id=2): skin up with owner 1 -> passive, no smart fade conns, no counter timer",
    quietInit && owner() === 1 && !O().active && fadeConns() === 0 && counterTimers() === 0 && keyConns() === 0 &&
    slots(1) === "000" && !!O().conn);

O().claim();   // the twin's take-over command (board cable knocked out)
check("virtual claim() after board owner -> owner 2, virtual up",
    owner() === 2 && O().active && fadeConns() === 1 && counting() && counterTimers() === 1 && keyConns() === 2 &&
    slots(1) === "111");

start(2);
skinUp();
var vTimer = DJ2GO2Touch.counterTimer;
check("virtual: skin up with owner 0 -> claims 2, brain up",
    owner() === 2 && O().active && fadeConns() === 1 && counting() && counterTimers() === 1 && keyConns() === 2);

// Review Focus 1. Virtual first: the board's onSkin then writes 1, the
// virtual's connection fires and its brain goes down...
engine.setValue(PC, "brain_owner", 1);
var virtualFirst = owner() === 1 && !O().active && fadeConns() === 0 && stopped.indexOf(vTimer) !== -1 &&
    !counting() && keyConns() === 0;
// ...and the board's own engine, finding 2 at skin-up, takes the brain anyway.
start(1);
engine.setValue(PC, "brain_owner", 2);
skinUp();
var boardAfter = owner() === 1 && O().active && counting() && keyConns() === 2;
// Board first: the virtual finds 1 at skin-up and stays passive.
start(2);
engine.setValue(PC, "brain_owner", 1);
skinUp();
var boardFirst = owner() === 1 && !O().active && fadeConns() === 0 && counterTimers() === 0 && keyConns() === 0;
check("both orders end with the board owning", virtualFirst && boardAfter && boardFirst);

start(2);   // no skin: brain_owner doesn't exist, the board runs the brain from init
O().claim();
check("virtual without the skin: claim() leaves the brain down",
    !O().active && fadeConns() === 0 && slots(1) === "000" && values[k(PC, "brain_owner")] === undefined);

// ---- Unowned brain (R6): only the virtual takes it, after a 1 s wait ---------
var reclaimTimers = function() {
    return timers.filter(function(t) { return t.ms === 1000 && t.oneShot; });
};
start(2); engine.setValue(PC, "brain_owner", 1); skinUp();
engine.setValue(PC, "brain_owner", 0);   // the board's engine was disabled (its shutdown wrote 0)
var rt = reclaimTimers();
var waited = rt.length === 1 && owner() === 0 && !O().active;
if (rt.length) { rt[0].fn(); }
check("virtual: owner drops to 0 -> claims after 1 s one-shot",
    waited && owner() === 2 && O().active && fadeConns() === 1 && counting() && keyConns() === 2);

start(2); engine.setValue(PC, "brain_owner", 1); skinUp();
engine.setValue(PC, "brain_owner", 0);   // the board's script reloads: its shutdown writes 0...
engine.setValue(PC, "brain_owner", 1);   // ...and its init claims 1 again within the second
rt = reclaimTimers();
var cancelled = rt.length === 1 && stopped.indexOf(timers.indexOf(rt[0]) + 1) !== -1;
if (rt.length) { rt[0].fn(); }           // fired anyway (a race): it re-checks the owner
check("virtual: owner 0 then back to 1 within 1 s -> no claim",
    cancelled && owner() === 1 && !O().active && fadeConns() === 0 && counterTimers() === 0);

// ---- Skin re-load (C1) --------------------------------------------------------
// Mixxx re-applies the skin's attributes on every skin load (skin or colour
// scheme change, Developer > Reload Skin), so brain_owner = 0 reaches every
// engine's connection. The engine that owns the brain puts its id straight back.
var playDeck1 = function() {
    [["track_loaded", 1], ["track_samples", 44100 * 2 * 240], ["track_samplerate", 44100],
        ["local_bpm", 120], ["play", 1]].forEach(function(kv) { values[k("[Channel1]", kv[0])] = kv[1]; });
    values[k("[Channel2]", "track_loaded")] = 1;
};
start(2); skinUp();                       // unowned at skin-up: the virtual owns it
DJ2GO2Touch.leftDeck.knobMode.cycle();    // deck 1 knob in Filter
playDeck1();
DJ2GO2Touch.PhraseStart.press();
var armed = DJ2GO2Touch.PhraseStart.armed, sfConns = DJ2GO2Touch.SmartFade.connections;
var vTimer2 = DJ2GO2Touch.counterTimer, nStop = stopped.length;
engine.setValue(PC, "brain_owner", 0);    // skin re-load
check("virtual (active): skin re-load writes 0 -> re-asserts 2 at once, no down/up (knob mode, Smart Fade connections, Phrase Start, counter untouched; no re-claim timer)",
    owner() === 2 && O().active && DJ2GO2Touch.leftDeck.knobMode.name() === "filter" && slots(1) === "100" &&
    DJ2GO2Touch.SmartFade.connections === sfConns && fadeConns() === 1 &&
    armed !== null && DJ2GO2Touch.PhraseStart.armed === armed && DJ2GO2Touch.counterTimer === vTimer2 &&
    counting() && keyConns() === 2 && stopped.length === nStop && reclaimTimers().length === 0);

start(1); skinUp();
var bTimer = DJ2GO2Touch.counterTimer;
DJ2GO2Touch.leftDeck.knobMode.cycle();
nStop = stopped.length;
engine.setValue(PC, "brain_owner", 0);    // skin re-load
check("board (active): skin re-load writes 0 -> re-asserts 1 at once, brain stays up (counter, brake keys, Smart Fade, knob mode)",
    owner() === 1 && O().active && DJ2GO2Touch.counterTimer === bTimer && counting() && keyConns() === 2 &&
    fadeConns() === 1 && DJ2GO2Touch.leftDeck.knobMode.name() === "filter" && stopped.length === nStop &&
    reclaimTimers().length === 0);

start(1); skinUp();
engine.setValue(PC, "brain_owner", 2);    // the twin took the brain over
engine.setValue(PC, "brain_owner", 0);    // skin re-load: the passive board sees 0 too...
var passiveWait = !O().active && owner() === 0 && reclaimTimers().length === 0;
engine.setValue(PC, "brain_owner", 2);    // ...then the active virtual's re-assert
check("board (passive): skin re-load 0, then the virtual's re-assert 2 -> stays passive, never takes an unowned brain",
    passiveWait && !O().active && owner() === 2 && fadeConns() === 0 && !counting() && keyConns() === 0);

// ---- A skin without brain_owner (I3) ------------------------------------------
// An older LateNightPhrase declares [PhraseCounter],enabled but not
// brain_owner: there is nothing to agree on, so only the board runs a brain.
var warned = [], warn = console.warn;
console.warn = function(msg) { warned.push(msg); };
start(2);
missing[k(PC, "brain_owner")] = true;
warned = [];                              // reloading the components library warns once (new Deck())
skinUp();
var vPassive = !O().active && fadeConns() === 0 && !counting() && counterTimers() === 0 && keyConns() === 0;
var tookOver = O().claim();               // the twin's take-over command
var reads = O().owner();                  // the feedback tick's owner read
check("virtual, skin without brain_owner: stays passive (also on take-over), one warning, brain_owner only probed once",
    vPassive && tookOver === false && !O().active && fadeConns() === 0 && keyConns() === 0 &&
    warned.length === 1 && warned[0].indexOf("brain_owner") !== -1 &&
    reads === 0 && unknown.join() === "connect [PhraseCounter],brain_owner");
start(1);
missing[k(PC, "brain_owner")] = true;
warned = [];
skinUp();
var boardUp = O().active && counting() && keyConns() === 2 && fadeConns() === 1;
DJ2GO2Touch.shutdown();                   // release() must not read or write it either
check("board, skin without brain_owner: keeps its brain up (counter, brake keys, Smart Fade), no warning, brain_owner only probed once",
    boardUp && warned.length === 0 && unknown.join() === "connect [PhraseCounter],brain_owner");
console.warn = warn;

// ---- A passive engine leaves the board alone; shutdown -----------------------
start(1); skinUp(); DJ2GO2Touch.shutdown();
var released = owner() === 0 && !O().active;
start(1); DJ2GO2Touch.shutdown();
var noSkinUntouched = values[k(PC, "brain_owner")] === undefined;
start(2); engine.setValue(PC, "brain_owner", 1); skinUp();
values[k("[QuickEffectRack1_[Channel1]_Effect1]", "enabled")] = 1;   // the board's deck 1 knob is in Filter
engine.setValue(PC, "brain_owner", 1);   // the board writes 1 again (e.g. its mapping reloaded)
var stillPassive = !O().active && slots(1) === "100";
DJ2GO2Touch.shutdown();
check("passive engine: brain_owner rewrites and its shutdown leave brain_owner and the board's knob slots alone; the owner's shutdown hands brain_owner back (0)",
    stillPassive && released && noSkinUntouched && owner() === 1 && slots(1) === "100");

// ---- Deferred Phase 0 fixes ---------------------------------------------------
// onChange decides on the current owner: a queued callback may deliver a stale value.
start(2); skinUp();
var wrote = false;
conns[k(PC, "brain_owner")].push(function() { wrote = true; });
values[k(PC, "brain_owner")] = 2;        // no callback
O().onChange(0);                         // stale: the owner is 2 again
check("onChange uses the current owner: stale 0 delivered while owner is 2 -> brain stays up, no claim write",
    O().active === true && owner() === 2 && !wrote);

// Stand-down ends this engine's scratch, and only that: engine.isScratching
// reads the shared scratch2_enable, which the other engine's scratch sets too.
start(2); skinUp();
DJ2GO2Touch.leftDeck.wheelTouch(0, 0x06, 0x7F, 0x90, "[Channel1]");   // this engine's jog touch
engine.setValue(PC, "brain_owner", 1);   // the board claims
check("stand-down ends this engine's scratch (scratchDisable(1), no longer scratching)",
    !O().active && scratchOff.indexOf(1) !== -1 && scratching[1] === false);
start(2); skinUp();
engine.scratchEnable(1, 236, 33 + 1 / 3, 1 / 8, 1 / 256);   // the board's engine scratches deck 1
engine.setValue(PC, "brain_owner", 1);   // the board claims
check("stand-down leaves a scratch this engine did not start (no scratchDisable(1), deck 1 still scratching)",
    !O().active && scratchOff.indexOf(1) === -1 && scratching[1] === true);

// Passive pads 2-4 are inert.
start(1); skinUp();
engine.setValue(PC, "brain_owner", 2);   // board passive
var kmL = DJ2GO2Touch.leftDeck.knobMode, modeBefore = kmL.mode, sfBefore = DJ2GO2Touch.SmartFade.enabled;
var snap = JSON.stringify(values);
[0x32, 0x33, 0x34].forEach(function(n) { DJ2GO2Touch.leftDeck.fxButtons[n - 0x30].input(0, n, 0x7F, 0x94, "[Channel1]"); });
check("passive pads 2-4 are inert: knob mode, Phrase Start and Smart Fade unchanged, no control written",
    !O().active && kmL.mode === modeBefore && DJ2GO2Touch.PhraseStart.armed === null &&
    DJ2GO2Touch.SmartFade.enabled === sfBefore && JSON.stringify(values) === snap);

// Jog Note On with value 0 is a release, on an active engine too.
start(1); skinUp();
var nScr = scratch.length;
DJ2GO2Touch.leftDeck.wheelTouch(0, 0x06, 0x00, 0x90, "[Channel1]");
check("active: jog Note On value 0 -> scratchDisable(1), no scratchEnable",
    scratch.length === nScr && scratchOff.indexOf(1) !== -1);

finish();
