// Shared brain hooks: Smart Fade glide-yield and state, echo state, jog
// resolution, and the optional status sysex.
var SYS = arguments[0], SRC = arguments[1]; load(arguments[2] + "/stubs.js");

// System scripts (lodash) cannot be loaded twice, so later setups reload only
// the mapping files, which gives a fresh DJ2GO2Touch.
var loaded = false;
function reloadBrain() {
    if (!loaded) { loadBrain(SYS, SRC); loaded = true; return; }
    MAPPING_SCRIPTS.forEach(function(f) { load(SRC + "/" + f); });
}

function setup() {
    values = {}; conns = {}; timers = []; stopped = []; scratch = []; sysex = 0;
    reloadBrain();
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
reloadBrain();
DJ2GO2Touch.ControllerStatusSysex = null;
sysex = 0;
DJ2GO2Touch.init();
check("sysex guarded", sysex === 0);

finish();
