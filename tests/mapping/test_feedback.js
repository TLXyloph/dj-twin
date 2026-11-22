// Protocol v1 state feedback (Numark_DJ2GO2_Touch_Virtual_feedback.js).
var SYS = arguments[0], SRC = arguments[1]; load(arguments[2] + "/stubs.js");
loadBrain(SYS, SRC);

var PC = "[PhraseCounter]", G1 = "[Channel1]", G2 = "[Channel2]";
var F = function() { return DJ2GO2Touch.Feedback; };

function start(skin) {
    reloadMapping(SRC);
    load(SRC + "/Numark_DJ2GO2_Touch_Virtual.js");
    load(SRC + "/Numark_DJ2GO2_Touch_Virtual_feedback.js");
    DJ2GO2Touch.init();
    if (skin) {
        values[k(PC, "enabled")] = 1;
        timers[DJ2GO2Touch.retryTimer - 1].fn();
    }
    sent = [];
    F().cache = {};
}
// Last value sent to (status, cc), or undefined.
function last(s, n) {
    var v;
    sent.forEach(function(m) { if (m.s === s && m.n === n) { v = m.v; } });
    return v;
}
function count(s, n) { return sent.filter(function(m) { return m.s === s && m.n === n; }).length; }

start(true);
check("owner is the virtual (2)", DJ2GO2Touch.Owner.owner() === 2);
check("start() began one 50 ms timer", timers.some(function(t) { return t.ms === 50 && !t.oneShot; }));

values[k(G1, "bpm")] = 128.37;
F().tick();
check("bpm 128.37 -> 0xBA cc2=50 cc34=19", last(0xBA, 2) === 50 && last(0xBA, 34) === 19);

values[k(G1, "duration")] = 200; values[k(G1, "playposition")] = 0.5;
F().tick();
check("time left 200 s at 0.5 -> 1000 -> cc3=7 cc35=104", last(0xBA, 3) === 7 && last(0xBA, 35) === 104);

values[k(G1, "rate")] = 0.25;
F().tick();
check("tempo fader rate param 0.25 -> 12287 -> cc1=95 cc33=127", last(0xBA, 1) === 95 && last(0xBA, 33) === 127);

values[k(PC, "deck2_phrase")] = -1; values[k(PC, "deck2_bar")] = 8; values[k(PC, "deck2_beat")] = 4;
F().tick();
check("phrase -1 -> cc6=63; bar/beat 8/4 (deck 2 on 0xBB)", last(0xBB, 6) === 63 && last(0xBB, 7) === 8 && last(0xBB, 8) === 4);

DJ2GO2Touch.leftDeck.knobMode.mode = 2;
DJ2GO2Touch.leftDeck.knobMode.killAt = 123; // kill pending
DJ2GO2Touch.leftDeck.knobMode.knob = 1;
values[k(G1, "key")] = 7; values[k(G1, "stem_count")] = 4; values[k(G1, "track_loaded")] = 1;
F().tick();
check("knob mode echo + kill pending -> cc9=2 cc10=2", last(0xBA, 9) === 2 && last(0xBA, 10) === 2);
check("knob 1 -> 16383; key/stems/loaded", last(0xBA, 4) === 127 && last(0xBA, 36) === 127 &&
    last(0xBA, 5) === 7 && last(0xBA, 11) === 4 && last(0xBA, 12) === 1);

check("global: version cc4=1, owner cc3=2, smart fade cc2 matches state()",
    last(0xBE, 4) === 1 && last(0xBE, 3) === 2 && last(0xBE, 2) === DJ2GO2Touch.SmartFade.state());
values[k("[Master]", "crossfader")] = 1;
F().tick();
check("crossfader 1 -> cc1=127 cc33=127", last(0xBE, 1) === 127 && last(0xBE, 33) === 127);

DJ2GO2Touch.PhraseStart.armed = {from: 2, to: 1, target: 5};
F().tick();
check("phrase start: deck 2 source -> 1, deck 1 starts -> 2", last(0xBB, 14) === 1 && last(0xBA, 14) === 2);
DJ2GO2Touch.PhraseStart.armed = null;
F().tick();
check("phrase start disarmed -> 0", last(0xBB, 14) === 0 && last(0xBA, 14) === 0);

values[k(G1, "bpm")] = 400;
values[k(G1, "duration")] = 1800; values[k(G1, "playposition")] = 0;
F().tick();
check("clamps: bpm 400 -> 16383; 30 min left -> 16383",
    last(0xBA, 2) === 127 && last(0xBA, 34) === 127 && last(0xBA, 3) === 127 && last(0xBA, 35) === 127);
F().send7(0xBA, 20, 300); F().send7(0xBA, 21, -5);
check("send7 clamps to 0..127", last(0xBA, 20) === 127 && last(0xBA, 21) === 0);

sent = [];
F().tick();
check("second tick with no change sends nothing", sent.length === 0);

sent = [];
F().refresh();
check("refresh resends every value", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14].every(function(c) { return count(0xBA, c) === 1 && count(0xBB, c) === 1; }) &&
    [1, 2, 3, 4].every(function(c) { return count(0xBE, c) === 1; }));
var ledKeys = Object.keys(leds).filter(function(key) { return !/^b[a-e]:/.test(key); });
check("refresh resends every light", ledKeys.length > 0 &&
    ledKeys.every(function(key) {
        var p = key.split(":");
        return sent.some(function(m) { return m.s === parseInt(p[0], 16) && m.n === parseInt(p[1], 16); });
    }));

