// Shared brain hooks: Smart Fade glide-yield and state, echo state, jog
// resolution, the optional status sysex, and the pad press flags.
var SYS = arguments[0], SRC = arguments[1]; load(arguments[2] + "/stubs.js");

// System scripts (lodash) cannot be loaded twice: load them once, then every
// setup reloads only the mapping files (reloadMapping, stubs.js), which gives
// a fresh DJ2GO2Touch.
loadBrain(SYS, SRC);

function setup() {
    reloadMapping(SRC);
    // Decks 1 and 2 playing and synced; deck 2 is a 124 BPM track at 120.
    ["[Channel1]", "[Channel2]"].forEach(function(g) {
        values[k(g, "play")] = 1;
        values[k(g, "sync_enabled")] = 1;
        values[k(g, "bpm")] = 120;
        values[k(g, "file_bpm")] = 124;
    });
    values[k("[Master]", "crossfader")] = 0;
    DJ2GO2Touch.init();
    engine.setValue("[Master]", "crossfader", 0.0);
    engine.setValue("[Master]", "crossfader", 0.3);
}
var SF = function() { return DJ2GO2Touch.SmartFade; };
var bpm2 = function() { return values[k("[Channel2]", "bpm")]; };

setup();
check("glide: update creates a glide", SF().glide !== null && SF().glide.to === 2);

var increasing = true, prev = bpm2(), i;
for (i = 0; i < 20; i++) {
    engine.setValue("[Master]", "crossfader", 0.3 + 0.3 * i / 19);
    SF().glideTick();
    if (!(bpm2() > prev)) { increasing = false; }
    prev = bpm2();
}
check("glide: own writes never yield", SF().yielded === false && increasing && SF().state() === 3);

values[k("[Channel2]", "bpm")] += 0.5;
SF().glideTick();
check("glide: user tempo change yields", SF().yielded === true && SF().state() === 4);
var after = bpm2();
for (i = 0; i < 5; i++) {
    engine.setValue("[Master]", "crossfader", 0.45 + 0.02 * i);
    SF().glideTick();
}
check("glide: yielded bpm no longer written", bpm2() === after && SF().glide === null);

engine.setValue("[Master]", "crossfader", 0.7);
check("glide: yield lasts until the transition ends", SF().yielded === true && SF().glide === null);
values[k("[Channel1]", "bpm")] = 120; values[k("[Channel2]", "bpm")] = 120;
engine.setValue("[Master]", "crossfader", 1.0);
engine.setValue("[Master]", "crossfader", 0.9);
check("glide: new transition glides again",
    SF().yielded === false && SF().glide !== null && SF().glide.to === 1);

// Without SYNC the glide writes both decks, so a tempo change on the outgoing
// deck (deck 1 here) is someone else driving too (spec §2 item 7).
var bpm1 = function() { return values[k("[Channel1]", "bpm")]; };
function setupNoSync() {
    setup();
    values[k("[Channel1]", "sync_enabled")] = 0; values[k("[Channel2]", "sync_enabled")] = 0;
}
setupNoSync();
for (i = 0; i < 10; i++) {
    engine.setValue("[Master]", "crossfader", 0.3 + 0.03 * i);
    SF().glideTick();
}
var ownWrites = SF().yielded === false && SF().state() === 3 && bpm1() > 120 && Math.abs(bpm1() - bpm2()) < 1e-9;
values[k("[Channel1]", "bpm")] += 0.5;   // the outgoing deck's tempo fader
var moved = bpm1();
SF().glideTick();
check("glide without SYNC: own writes to both decks never yield; a change on the outgoing deck yields, and it is no longer written",
    ownWrites && SF().yielded === true && SF().state() === 4 && SF().glide === null && bpm1() === moved);
setupNoSync();
values[k("[Channel1]", "bpm")] = 119;    // touched before the glide's first write
SF().glideTick();
check("glide without SYNC: an outgoing-deck change before the first write yields too",
    SF().yielded === true && bpm1() === 119);

