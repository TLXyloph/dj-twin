// Brain commands ([PhraseCounter],cmd_*) and the published brain state
// (Numark_DJ2GO2_Touch_FX_commands.js). One jsc context is one controller
// engine, so another engine's writes (a twin, a camera mapping, a skin
// re-load) are simulated with engine.setValue: the stub fires this engine's
// connections, as the other engine's write does in Mixxx.
var SYS = arguments[0], SRC = arguments[1]; load(arguments[2] + "/stubs.js");
loadBrain(SYS, SRC);

var PC = "[PhraseCounter]", QE1 = "[QuickEffectRack1_[Channel1]]";
var C = function() { return DJ2GO2Touch.Commands; };
var O = function() { return DJ2GO2Touch.Owner; };
var SF = function() { return DJ2GO2Touch.SmartFade; };
var PS = function() { return DJ2GO2Touch.PhraseStart; };
var L = function() { return DJ2GO2Touch.leftDeck.knobMode; };
var R = function() { return DJ2GO2Touch.rightDeck.knobMode; };
var pc = function(c) { return engine.getValue(PC, c); };
var cmd = function(c, v) { engine.setValue(PC, c, v); };   // another engine writes a command
var count = function(c) { return (conns[k(PC, c)] || []).length; };
var STATE = ["knob_deck1", "knob_deck2", "knob_mode_deck1", "knob_mode_deck2", "echo_deck1", "echo_deck2",
    "phrase_start_deck1", "phrase_start_deck2", "smart_fade", "brain_state"];
var CMDS = ["cmd_knob_deck1", "cmd_knob_deck2", "cmd_knob_mode_deck1", "cmd_knob_mode_deck2",
    "cmd_phrase_start", "cmd_smart_fade"];
var slots = function(d) {
    return [1, 2, 3].map(function(n) {
        return engine.getValue("[QuickEffectRack1_[Channel" + d + "]_Effect" + n + "]", "enabled");
    }).join("");
};

// A fresh engine loaded as `id`, then init() (test_owner.js style). keep: the
// Mixxx controls survive (another engine's mapping loading into the same
// Mixxx), so `values` is saved and restored around reloadMapping.
function start(id, keep) {
    var saved = {}, key;
    for (key in values) { saved[key] = values[key]; }
    reloadMapping(SRC);
    if (keep) {
        for (key in saved) { values[key] = saved[key]; }
    }
    DJ2GO2Touch.Owner.id = id;
    DJ2GO2Touch.init();
}
// The LateNightPhrase skin comes up; the pending retry finds it.
function skinUp() {
    values[k(PC, "enabled")] = 1;
    timers[DJ2GO2Touch.retryTimer - 1].fn();
}
function board() { start(1); skinUp(); }   // board engine, skin up, owner 1
function tick() { DJ2GO2Touch.updateCounters(); }   // the owner's 40 ms counter tick
// Names of the published state controls written during fn(), in order (R1:
// the phrase counter's own [PhraseCounter] writes don't count).
function stateWrites(fn) {
    var names = [], set = engine.setValue;
    engine.setValue = function(g, c, v) {
        if (g === PC && STATE.indexOf(c) !== -1) { names.push(c); }
        set(g, c, v);
    };
    try { fn(); } finally { engine.setValue = set; }
    return names;
}
// Deck 1 playing on a beat grid, deck 2 loaded and stopped: Phrase Start arms.
function playDeck1() {
    [["track_loaded", 1], ["track_samples", 44100 * 2 * 240], ["track_samplerate", 44100],
        ["local_bpm", 120], ["play", 1]].forEach(function(kv) { values[k("[Channel1]", kv[0])] = kv[1]; });
    values[k("[Channel2]", "track_loaded")] = 1;
}

// ---- Commands ----------------------------------------------------------------
board();
var nSt = stCalls.length;
cmd("cmd_knob_deck1", 1.25);
var st = stCalls.slice(nSt);
check("knob command in Smart CFX: super1 = 0.25, written with soft takeover off then on; command back to 0",
    engine.getValue(QE1, "super1") === 0.25 && L().knob === 0.25 && pc("cmd_knob_deck1") === 0 &&
    st.length === 2 && st[0].key === k(QE1, "super1") && st[0].on === false &&
    st[1].key === k(QE1, "super1") && st[1].on === true && st[1].value === 0.25);