// Published state: a passive virtual engine reports the brain owner's values,
// only while brain_state = 1 (R9); global cc 7 says whether they reflect the brain.
var BRAIN_CCS = [4, 36, 9, 10, 14];
var noBrainSends = function() {
    return BRAIN_CCS.every(function(c) { return count(0xBA, c) === 0 && count(0xBB, c) === 0; }) && count(0xBE, 2) === 0;
};
start(true);
DJ2GO2Touch.Owner.active = false; // the board owns the brain
DJ2GO2Touch.Commands.present = true;
values[k(PC, "knob_deck1")] = 0.75; values[k(PC, "knob_mode_deck1")] = 2; values[k(PC, "echo_deck1")] = 1;
values[k(PC, "phrase_start_deck1")] = 2; values[k(PC, "smart_fade")] = 3;
F().tick();                       // brain_state 0: nothing published since the skin loaded
check("passive, brain_state 0: no knob/mode/echo/Phrase Start (cc 4/36, 9, 10, 14) or Smart Fade (global cc 2) sends; global cc 7 = 0",
    noBrainSends() && last(0xBE, 7) === 0);
values[k(PC, "brain_state")] = 1; // the owner has published
F().tick();
check("passive virtual reports the published state", last(0xBA, 4) === 95 && last(0xBA, 36) === 127 &&
    last(0xBA, 9) === 2 && last(0xBA, 10) === 1 && last(0xBA, 14) === 2 && last(0xBE, 2) === 3);
check("passive virtual: knob 0.75 -> 12287 exactly", last(0xBA, 4) * 128 + last(0xBA, 36) === 12287);
check("passive, brain_state 1: global cc 7 = 1", last(0xBE, 7) === 1);
sent = [];
// A skin re-load writes every attribute's 0, in file order: brain_state first.
var RELOAD = ["brain_state", "knob_deck1", "knob_mode_deck1", "echo_deck1", "phrase_start_deck1", "smart_fade"];
var reload = function() { RELOAD.forEach(function(c) { values[k(PC, c)] = 0; }); };
reload();
F().tick();
check("passive, skin re-load (brain_state 0 again): the zeroed values are not sent (the twin keeps the last good ones); cc 7 = 0",
    noBrainSends() && last(0xBE, 7) === 0);
values[k(PC, "knob_deck1")] = 0.75; values[k(PC, "knob_mode_deck1")] = 2; values[k(PC, "echo_deck1")] = 1;
values[k(PC, "phrase_start_deck1")] = 2; values[k(PC, "smart_fade")] = 3; values[k(PC, "brain_state")] = 1;
F().tick();                       // the owner's next tick wrote them back
sent = [];
var realGet = engine.getValue, hit = false;
engine.getValue = function(g, c) { // the re-load starts after this tick has read brain_state
    if (g === PC && c === "knob_mode_deck1" && !hit) { hit = true; reload(); }
    return realGet(g, c);
};
F().tick();
engine.getValue = realGet;
check("a skin re-load that starts mid-tick: brain_state is read again after the values, so none is sent; cc 7 = 0",
    hit && noBrainSends() && last(0xBE, 7) === 0);
DJ2GO2Touch.Owner.active = true; // active: own JS state wins
DJ2GO2Touch.leftDeck.knobMode.mode = 1;
F().tick();
check("active owner uses its own state, not the published one", last(0xBA, 9) === 1);
check("active owner: global cc 7 = 1 (even with brain_state 0)", last(0xBE, 7) === 1 && values[k(PC, "brain_state")] === 0);

start(true);
values[k("[Master]", "gain")] = 0.5; values[k("[Master]", "headGain")] = 0.25;
F().tick();
check("gains: 0.5 -> 8192, 0.25 -> 4096", last(0xBE, 5) * 128 + last(0xBE, 37) === 8192 &&
    last(0xBE, 6) * 128 + last(0xBE, 38) === 4096);

start(true);
DJ2GO2Touch.Owner.active = false;
DJ2GO2Touch.Commands.present = false;
values[k(PC, "knob_deck1")] = 0.75; values[k(PC, "knob_mode_deck1")] = 2; values[k(PC, "smart_fade")] = 3;
DJ2GO2Touch.leftDeck.knobMode.knob = 0.25;
F().tick();
check("older skin falls back to the own JS state", last(0xBA, 4) * 128 + last(0xBA, 36) === 4096 &&
    last(0xBA, 9) === 0 && last(0xBA, 10) === 0 && last(0xBA, 14) === 0 && last(0xBE, 2) === DJ2GO2Touch.SmartFade.state());
check("older skin, passive: the own (idle) state doesn't reflect the brain -> cc 7 = 0", last(0xBE, 7) === 0);

// No skin: brain_owner never exists.
start(false);
F().tick();
check("no skin -> owner cc3=0", last(0xBE, 3) === 0 && last(0xBE, 4) === 1);
// Without the skin no [PhraseCounter] control exists, and Mixxx logs an
// "Unknown control" warning on every read: 7 per tick, 140 per second.
var pcReads = [], getValue = engine.getValue;
engine.getValue = function(g, c) {
    if (g === PC) { pcReads.push(c); }
    return getValue(g, c);
};
F().refresh();
engine.getValue = getValue;
check("no skin: tick reads no [PhraseCounter] control (" + pcReads.join(",") + "); sends phrase 64, bar 0, beat 0, owner 0",
    pcReads.length === 0 && [0xBA, 0xBB].every(function(s) { return last(s, 6) === 64 && last(s, 7) === 0 && last(s, 8) === 0; }) &&
    last(0xBE, 3) === 0);

F().stop();
check("stop() stops the timer", stopped.length > 0);

finish();