setup();
SF().setEnabled(false);
check("state: 0 when disabled", SF().state() === 0);
SF().setEnabled(true);
engine.setValue("[Master]", "crossfader", 0.0);
for (i = 0; i < 100 && SF().glide; i++) { SF().glideTick(); } // let the return glide settle
check("state: 1 idle at a fader end", SF().state() === 1);
values[k("[Channel2]", "file_bpm")] = 140; // gap > 8%: no glide
engine.setValue("[Master]", "crossfader", 0.5);
check("state: 2 blending without a glide", SF().state() === 2 && SF().glide === null);

setup();
var km = DJ2GO2Touch.leftDeck.knobMode;
check("echoState: 0 at rest", km.echoState() === 0);
km.echoOn = true;
var e1 = km.echoState();
km.killAt = 5;
var e2 = km.echoState();
km.cutGain = 0.5;
var e3 = km.echoState();
km.echoOn = false; km.killAt = null; km.cutGain = null;
check("echoState mapping", e1 === 1 && e2 === 2 && e3 === 3 && km.echoState() === 0);

setup();
scratch = [];
DJ2GO2Touch.leftDeck.wheelTouch(0, 6, 0x7F, 0x90);
check("jog: hardware 236", scratch.length === 1 &&
    JSON.stringify(scratch[0]) === JSON.stringify([1, 236, 33 + 1 / 3, 1 / 8, 1 / 256]));
DJ2GO2Touch.jogIntervalsPerRev = 1024;
scratch = [];
DJ2GO2Touch.leftDeck.wheelTouch(0, 6, 0x7F, 0x90);
check("jog: resolution is configurable", scratch[0][1] === 1024);

setup();
check("sysex sent by default", sysex === 1);
reloadMapping(SRC);
DJ2GO2Touch.ControllerStatusSysex = null;
sysex = 0;
DJ2GO2Touch.init();
check("sysex guarded", sysex === 0);

// Pad press flags (R10): every release clears them, so a stray release later
// (the twin's link-up Note Offs) is not taken as the end of a hold.
setup();
var LD = DJ2GO2Touch.leftDeck, ST1 = "[Channel1_Stem1]", ST2 = "[Channel1_Stem2]";
var U1 = "[EffectRack1_EffectUnit1]", ROUTE1 = "group_[Channel1]_enable";
var tap = function(pad, note) {
    pad.input(0, note, 0x7F, 0x94); fakeNow += 100; pad.input(0, note, 0x00, 0x84);
};
tap(LD.stemButtons[1], 0x21);
var tapMuted = engine.getValue(ST1, "mute") === 1;
fakeNow += 1000;
LD.stemButtons[1].input(0, 0x21, 0x00, 0x84);   // a stray release
check("stem pad: a tap mutes; a stray release 1 s later leaves the stem muted",
    tapMuted && engine.getValue(ST1, "mute") === 1);
tap(LD.fxButtons[1], 0x31);
var tapOn = engine.getValue(U1, ROUTE1) === 1;
fakeNow += 1000;
LD.fxButtons[1].input(0, 0x31, 0x00, 0x84);
check("FX pad 1: a tap turns the FX on; a stray release 1 s later leaves it on",
    tapOn && engine.getValue(U1, ROUTE1) === 1);
setup();
LD = DJ2GO2Touch.leftDeck;
LD.stemButtons[2].input(0, 0x22, 0x7F, 0x94);
LD.fxButtons[1].input(0, 0x31, 0x7F, 0x94);
var whileHeld = engine.getValue(ST2, "mute") === 1 && engine.getValue(U1, ROUTE1) === 1;
fakeNow += 400;
LD.stemButtons[2].input(0, 0x22, 0x00, 0x84);
LD.fxButtons[1].input(0, 0x31, 0x00, 0x84);
check("a real hold over 300 ms is still momentary (stem 2 muted, FX on while held; both back on release)",
    whileHeld && engine.getValue(ST2, "mute") === 0 && engine.getValue(U1, ROUTE1) === 0);

finish();
