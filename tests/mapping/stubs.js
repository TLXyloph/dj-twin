// Shared engine/midi stubs for mapping tests under JavaScriptCore.
// Usage in a test: var SYS = arguments[0], SRC = arguments[1];
//                  load(arguments[2] + "/stubs.js"); loadBrain(SYS, SRC);
var values = {}, conns = {}, leds = {}, fails = 0, timers = [], stopped = [], brakes = [];
var stCalls = [], sent = [], sysex = 0, scratch = [];
// scratching: deck -> bool (scratchEnable sets it, scratchDisable clears it); scratchOff: decks passed to scratchDisable.
var scratching = {}, scratchOff = [];
// Opt-in: controls that don't exist in this Mixxx, keyed k(g, c) -> true (e.g.
// an older skin without brain_owner). As in Mixxx, reads give 0, writes do
// nothing and makeConnection returns undefined; each access is logged in
// `unknown` (Mixxx warns "Unknown control" every time). reloadMapping clears both.
var missing = {}, unknown = [];
var k = function(g, c) { return g + "," + c; };
var fakeNow = 1000;
Date.now = function() { return fakeNow; };
var console = { log: print, warn: print, error: print };

var engine = {
    getValue: function(g, c) {
        if (missing[k(g, c)]) { unknown.push("get " + k(g, c)); return 0; }
        return values[k(g, c)] || 0;
    },
    setValue: function(g, c, v) {
        if (missing[k(g, c)]) { unknown.push("set " + k(g, c)); return; }
        values[k(g, c)] = v;
        (conns[k(g, c)] || []).forEach(function(cb) { cb(v, g, c); });
    },
    getParameter: function(g, c) { return engine.getValue(g, c); },
    setParameter: function(g, c, v) { engine.setValue(g, c, v); },
    makeConnection: function(g, c, cb) {
        var key = k(g, c);
        if (missing[key]) { unknown.push("connect " + key); return undefined; }
        (conns[key] = conns[key] || []).push(cb);
        return { isConnected: true,
            disconnect: function() { conns[key] = (conns[key] || []).filter(function(f) { return f !== cb; }); this.isConnected = false; },
            trigger: function() { cb(engine.getValue(g, c), g, c); } };
    },
    softTakeover: function(g, c, on) { stCalls.push({key: k(g, c), on: on, value: engine.getValue(g, c)}); }, softTakeoverIgnoreNextValue: function() {},
    scratchEnable: function(d) { scratch.push(Array.prototype.slice.call(arguments)); scratching[d] = true; },
    scratchDisable: function(d) { scratchOff.push(d); scratching[d] = false; },
    isScratching: function(d) { return !!scratching[d]; },
    scratchTick: function() {},
    beginTimer: function(ms, fn, oneShot) { timers.push({ms: ms, fn: fn, oneShot: !!oneShot}); return timers.length; },
    stopTimer: function(id) { stopped.push(id); },
    brake: function(deck, on, factor) { brakes.push({deck: deck, on: on, factor: factor}); },
};
var midi = {
    sendShortMsg: function(s, n, v) { sent.push({s: s, n: n, v: v}); leds[s.toString(16) + ":" + n.toString(16)] = v; },
    sendSysexMsg: function() { sysex++; },
};

function check(name, cond) { print((cond ? "PASS " : "FAIL ") + name); if (!cond) { fails++; } }
function finish() { print(fails === 0 ? "ALL TESTS PASSED" : fails + " TEST(S) FAILED"); }

// Later tasks append to MAPPING_SCRIPTS (XML order).
var SYS_SCRIPTS = ["common-controller-scripts.js", "lodash.mixxx.js", "midi-components-0.0.js"];
var MAPPING_SCRIPTS = [
    "Numark_DJ2GO2_Touch_FX_scripts.js",
    "Numark_DJ2GO2_Touch_FX_transitions.js",
    "Numark_DJ2GO2_Touch_FX_smartfade.js",
    "Numark_DJ2GO2_Touch_FX_knobmode.js",
    "Numark_DJ2GO2_Touch_FX_owner.js",
    "Numark_DJ2GO2_Touch_FX_commands.js",
];
function loadBrain(SYS, SRC) {
    SYS_SCRIPTS.forEach(function(f) { load(SYS + "/" + f); });
    MAPPING_SCRIPTS.forEach(function(f) { load(SRC + "/" + f); });
}

// Fresh stub state and fresh mapping globals for another scenario in the same
// file. lodash.mixxx.js throws if loaded twice, so call loadBrain() once first;
// this reloads only the mapping files. fails (the test tally) is kept.
function reloadMapping(SRC) {
    values = {}; conns = {}; leds = {}; timers = []; stopped = []; brakes = [];
    stCalls = []; sent = []; sysex = 0; scratch = []; scratching = {}; scratchOff = []; missing = {}; unknown = [];
    MAPPING_SCRIPTS.forEach(function(f) { load(SRC + "/" + f); });
}