board();
var warns = [], realWarn = console.warn;
console.warn = function(msg) { warns.push(msg); };
values[k(QE1, "super1")] = 0.5;
nSt = stCalls.length;
cmd("cmd_knob_deck1", 0.5);                // a forgotten 1 + offset
cmd("cmd_knob_deck1", 0.25);               // again: no second warning
cmd("cmd_knob_deck2", 0.75);               // deck 2 warns once too
console.warn = realWarn;
var below = L().knob === 0.5 && R().knob === 0.5 && engine.getValue(QE1, "super1") === 0.5 && stCalls.length === nSt &&
    warns.length === 2 && pc("cmd_knob_deck1") === 0 && pc("cmd_knob_deck2") === 0;
cmd("cmd_knob_deck1", 2.5);
check("knob command: below 1 ignored (knob and super1 unchanged), one warning per deck; 2.5 clamps to position 1",
    below && L().knob === 1 && engine.getValue(QE1, "super1") === 1 && pc("cmd_knob_deck1") === 0);

board();
cmd("cmd_knob_mode_deck1", 4);
var inEcho = L().name() === "echo" && pc("cmd_knob_mode_deck1") === 0;
cmd("cmd_knob_deck1", 1.5);                // centre: arms the pick-up
var super1 = engine.getValue(QE1, "super1");
nSt = stCalls.length;
cmd("cmd_knob_deck1", 1.95);
check("knob command in Echo: mode 4 enters Echo; centre then 1.95 engages the echo (send > 0, echoState 1); super1 untouched",
    inEcho && engine.getValue("[QuickEffectRack1_[Channel1]_Effect2]", "parameter4") > 0 && L().echoState() === 1 &&
    engine.getValue(QE1, "super1") === super1 && stCalls.length === nSt && pc("cmd_knob_deck1") === 0);
cmd("cmd_knob_mode_deck1", 4);             // Echo again while the echo rings
check("set-mode command for the mode the deck is already in does nothing (the engaged echo stays)",
    L().name() === "echo" && L().echoState() === 1 && pc("cmd_knob_mode_deck1") === 0);

board();
cmd("cmd_knob_mode_deck1", 1); var m1 = L().mode;
cmd("cmd_knob_mode_deck1", 1); var m2 = L().mode;
cmd("cmd_knob_mode_deck1", 2); var m0 = L().mode;
timers[L().resetTimer - 1].fn();           // Smart CFX: the slots come back on after resetMs
cmd("cmd_knob_mode_deck1", 7); var m7 = L().mode;
cmd("cmd_knob_mode_deck2", 3);
check("mode commands: 1 cycles (1, then 2), 2 = Smart CFX (slots 111), 7 ignored; deck 2: 3 = Filter (slots 100); commands back to 0",
    m1 === 1 && m2 === 2 && m0 === 0 && m7 === 0 && slots(1) === "111" &&
    R().mode === 1 && slots(2) === "100" && pc("cmd_knob_mode_deck1") === 0 && pc("cmd_knob_mode_deck2") === 0);

board();
playDeck1();
cmd("cmd_phrase_start", 1);
var a = PS().armed;
var armedOk = a !== null && a.from === 1 && a.to === 2 && pc("cmd_phrase_start") === 0;
cmd("cmd_phrase_start", 1);
check("Phrase Start command: arms {from 1, to 2} like pad 3; again cancels; command back to 0",
    armedOk && PS().armed === null && pc("cmd_phrase_start") === 0);

board();
cmd("cmd_smart_fade", 2); var off = SF().enabled === false;
cmd("cmd_smart_fade", 3); var on = SF().enabled === true;
cmd("cmd_smart_fade", 1);
check("Smart Fade commands: 2 off, 3 on, 1 toggles; command back to 0",
    off && on && SF().enabled === false && pc("cmd_smart_fade") === 0);

board();
var cmdConns = function() { return CMDS.map(count).join(""); };
var up = cmdConns() === "111111" && count("brain_state") === 1;
O().claim();                               // brainUp again: connect() is idempotent
var again = cmdConns() === "111111";
engine.setValue(PC, "brain_owner", 2);     // the twin takes the brain: brainDown
var down = cmdConns() === "000000" && count("brain_state") === 1;
start(2); engine.setValue(PC, "brain_owner", 1); skinUp();
check("only the owner connects the commands, once each; brainDown disconnects them; the brain_state probe stays; a passive engine has none",
    up && again && down && !O().active && C().present === true && cmdConns() === "000000" &&
    count("brain_state") === 1);

// ---- Published state -----------------------------------------------------------
board();
var first = stateWrites(tick);
var published = pc("knob_deck1") === 0.5 && pc("knob_mode_deck1") === 0 && pc("smart_fade") === 1 &&
    pc("brain_state") === 1 && first[first.length - 1] === "brain_state";
var second = stateWrites(tick);
check("publish: one tick publishes knob 0.5, mode 0, smart fade 1, brain_state 1 (last); a second tick writes none (" +
    second.length + ")", published && second.length === 0);

playDeck1();
cmd("cmd_knob_mode_deck2", 4);
cmd("cmd_knob_deck2", 1.95);               // deck 2 echo engaged
cmd("cmd_phrase_start", 1);                // deck 1 is the source, deck 2 starts
cmd("cmd_smart_fade", 2);
var changed = stateWrites(tick);
check("publish follows the brain: knob 0.95, mode 2, echo 1 on deck 2; phrase start 1/2; smart fade 0; only those written",
    Math.abs(pc("knob_deck2") - 0.95) < 1e-9 && pc("knob_mode_deck2") === 2 && pc("echo_deck2") === 1 &&
    pc("phrase_start_deck1") === 1 && pc("phrase_start_deck2") === 2 && pc("smart_fade") === 0 &&
    changed.sort().join() === "echo_deck2,knob_deck2,knob_mode_deck2,phrase_start_deck1,phrase_start_deck2,smart_fade");

board();
playDeck1();
cmd("cmd_knob_mode_deck1", 3);             // deck 1 Filter
cmd("cmd_knob_deck1", 1.25);
cmd("cmd_phrase_start", 1);
cmd("cmd_smart_fade", 2);
tick();
var before = STATE.map(pc), armedBefore = PS().armed;
// Skin re-load: Mixxx re-writes every attribute's declared 0, through every connection.
["brain_owner"].concat(STATE, CMDS).forEach(function(c) { engine.setValue(PC, c, 0); });
var zeroed = STATE.every(function(c) { return pc(c) === 0; });
var untouched = O().active && pc("brain_owner") === 1 && L().mode === 1 && L().knob === 0.25 &&
    PS().armed === armedBefore && armedBefore !== null && SF().enabled === false;
tick();
check("skin re-load heals: zeroed commands don't fire, and one tick later every state control holds its value again",
    zeroed && untouched && STATE.every(function(c, i) { return pc(c) === before[i]; }) && pc("brain_state") === 1);

// ---- Hand-over -----------------------------------------------------------------
// The board publishes Smart Fade off, deck 1 in Filter, knob 0.75; then the
// twin's engine (same Mixxx: skin up, owner 1, so passive) takes over.
var knob1, passive;
function handOver() {
    board();
    cmd("cmd_smart_fade", 2);
    cmd("cmd_knob_mode_deck1", 3);
    cmd("cmd_knob_deck1", 1.75);
    tick();
    knob1 = pc("knob_deck1");
    start(2, true);
    passive = !O().active && L().mode === 0 && SF().enabled === true;
    O().claim();                           // the twin's take-over command
}
var adoptAt = function() { return timers[C().adoptTimer - 1]; };
handOver();
var at = adoptAt();
check("hand-over: Smart Fade off and the published knob 0.75 at once; deck 1's Filter waits for a 150 ms one-shot",
    passive && O().active && pc("brain_owner") === 2 && SF().enabled === false && L().knob === knob1 &&
    knob1 === 0.75 && L().mode === 0 && R().mode === 0 && C().adoptMs === 150 && at.ms === 150 && at.oneShot);
tick();                                    // the twin's own first publish writes mode 0...
var wroteZero = pc("knob_mode_deck1") === 0;
[1, 2, 3].forEach(function(n) {            // ...and the board's queued stand-down puts the slots on Smart CFX
    engine.setValue("[QuickEffectRack1_[Channel1]_Effect" + n + "]", "enabled", 1);
});
at.fn();
check("hand-over (deferred): after the old owner's late stand-down (slots 111), the timer sets the mode captured at take-over: deck 1 Filter (slots 100), deck 2 Smart CFX",
    wroteZero && L().mode === 1 && slots(1) === "100" && R().mode === 0 && C().adoptTimer === 0);

handOver();
at = adoptAt();
cmd("cmd_knob_mode_deck1", 4);             // the user picks Echo before the timer
at.fn();
check("adopt yields to a user change: a mode command before the timer is kept (Echo, not the published Filter)",
    L().mode === 2 && slots(1) === "000");

handOver();
var firstId = C().adoptTimer;
C().adopt();                               // another up edge while one is pending
var secondId = C().adoptTimer;
engine.setValue(PC, "brain_owner", 1);     // the board takes the brain back before the timer
var cancelled = !O().active && stopped.indexOf(firstId) !== -1 && stopped.indexOf(secondId) !== -1 &&
    secondId !== firstId && C().adoptTimer === 0;
timers[secondId - 1].fn();                 // fired anyway (a race): the owner check holds
check("stand-down cancels adopt: brainDown (and a new up edge) stop the pending timer; a late fire does nothing",
    cancelled && L().mode === 0 && slots(1) === "111");

// Smart Fade after a mid-blend take-over: the old owner's queued stand-down
// hands the low EQs back, so the adopt timer runs SmartFade.update() once.
var spyUpdate = function() {
    var n = {count: 0}, real = SF().update;
    SF().update = function() { n.count++; return real.apply(this, arguments); };
    return n;
};
handOver();                                // deck 1 Filter to adopt
var upd = spyUpdate();
adoptAt().fn();
var filterOnce = upd.count === 1;
var lowEqs = function() { return [1, 2].map(function(d) { return Math.round(engine.getValue(DJ2GO2Touch.lowEq(d), "parameter1") * 100) / 100; }).join("/"); };
board();
["[Channel1]", "[Channel2]"].forEach(function(g) { values[k(g, "play")] = 1; });
[1, 2].forEach(function(d) { values[k(DJ2GO2Touch.lowEq(d), "parameter1")] = 1; });
engine.setValue("[Master]", "crossfader", 0.5);   // the board's Smart Fade swaps the bass
tick();
start(2, true);
O().claim();                               // both decks Smart CFX: no knob mode to adopt
var at2 = C().adoptTimer ? adoptAt() : null;
[1, 2].forEach(function(d) { engine.setValue(DJ2GO2Touch.lowEq(d), "parameter1", 1); });   // the board's stand-down
var handedBack = lowEqs() === "1/1";
upd = spyUpdate();
if (at2) { at2.fn(); }
check("mid-blend take-over: a 150 ms one-shot even with no knob mode to adopt; it calls SmartFade.update() once (also with a mode to adopt), which takes the low EQs back after the old owner's stand-down (" + lowEqs() + ")",
    filterOnce && at2 !== null && at2.ms === 150 && at2.oneShot && handedBack && upd.count === 1 && lowEqs() === "0.5/0.5");
handOver();
at = adoptAt();
engine.setValue(PC, "brain_owner", 1);     // the board takes the brain back before the timer
upd = spyUpdate();
at.fn();                                   // fired anyway (a race)
check("a late adopt fire after stand-down doesn't run SmartFade.update()", !O().active && upd.count === 0);

start(2); skinUp();                        // a fresh skin: nothing published (brain_state 0), unowned -> claims
check("no published state (brain_state 0): the new owner keeps its defaults (Smart Fade on, knob 0.5, Smart CFX)",
    O().active && pc("brain_state") === 0 && SF().enabled === true && L().knob === 0.5 && L().mode === 0);

// ---- A command while nobody owns the brain ---------------------------------------
start(2); engine.setValue(PC, "brain_owner", 1); skinUp();   // the twin, passive
playDeck1();
engine.setValue(PC, "brain_owner", 0);     // the board's engine was disabled: unowned for 1 s
cmd("cmd_phrase_start", 1);                // written in that window: no engine is connected
var reclaim = timers.filter(function(t) { return t.ms === 1000 && t.oneShot; });
if (reclaim.length) { reclaim[0].fn(); }   // the twin takes the brain
var stale = O().active && PS().armed === null;
cmd("cmd_phrase_start", 1);                // a new command
check("no owner, stale command: not acted on when the new owner connects; the next command is",
    reclaim.length === 1 && stale && PS().armed !== null && PS().armed.from === 1);

// ---- An older skin without the new controls --------------------------------------
var markMissing = function() {
    STATE.concat(CMDS).forEach(function(c) { missing[k(PC, c)] = true; });
};
start(1); markMissing(); skinUp();
var bWrites = stateWrites(function() { tick(); tick(); });
var bOk = O().active && C().present === false && bWrites.length === 0 && C().read("knob_deck1") === 0 &&
    unknown.join() === "connect [PhraseCounter],brain_state";
start(2); markMissing(); skinUp();         // unowned: the twin claims
var vWrites = stateWrites(tick);
check("older skin: present false, publish writes nothing, read() gives 0; the brain_state probe is the only unknown control (board and twin)",
    bOk && O().active && C().present === false && vWrites.length === 0 && C().read("smart_fade") === 0 &&
    unknown.join() === "connect [PhraseCounter],brain_state");

finish();
