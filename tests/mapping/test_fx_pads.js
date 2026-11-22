// Test harness for Numark_DJ2GO2_Touch_FX_scripts.js under JavaScriptCore.
// Usage: jsc test_fx_pads.js -- SYS_DIR USER_DIR
var SYS = arguments[0], USR = arguments[1];
var values = {}, conns = {}, leds = {}, fails = 0, timers = [], stopped = [], brakes = [];
var stCalls = [];
var k = function(g, c) { return g + "," + c; };
var fakeNow = 1000;
Date.now = function() { return fakeNow; };
var console = { log: print, warn: print, error: print };

var engine = {
    getValue: function(g, c) { return values[k(g, c)] || 0; },
    setValue: function(g, c, v) {
        values[k(g, c)] = v;
        (conns[k(g, c)] || []).forEach(function(cb) { cb(v, g, c); });
    },
    getParameter: function(g, c) { return engine.getValue(g, c); },
    setParameter: function(g, c, v) { engine.setValue(g, c, v); },
    makeConnection: function(g, c, cb) {
        var key = k(g, c);
        (conns[key] = conns[key] || []).push(cb);
        return { isConnected: true,
            disconnect: function() { conns[key] = (conns[key] || []).filter(function(f) { return f !== cb; }); this.isConnected = false; },
            trigger: function() { cb(engine.getValue(g, c), g, c); } };
    },
    softTakeover: function(g, c, on) { stCalls.push({key: k(g, c), on: on, value: engine.getValue(g, c)}); }, softTakeoverIgnoreNextValue: function() {},
    scratchEnable: function() {}, scratchDisable: function() {}, isScratching: function() { return false; },
    scratchTick: function() {},
    beginTimer: function(ms, fn, oneShot) { timers.push({ms: ms, fn: fn, oneShot: !!oneShot}); return timers.length; },
    stopTimer: function(id) { stopped.push(id); },
    brake: function(deck, on, factor) { brakes.push({deck: deck, on: on, factor: factor}); },
};
var midi = {
    sendShortMsg: function(s, n, v) { leds[s.toString(16) + ":" + n.toString(16)] = v; },
    sendSysexMsg: function() {},
};

function check(name, cond) { print((cond ? "PASS " : "FAIL ") + name); if (!cond) { fails++; } }

load(SYS + "/common-controller-scripts.js");
load(SYS + "/lodash.mixxx.js");
load(SYS + "/midi-components-0.0.js");
load(USR + "/Numark_DJ2GO2_Touch_FX_scripts.js");
load(USR + "/Numark_DJ2GO2_Touch_FX_transitions.js");
load(USR + "/Numark_DJ2GO2_Touch_FX_smartfade.js");
load(USR + "/Numark_DJ2GO2_Touch_FX_knobmode.js");
load(USR + "/Numark_DJ2GO2_Touch_FX_owner.js");
load(USR + "/Numark_DJ2GO2_Touch_FX_commands.js");

var U1 = "[EffectRack1_EffectUnit1]", S1 = "[EffectRack1_EffectUnit1_Effect1]";
var U2 = "[EffectRack1_EffectUnit2]", S2 = "[EffectRack1_EffectUnit2_Effect1]";
values[k("[EqualizerRack1_[Channel1]_Effect1]", "parameter1")] = 1; // low EQs at neutral
values[k("[EqualizerRack1_[Channel2]_Effect1]", "parameter1")] = 1;
values[k("[Channel1]", "stem_count")] = 4; // deck 1: stem file loaded
values[k("[Channel2]", "stem_count")] = 0; // deck 2: plain MP3 loaded
DJ2GO2Touch.init();
var L = DJ2GO2Touch.leftDeck, R = DJ2GO2Touch.rightDeck;

check("init: Smart Fade on, pad 4 lit on both decks; knob-mode pad 2 dark (Smart CFX) + phrase start pads dark", leds["94:34"] === 127 && leds["95:34"] === 127 && leds["94:32"] === 0 && leds["95:32"] === 0 && leds["95:33"] === 0);
check("init: deck 1 FX pad dark", leds["94:31"] === 0);

// Tap pad 1 on deck 1: press (0x94 vel 127), quick release (0x84 vel 0)
L.fxButtons[1].input(0, 0x31, 0x7F, 0x94); fakeNow += 100;
L.fxButtons[1].input(0, 0x31, 0x00, 0x84);
check("tap turns deck 1 FX on", engine.getValue(U1, "group_[Channel1]_enable") === 1);
check("tap enables unit 1 and its first effect", engine.getValue(U1, "enabled") === 1 && engine.getValue(S1, "enabled") === 1);
check("deck 1 FX pad lit", leds["94:31"] === 127);
check("deck 2 not routed", engine.getValue(U2, "group_[Channel2]_enable") === 0);

L.fxButtons[1].input(0, 0x31, 0x7F, 0x94); fakeNow += 100;
L.fxButtons[1].input(0, 0x31, 0x00, 0x84);
check("second tap turns deck 1 FX off", engine.getValue(U1, "group_[Channel1]_enable") === 0 && leds["94:31"] === 0);

// Hold pad 1 on deck 2 (momentary throw)
R.fxButtons[1].input(1, 0x31, 0x7F, 0x95);
check("hold: deck 2 FX on while held", engine.getValue(U2, "group_[Channel2]_enable") === 1 && leds["95:31"] === 127);
fakeNow += 800;
R.fxButtons[1].input(1, 0x31, 0x00, 0x85);
check("hold: deck 2 FX off after release", engine.getValue(U2, "group_[Channel2]_enable") === 0 && leds["95:31"] === 0);

// Pad 1 enables the unit's first loaded slot (deck 2: Echo sits in slot 2)
values[k("[EffectRack1_EffectUnit2_Effect2]", "loaded")] = 1; values[k(S2, "enabled")] = 0;
R.fxButtons[1].input(1, 0x31, 0x7F, 0x95); fakeNow += 100; R.fxButtons[1].input(1, 0x31, 0x00, 0x85);
check("deck 2 FX pad enables Effect2 (the loaded slot), not the empty Effect1", engine.getValue("[EffectRack1_EffectUnit2_Effect2]", "enabled") === 1 && engine.getValue(S2, "enabled") === 0);
R.fxButtons[1].input(1, 0x31, 0x7F, 0x95); fakeNow += 100; R.fxButtons[1].input(1, 0x31, 0x00, 0x85);
R.fxButtons[3].input(1, 0x33, 0x7F, 0x95);
check("pad 3 does nothing with both decks stopped", leds["95:33"] !== 127 && DJ2GO2Touch.PhraseStart.armed === null);

// AUTO mode = stem mutes
var V1 = "[Channel1_Stem4]", D1 = "[Channel1_Stem1]";
check("stem pads: deck 1 all lit (4 stems, none muted)", leds["94:21"] === 127 && leds["94:22"] === 127 && leds["94:23"] === 127 && leds["94:24"] === 127);
check("stem pads: deck 2 dark (no stems loaded)", leds["95:21"] === 0 && leds["95:24"] === 0);
check("stem pads bound to right groups", L.stemButtons[4].group === V1 && R.stemButtons[2].group === "[Channel2_Stem2]");

L.stemButtons[4].input(0, 0x24, 0x7F, 0x94); fakeNow += 100;
L.stemButtons[4].input(0, 0x24, 0x00, 0x84);
check("tap pad 4 mutes deck 1 vocals and darkens the pad", engine.getValue(V1, "mute") === 1 && leds["94:24"] === 0);
check("other deck 1 stems untouched", engine.getValue(D1, "mute") === 0 && leds["94:21"] === 127);
L.stemButtons[4].input(0, 0x24, 0x7F, 0x94); fakeNow += 100;
L.stemButtons[4].input(0, 0x24, 0x00, 0x84);
check("second tap unmutes vocals and relights the pad", engine.getValue(V1, "mute") === 0 && leds["94:24"] === 127);

L.stemButtons[1].input(0, 0x21, 0x7F, 0x94);
check("hold pad 1: drums muted while held", engine.getValue(D1, "mute") === 1 && leds["94:21"] === 0);
fakeNow += 900;
L.stemButtons[1].input(0, 0x21, 0x00, 0x84);
check("hold pad 1: drums back on release", engine.getValue(D1, "mute") === 0 && leds["94:21"] === 127);

engine.setValue("[Channel1_Stem2]", "mute", 1); // muted from keyboard (Ctrl+X)
check("keyboard mute darkens the matching pad", leds["94:22"] === 0);
L.stemButtons[2].input(0, 0x22, 0x7F, 0x94); fakeNow += 900;
L.stemButtons[2].input(0, 0x22, 0x00, 0x84);
check("pad on a muted stem unmutes it and long release keeps it on", engine.getValue("[Channel1_Stem2]", "mute") === 0 && leds["94:22"] === 127);

engine.setValue("[Channel2]", "stem_count", 4); // load a stem file on deck 2
check("loading a stem track on deck 2 lights its pads", leds["95:21"] === 127 && leds["95:24"] === 127);
R.stemButtons[4].input(1, 0x24, 0x7F, 0x95); fakeNow += 100;
R.stemButtons[4].input(1, 0x24, 0x00, 0x85);
check("deck 2 pad 4 mutes deck 2 vocals only", engine.getValue("[Channel2_Stem4]", "mute") === 1 && engine.getValue(V1, "mute") === 0);

// Other modes still wired
check("AUTO mode back to stock beat loops 1/2/4/8", L.beatloopButtons[1].key === "beatloop_1_toggle" && L.beatloopButtons[4].key === "beatloop_8_toggle" && R.beatloopButtons[3].midi[1] === 0x13);
check("manual loop buttons removed", L.loopIn === undefined && L.loopOut === undefined && L.LoopToggleButton === undefined && R.reLoopStop === undefined);
check("stem pads on MANUAL notes 0x21-0x24", L.stemButtons[1].midi[1] === 0x21 && R.stemButtons[4].midi[1] === 0x24 && R.stemButtons[4].midi[0] === 0x95);
check("hotcue pads untouched", L.hotcueButtons.length === 5);

// Phrase counter
check("counter: skin not active at init -> one 2 s one-shot retry", timers.length === 1 && timers[0].oneShot === true && timers[0].ms === 2000);
timers[0].fn(); timers[1].fn(); timers[2].fn(); timers[3].fn();   // skin still not active
check("counter: after 4 quick retries it keeps checking once a minute", timers.length === 5 && timers[4].ms === 60000 && timers[4].oneShot);
var KB1 = "brake_out_deck1", KB2 = "brake_out_deck2";
function keyConns(item) { return (conns[k("[PhraseCounter]", item)] || []).length; }
check("brake keys: not connected before the skin is up", keyConns(KB1) === 0 && keyConns(KB2) === 0);
values[k("[PhraseCounter]", "enabled")] = 1;   // user switches to LateNightPhrase mid-session
timers[4].fn();
check("counter: starts a 40 ms repeating timer once the skin is active", timers.length === 6 && timers[5].ms === 40 && !timers[5].oneShot);
check("brake keys: connected once per deck when the skin comes up", keyConns(KB1) === 1 && keyConns(KB2) === 1);
var tick = timers[5].fn;

// Deck 1: 120 BPM at 44.1 kHz -> 44100 interleaved samples per beat.
// Grid beats sit at 22050 + n*44100; the cue is slightly off-grid near beat n=2.
var C1 = "[Channel1]", spb = 44100, total = 44100 * 2 * 240, anchor = 22050 + 2 * spb;
values[k(C1, "track_loaded")] = 1; values[k(C1, "track_samples")] = total;
values[k(C1, "track_samplerate")] = 44100; values[k(C1, "local_bpm")] = 120;
values[k(C1, "cue_point")] = anchor + 900;     // user pressed CUE ~10 ms late
function at(beats) { values[k(C1, "playposition")] = (anchor + beats * spb) / total; values[k(C1, "beat_closest")] = 22050 + Math.round((anchor + beats * spb - 22050) / spb) * spb; tick(); }
function shown(d) { return [engine.getValue("[PhraseCounter]", "deck" + d + "_phrase"), engine.getValue("[PhraseCounter]", "deck" + d + "_bar"), engine.getValue("[PhraseCounter]", "deck" + d + "_beat")].join("/"); }

at(0.1);  check("at the cue: phrase 1, bar 1, beat 1 (" + shown(1) + ")", shown(1) === "1/1/1");
at(3.9);  check("end of bar 1: beat 4 (" + shown(1) + ")", shown(1) === "1/1/4");
at(4.0);  check("exactly on the next downbeat: bar 2 beat 1 (" + shown(1) + ")", shown(1) === "1/2/1");
at(37.5); check("37.5 beats in: phrase 2, bar 2, beat 2 (" + shown(1) + ")", shown(1) === "2/2/2");
at(31.99);check("last beat of phrase 1: bar 8 beat 4 (" + shown(1) + ")", shown(1) === "1/8/4");
at(32.0); check("phrase 2 starts on beat 33 (" + shown(1) + ")", shown(1) === "2/1/1");
at(-0.5); check("half a beat before the cue counts in as phrase 0, bar 8, beat 4 (" + shown(1) + ")", shown(1) === "0/8/4");

values[k(C1, "cue_point")] = -1;               // no cue set: count from track start
values[k(C1, "playposition")] = (22050 + 5 * spb + 10) / total; values[k(C1, "beat_closest")] = 22050 + 5 * spb; tick();
check("no cue point: counts from the first grid beat at the track start (" + shown(1) + ")", shown(1) === "1/2/2");

check("deck 2 without a stem track shows zeros only if unloaded", (values[k("[Channel2]", "track_loaded")] ? true : shown(2) === "0/0/0"));
values[k("[Channel2]", "track_loaded")] = 1; values[k("[Channel2]", "track_samples")] = total; values[k("[Channel2]", "track_samplerate")] = 44100; values[k("[Channel2]", "local_bpm")] = 0; tick();
check("loaded track with no beat grid shows zeros", shown(2) === "0/0/0");
values[k(C1, "cue_point")] = anchor + 900;     // restore the cue for the next checks
at(37.5);
var sets = 0, origSet = engine.setValue;
engine.setValue = function(g, c, v) { if (g === "[PhraseCounter]") { sets++; } origSet(g, c, v); };
tick(); tick();
check("unchanged values are not re-sent (" + sets + " writes)", sets === 0);
at(38.5);
check("a beat change writes only what changed (" + sets + " writes)", sets === 1 && shown(1) === "2/2/3");
engine.setValue = origSet;
// Phrase Start (SAMPLER pad 3): deck 1 plays at 120 BPM (32-beat phrases), deck 2 is loaded and stopped
var PS = DJ2GO2Touch.PhraseStart, C2g = "[Channel2]";
values[k(C1, "bpm")] = 120; values[k(C1, "play")] = 1;
values[k(C2g, "track_loaded")] = 1; values[k(C2g, "local_bpm")] = 124; values[k(C2g, "play")] = 0; values[k(C2g, "quantize")] = 0;
at(20);                                         // phrase 1, bar 6
L.fxButtons[3].input(0, 0x33, 0x7F, 0x94); L.fxButtons[3].input(0, 0x33, 0x00, 0x84);
check("phrase start: pad 3 on the playing deck arms deck 2 for beat 32, both pad 3s lit", PS.armed && PS.armed.from === 1 && PS.armed.to === 2 && PS.armed.target === 32 && leds["94:33"] === 127 && leds["95:33"] === 127 && engine.getValue(C2g, "play") === 0);
var pst = timers[timers.length - 1];
check("phrase start: polls every 20 ms", pst.ms === 20 && !pst.oneShot);
at(31.85); PS.tick();
check("phrase start: 0.15 beat before the phrase, still waiting", engine.getValue(C2g, "play") === 0 && PS.armed);
at(31.92); PS.tick();
check("phrase start: a tenth of a beat early, deck 2 starts with quantize on (Mixxx aligns the beat)", engine.getValue(C2g, "play") === 1 && engine.getValue(C2g, "quantize") === 1);
check("phrase start: done -> disarmed, timer stopped, pad 3s dark", PS.armed === null && stopped.indexOf(PS.timer) === -1 && PS.timer === 0 && leds["94:33"] === 0 && leds["95:33"] === 0);
var qt = timers[timers.length - 1];
check("phrase start: quantize was off -> one-shot restore after 1 s", qt.ms === 1000 && qt.oneShot);
qt.fn();
check("phrase start: quantize back off afterwards", engine.getValue(C2g, "quantize") === 0);

values[k(C2g, "play")] = 0; values[k(C2g, "quantize")] = 1; var nt = timers.length;
at(40); R.fxButtons[3].input(1, 0x33, 0x7F, 0x95);
check("phrase start: pad 3 on the stopped deck works too (arms deck 2 for beat 64)", PS.armed && PS.armed.to === 2 && PS.armed.target === 64);
L.fxButtons[3].input(0, 0x33, 0x7F, 0x94);
check("phrase start: pressing pad 3 again (either deck) cancels", PS.armed === null && leds["94:33"] === 0 && engine.getValue(C2g, "play") === 0);
R.fxButtons[3].input(1, 0x33, 0x7F, 0x95);
values[k(C2g, "play")] = 1; PS.tick();
check("phrase start: starting deck 2 by hand disarms it", PS.armed === null);
values[k(C2g, "play")] = 0;
R.fxButtons[3].input(1, 0x33, 0x7F, 0x95);
values[k(C1, "play")] = 0; PS.tick();
check("phrase start: playing deck stopped -> disarmed, deck 2 not started", PS.armed === null && engine.getValue(C2g, "play") === 0);
R.fxButtons[3].input(1, 0x33, 0x7F, 0x95);
check("phrase start: both decks stopped -> pad does nothing", PS.armed === null);
values[k(C1, "play")] = 1; values[k(C2g, "play")] = 1; R.fxButtons[3].input(1, 0x33, 0x7F, 0x95);
check("phrase start: both decks playing -> pad does nothing", PS.armed === null);
values[k(C2g, "play")] = 0; values[k(C2g, "track_loaded")] = 0; L.fxButtons[3].input(0, 0x33, 0x7F, 0x94);
check("phrase start: nothing loaded on the other deck -> pad does nothing", PS.armed === null);
values[k(C2g, "track_loaded")] = 1;
at(64); L.fxButtons[3].input(0, 0x33, 0x7F, 0x94);
check("phrase start: pressed right on a downbeat waits for the next phrase (beat 96)", PS.armed && PS.armed.target === 96 && engine.getValue(C2g, "play") === 0);
L.fxButtons[3].input(0, 0x33, 0x7F, 0x94);
check("phrase start: quantize already on -> no restore timer queued", timers.slice(nt).every(function(t) { return t.ms !== 1000; }));
values[k(C1, "local_bpm")] = 0; L.fxButtons[3].input(0, 0x33, 0x7F, 0x94);
check("phrase start (playing deck has no grid): deck 2 starts at once", engine.getValue(C2g, "play") === 1 && PS.armed === null);
values[k(C1, "local_bpm")] = 120; values[k(C2g, "play")] = 0; values[k(C2g, "local_bpm")] = 0;
at(92); L.fxButtons[3].input(0, 0x33, 0x7F, 0x94);
at(95.95); PS.tick();
check("phrase start (incoming has no grid): no early fire, nothing for quantize to align", engine.getValue(C2g, "play") === 0 && PS.armed);
at(96.01); PS.tick();
check("phrase start (incoming has no grid): starts on the first poll after the downbeat", engine.getValue(C2g, "play") === 1 && PS.armed === null);
values[k(C2g, "play")] = 0; values[k(C2g, "local_bpm")] = 0; values[k(C2g, "track_loaded")] = 0;
values[k(C1, "play")] = 1;
// Deck 2 playing, deck 1 stopped: deck 1 is the one armed
values[k(C1, "play")] = 0; values[k(C1, "track_loaded")] = 1; values[k(C2g, "play")] = 1; values[k(C2g, "track_loaded")] = 1;
R.fxButtons[3].input(1, 0x33, 0x7F, 0x95);
check("phrase start: deck 2 playing -> deck 1 is armed (deck 2 has no grid here, so deck 1 starts at once)", engine.getValue(C1, "play") === 1 && PS.armed === null);
values[k(C2g, "play")] = 0; values[k(C1, "play")] = 1;

// Brake Out on deck 1 (no pad any more; still callable): 120 BPM, 32-beat phrases
var BO = new DJ2GO2Touch.BrakeOut({midi: [0x94, 0x3F], deckGroup: "[Channel1]", deckNumber: 1});
values[k(C1, "play")] = 1; brakes = [];
at(20); BO.input(0, 0x3F, 0x7F, 0x94); BO.input(0, 0x3F, 0x00, 0x84);
check("brake out: press arms it, pad 2 lit, no brake yet", BO.state === "armed" && leds["94:3f"] === 127 && brakes.length === 0);
at(29.5); BO.tick();
check("brake out: 2.5 beats out, still waiting", brakes.length === 0 && engine.getValue(C1, "play") === 1);
at(30.0); BO.tick();
var f2 = DJ2GO2Touch.brakeFactor(1000), reach = DJ2GO2Touch.brakeLookup(1, 1000, 2); // a 2-beat brake's travel
var waited2 = brakes.length === 0;
at(32 - reach / 500); BO.tick();                          // the travel left (500 ms a beat) = the brake's
check("brake out: still waiting 2 beats out; brakes deck 1 over 1000 ms (factor " + f2.toFixed(1) + ") where its " + reach.toFixed(0) + " ms of travel ends on the phrase", waited2 && brakes.length === 1 && brakes[0].deck === 1 && brakes[0].on === true && Math.abs(brakes[0].factor - f2) < 1e-9 && f2 > 15 && f2 < 22 && BO.state === "braking");
BO.tick();
check("brake out: only one brake call", brakes.length === 1);
values[k(C1, "play")] = 0; BO.tick();                     // Mixxx stops the deck at the end of the brake
check("brake out: deck stopped -> done, pad 2 dark", !BO.state && leds["94:3f"] === 0);
values[k(C1, "play")] = 1; brakes = [];
at(63); BO.input(0, 0x3F, 0x7F, 0x94);
var fLate = DJ2GO2Touch.brakeFactorForTravel(500);       // 1 beat left at 120 BPM = 500 ms of travel
check("brake out (late press, 1 beat left): brakes at once, a shorter brake that covers the 500 ms left", brakes.length === 1 && Math.abs(brakes[0].factor - fLate) < 1e-9 && fLate > f2 && DJ2GO2Touch.brakeLookup(0, fLate, 1) < 1000);
BO.input(0, 0x3F, 0x7F, 0x94);
check("brake out: press during the brake cancels it (brake off), pad dark", brakes.length === 2 && brakes[1].on === false && !BO.state && leds["94:3f"] === 0);
at(70); BO.input(0, 0x3F, 0x7F, 0x94); fakeNow += 4400; BO.input(0, 0x3F, 0x7F, 0x94);
check("brake out: a second press 4.4 s later while armed is ignored (still armed, no brake)", brakes.length === 2 && BO.state === "armed");
fakeNow += 401; BO.input(0, 0x3F, 0x7F, 0x94);
check("brake out: presses 401 ms apart are not a double-tap (still armed)", brakes.length === 2 && BO.state === "armed");
fakeNow += 400; BO.input(0, 0x3F, 0x7F, 0x94);
check("brake out: double-tap (two presses within 400 ms, boundary included) while armed cancels without braking", brakes.length === 2 && !BO.state);
fakeNow += 1000;
values[k(C1, "local_bpm")] = 0; BO.input(0, 0x3F, 0x7F, 0x94);
check("brake out (no grid): 1 s brake right away", brakes.length === 3 && Math.abs(brakes[2].factor - f2) < 1e-9);
values[k(C1, "play")] = 0; BO.tick(); values[k(C1, "local_bpm")] = 120;
check("brake factor table: monotonic and clamped (by stop time and by travel)", DJ2GO2Touch.brakeFactor(5000) === 1 && DJ2GO2Touch.brakeFactor(5) === 32000 && Math.abs(DJ2GO2Touch.brakeFactor(1923) - 3) < 1e-9 && DJ2GO2Touch.brakeFactor(700) > DJ2GO2Touch.brakeFactor(800) &&
    DJ2GO2Touch.brakeFactorForTravel(2000) === 1 && DJ2GO2Touch.brakeFactorForTravel(5) === 32000 && DJ2GO2Touch.brakeFactorForTravel(300) > DJ2GO2Touch.brakeFactorForTravel(400));

// Brake Out from the keyboard: ⌃Q / ⌃P set [PhraseCounter],brake_out_deck1/2
// (Mixxx writes the MIDI-scaled NoteOn value on press, 0 on release)
var BK = DJ2GO2Touch.BrakeKeys;
BK.connect();
check("brake keys: reconnecting doesn't double up", keyConns(KB1) === 1 && keyConns(KB2) === 1);
values[k(C1, "play")] = 1; brakes = []; at(20);
engine.setValue("[PhraseCounter]", KB1, 1 / 128);
check("brake keys: ⌃Q arms deck 1's Brake Out and resets the trigger to 0", BK.outs[1].state === "armed" && engine.getValue("[PhraseCounter]", KB1) === 0 && brakes.length === 0);
engine.setValue("[PhraseCounter]", KB1, 0);
check("brake keys: key release does nothing", BK.outs[1].state === "armed");
fakeNow += 4400; engine.setValue("[PhraseCounter]", KB1, 1 / 128); engine.setValue("[PhraseCounter]", KB1, 0);
check("brake keys: ⌃Q again 4.4 s later while armed is ignored (the live 2026-11-21 case)", BK.outs[1].state === "armed" && brakes.length === 0);
at(31); BK.outs[1].tick();
check("brake keys: deck 1 brakes a beat before the phrase (its brake's travel)", brakes.length === 1 && brakes[0].deck === 1 && brakes[0].on === true && BK.outs[1].state === "braking");
engine.setValue("[PhraseCounter]", KB1, 1 / 128);
check("brake keys: ⌃Q again mid-brake cancels it", brakes.length === 2 && brakes[1].on === false && !BK.outs[1].state);
engine.setValue("[PhraseCounter]", KB2, 1 / 128);
check("brake keys: ⌃P with deck 2 stopped does nothing, deck 1 untouched", !BK.outs[2].state && brakes.length === 2 && !BK.outs[1].state && engine.getValue("[PhraseCounter]", KB2) === 0);
values[k(C1, "play")] = 0;

// Smart Fade (crossfader). Stub: getParameter == getValue, so the stored crossfader is the 0..1 parameter.
var SF = DJ2GO2Touch.SmartFade, EQ1 = "[EqualizerRack1_[Channel1]_Effect1]", EQ2 = "[EqualizerRack1_[Channel2]_Effect1]", C2 = "[Channel2]";
function xf(v) { engine.setValue("[Master]", "crossfader", v > 64 ? (v - 1) / 126 : v / 128); } // Mixxx's 7-bit scaling
function lows() { return [engine.getValue(EQ1, "parameter1"), engine.getValue(EQ2, "parameter1")].map(function(v) { return Math.round(v * 100) / 100; }).join("/"); }
xf(127);
check("smart fade: one deck playing -> EQs untouched", lows() === "1/1");
xf(0);
values[k(C1, "bpm")] = 124; values[k(C2, "bpm")] = 124; values[k(C2, "file_bpm")] = 128;
engine.setValue(C1, "play", 1); engine.setValue(C2, "play", 1);
check("smart fade: both playing, fader at the left end -> EQs untouched (cueing)", lows() === "1/1" && !SF.active);
xf(32);
check("smart fade: quarter way -> incoming bass cut (" + lows() + ")", lows() === "1/0" && SF.active);
xf(64);
check("smart fade: centre -> bass crossing (" + lows() + ")", lows() === "0.5/0.5");
xf(96);
check("smart fade: three quarters -> outgoing bass cut (" + lows() + ")", lows() === "0/1");
check("smart fade: decks not beatmatched by sync flag but equal tempo -> glide planned 124 -> 128", SF.glide && SF.glide.from === 1 && SF.glide.endBpm === 128 && SF.glide.target > 126);
var gt = timers[timers.length - 1];
check("smart fade: glide runs on a 50 ms timer", gt.ms === 50 && !gt.oneShot && SF.glideTimer > 0);
gt.fn();
check("smart fade: glide steps 0.075 BPM per tick on both decks (no sync)", Math.abs(engine.getValue(C2, "bpm") - 124.075) < 1e-9 && Math.abs(engine.getValue(C1, "bpm") - 124.075) < 1e-9);
xf(127);
check("smart fade: right end -> EQs back to neutral, glide heads for 128", lows() === "1/1" && !SF.active && SF.glide.done && SF.glide.target === 128);
for (var n = 0; n < 80; n++) { gt.fn(); }
check("smart fade: glide settles on the incoming track's own tempo and stops", Math.abs(engine.getValue(C2, "bpm") - 128) < 0.01 && SF.glide === null && stopped.indexOf(SF.glideTimer) === -1 && SF.glideTimer === 0);

// Back from deck 2 to deck 1 with SYNC on both: only the incoming deck is set
engine.setValue(C1, "sync_enabled", 1); engine.setValue(C2, "sync_enabled", 1);
values[k(C1, "bpm")] = 128; values[k(C2, "bpm")] = 128; values[k(C1, "file_bpm")] = 125;
engine.setValue(EQ2, "parameter1", 0.8);                 // user trimmed deck 2's lows
xf(96);
check("smart fade: right-to-left blend keeps the user's low trim (" + lows() + ")", lows() === "0/0.8" && SF.glide.from === 2 && SF.glide.endBpm === 125);
gt = timers[timers.length - 1]; values[k(C2, "bpm")] = 999; gt.fn();
check("smart fade: with SYNC on both, glide writes the incoming deck only", engine.getValue(C2, "bpm") === 999 && engine.getValue(C1, "bpm") < 128);
values[k(C2, "bpm")] = 128;
engine.setValue(C2, "play", 0);                          // outgoing deck stopped mid-blend
check("smart fade: outgoing deck stops mid-blend -> EQs restored, glide finishes on deck 1's tempo", lows() === "1/0.8" && !SF.active && SF.glide.done && SF.glide.target === 125);
engine.setValue(C1, "play", 0);
check("smart fade: incoming deck stops too -> glide cancelled", SF.glide === null);

// Not beatmatched / too far / half time / disabled
values[k(C1, "bpm")] = 124; values[k(C2, "bpm")] = 120; values[k(C2, "file_bpm")] = 120;
engine.setValue(C1, "play", 1); engine.setValue(C2, "play", 1); xf(0); xf(30);
check("smart fade: decks 3% apart (not beatmatched) -> bass swap but no glide", SF.active && SF.glide === null && lows() === "1/0");
xf(0); values[k(C2, "bpm")] = 124; values[k(C2, "file_bpm")] = 140; xf(30);
check("smart fade: incoming native tempo 13% away -> no glide", SF.glide === null);
xf(0); values[k(C2, "bpm")] = 62; values[k(C2, "file_bpm")] = 64; xf(64);
check("smart fade: half-time incoming (62 shown, 64 native) -> glide 124 -> 128 in deck 1's octave", SF.glide && SF.glide.mult === 0.5 && SF.glide.endBpm === 128);
gt = timers[timers.length - 1]; gt.fn();
check("smart fade: half-time glide writes deck 2 in its own octave", Math.abs(engine.getValue(C2, "bpm") - 62.0375) < 1e-9);
L.fxButtons[4].input(0, 0x34, 0x7F, 0x94); L.fxButtons[4].input(0, 0x34, 0x00, 0x84);
check("pad 4: turns Smart Fade off, both pad 4s dark, EQs handed back, glide stopped", !SF.enabled && leds["94:34"] === 0 && leds["95:34"] === 0 && lows() === "1/0.8" && SF.glide === null);
xf(32); xf(96);
check("smart fade off: crossfader moves leave the EQs alone", lows() === "1/0.8" && !SF.active);
R.fxButtons[4].input(1, 0x34, 0x7F, 0x95);
check("pad 4 on deck 2 turns it back on (both lit) and takes over mid-fader", SF.enabled && leds["94:34"] === 127 && leds["95:34"] === 127 && SF.active);
xf(127); engine.setValue(C1, "play", 0); engine.setValue(C2, "play", 0);

// Knob modes (SAMPLER pad 2): Smart CFX -> Filter -> 3/4 Echo, per deck
var KM = L.knobMode, QE1 = "[QuickEffectRack1_[Channel1]]", EC1 = "[QuickEffectRack1_[Channel1]_Effect2]";
function slots(n) { var p = "[QuickEffectRack1_[Channel" + n + "]_Effect"; return [1, 2, 3].map(function(i) { return engine.getValue(p + i + "]", "enabled"); }).join(""); }
function kv(v) { return v > 63.5 ? (v - 1) / 126 : v / 128; } // components.Pot 7-bit scaling (64 = 0.5)
function knob(deck, v) { (deck === 1 ? L : R).preGain.input(deck - 1, 0x16, v, 0xB0 + deck - 1); }
function pad2(deck) { var D = deck === 1 ? L : R; D.fxButtons[2].input(deck - 1, 0x32, 0x7F, 0x94 + deck - 1); D.fxButtons[2].input(deck - 1, 0x32, 0x00, 0x84 + deck - 1); }
check("knob mode: init = Smart CFX on both decks, all three Smart CFX slots on", KM.name() === "smart" && R.knobMode.name() === "smart" && slots(1) === "111" && slots(2) === "111");
knob(1, 100);
check("smart CFX: knob drives super1 as before", Math.abs(engine.getValue(QE1, "super1") - kv(100)) < 1e-9);
pad2(1);
check("pad 2: deck 1 -> Filter, pad lit, echo + reverb slots off, filter on", KM.name() === "filter" && leds["94:32"] === 127 && slots(1) === "100");
check("pad 2: deck 2 untouched (still Smart CFX, pad dark)", R.knobMode.name() === "smart" && leds["95:32"] === 0 && slots(2) === "111");
knob(1, 20);
check("filter: knob still drives super1 (low-pass side)", Math.abs(engine.getValue(QE1, "super1") - kv(20)) < 1e-9);
var nT = timers.length;
pad2(1);
var blink = timers[nT];
check("pad 2: Filter -> 3/4 Echo: filter bypassed, reverb off, echo waits for the knob, echo time 3/4 beat", KM.name() === "echo" && slots(1) === "000" && engine.getValue(EC1, "parameter1") === 0.75);
check("echo mode: pad 2 blinks (250 ms repeating timer, lit first)", blink && blink.ms === 250 && !blink.oneShot && leds["94:32"] === 127);
blink.fn(); var b1 = leds["94:32"]; blink.fn();
check("echo mode: blink toggles the pad", b1 === 0 && leds["94:32"] === 127);
var sup = engine.getValue(QE1, "super1");
knob(1, 10);
check("echo mode: knob off-centre on entry is ignored until it passes the centre (pick-up)", !KM.echoOn && slots(1) === "000" && engine.getValue(QE1, "super1") === sup);
knob(1, 64);
check("echo mode: centre reached -> armed, still no echo", KM.armed && !KM.echoOn);
values[k(C1, "play")] = 1; values[k(C1, "local_bpm")] = 120; at(10.5);   // deck 1 playing on its grid
knob(1, 127);
check("echo mode: full turn right -> echo on, send 1, feedback 0.75, deck 1 lows down to 0.5 (-6 dB) (" + lows() + ")", KM.echoOn && engine.getValue(EC1, "enabled") === 1 && engine.getValue(EC1, "parameter4") === 1 && Math.abs(engine.getValue(EC1, "parameter2") - 0.75) < 1e-9 && lows() === "0.5/0.8");
check("echo mode: super1 untouched, only the echo slot on", engine.getValue(QE1, "super1") === sup && slots(1) === "010");
knob(1, 32);
var dL = (Math.abs(kv(32) - 0.5) - 0.05) / 0.45;
check("echo mode: left side builds too (send " + dL.toFixed(2) + ", feedback and lows follow)", Math.abs(engine.getValue(EC1, "parameter4") - dL) < 1e-9 && Math.abs(engine.getValue(EC1, "parameter2") - (0.4 + 0.35 * dL)) < 1e-9 && Math.abs(engine.getValue(EQ1, "parameter1") - (1 - 0.5 * dL)) < 1e-9);
knob(1, 127);
at(10.6); var nK = timers.length; knob(1, 64);
var kt = timers[nK];
check("echo mode: back to centre 0.6 beat past a beat -> send cut now, tail + lows wait for beat 11 (20 ms poll)", engine.getValue(EC1, "parameter4") === 0 && engine.getValue(EC1, "enabled") === 1 && KM.killAt === 11 && kt && kt.ms === 20 && lows() === "0.5/0.8");
at(10.9); kt.fn();
check("echo kill: 0.1 beat early, tail still ringing", engine.getValue(EC1, "enabled") === 1);
at(10.98); kt.fn();
check("echo kill: on the beat -> echo slot off (Mixxx clears the tail), deck 1 lows back to full, poll stopped (" + lows() + ")", engine.getValue(EC1, "enabled") === 0 && lows() === "1/0.8" && !KM.echoOn && KM.killTimer === 0 && stopped.indexOf(nK + 1) !== -1);
check("echo kill: still in echo mode, pad still blinking", KM.name() === "echo" && KM.blinkTimer > 0);
at(12.1); knob(1, 110); knob(1, 64);
check("echo mode: back to centre just after a beat (0.1) -> killed at once", engine.getValue(EC1, "enabled") === 0 && KM.killAt === null && lows() === "1/0.8");
at(13.5); knob(1, 110); nK = timers.length; knob(1, 64); knob(1, 100);
check("echo mode: knob out again before the beat cancels the kill and keeps building", engine.getValue(EC1, "enabled") === 1 && KM.killAt === null && stopped.indexOf(nK + 1) !== -1 && engine.getValue(EC1, "parameter4") > 0);
values[k(C1, "local_bpm")] = 0; knob(1, 64);
check("echo mode: no beat grid -> kill straight away", engine.getValue(EC1, "enabled") === 0 && lows() === "1/0.8");
values[k(C1, "local_bpm")] = 120;

// Echo dip on the outgoing deck + Smart Fade's bass swap multiply instead of fighting
values[k(C2, "play")] = 1; xf(0); at(14.5); knob(1, 127);
check("echo + smart fade: fader on deck 1, echo dips deck 1 only (" + lows() + ")", lows() === "0.5/0.8" && !SF.active);
xf(32);
check("echo + smart fade: quarter way -> deck 2 bass cut, deck 1 keeps its echo dip (" + lows() + ")", SF.active && lows() === "0.5/0");
xf(64);
check("echo + smart fade: centre -> both halves applied: deck 1 0.5 x 0.5, deck 2 0.8 x 0.5 (" + lows() + ")", lows() === "0.25/0.4");
at(15.1); knob(1, 64);
check("echo + smart fade: kill on the beat -> deck 1 back to the fade value only (" + lows() + ")", lows() === "0.5/0.4" && engine.getValue(EC1, "enabled") === 0);
xf(127);
check("echo + smart fade: fader at deck 2 -> both lows back to the user's levels (" + lows() + ")", lows() === "1/0.8" && !SF.active);
xf(0);

// Auto-cut: knob still off-centre when the next phrase starts -> track cut on that beat 1, echo tail rings on
values[k(C1, "pregain")] = 1.3;                                   // the user's gain on deck 1
at(29.0); nT = timers.length; knob(1, 127);
var wt = timers[nT];
check("auto-cut: echo engaged -> 20 ms phrase watch, cut target = phrase start at beat 32", wt && wt.ms === 20 && !wt.oneShot && KM.cutTarget === 32);
at(31.9); wt.fn();
check("auto-cut: 0.1 beat before the phrase -> still playing at the user's gain", engine.getValue(C1, "pregain") === 1.3 && KM.cutGain === null);
at(31.98); wt.fn();
check("auto-cut: phrase starts with the knob off-centre -> track cut (pregain 0), deck still running, echo still on", engine.getValue(C1, "pregain") === 0 && engine.getValue(C1, "play") === 1 && engine.getValue(EC1, "enabled") === 1 && KM.cutGain === 1.3);
at(32.5); wt.fn();
check("auto-cut: the cut holds while the tail rings", engine.getValue(C1, "pregain") === 0 && KM.cutGain === 1.3);
nT = timers.length; knob(1, 64);                                  // centre 0.5 past beat 32 -> kill on beat 33
var kt2 = timers[nT];
at(32.98); kt2.fn();
var rs = timers[timers.length - 1];
check("auto-cut: knob back to centre -> tail killed on the beat, deck stopped, watch stopped, gain back after 150 ms", engine.getValue(EC1, "enabled") === 0 && engine.getValue(C1, "play") === 0 && engine.getValue(C1, "pregain") === 0 && rs.ms === 150 && rs.oneShot && KM.cutTimer === 0);
rs.fn();
check("auto-cut: gain back to the user's 1.3 once stopped", engine.getValue(C1, "pregain") === 1.3 && KM.cutGain === null);

values[k(C1, "play")] = 1; at(62.0); nT = timers.length; knob(1, 127); wt = timers[nT];
at(62.1); knob(1, 64);                                            // just past a beat -> killed at once
at(63.98); wt.fn();
check("auto-cut: knob centred before the phrase -> no cut, watch stopped with the kill", engine.getValue(C1, "pregain") === 1.3 && KM.cutGain === null && KM.cutTimer === 0 && stopped.indexOf(nT + 1) !== -1);

at(94.5); nT = timers.length; knob(1, 127); wt = timers[nT];
at(95.6); nK = timers.length; knob(1, 64); var kt3 = timers[nK];  // kill pending for beat 96 = the phrase start
at(95.98); wt.fn(); kt3.fn();
check("auto-cut: knob centred, kill pending on the phrase -> no cut, just the kill", engine.getValue(C1, "pregain") === 1.3 && KM.cutGain === null && engine.getValue(EC1, "enabled") === 0 && engine.getValue(C1, "play") === 1);

at(125.0); nT = timers.length; knob(1, 127); wt = timers[nT];
at(127.98); wt.fn();
check("auto-cut: cut again on the next phrase (128)", engine.getValue(C1, "pregain") === 0 && KM.cutGain === 1.3);
values[k(C1, "play")] = 0; nT = timers.length; wt.fn();
var rs2 = timers[nT];
check("auto-cut: you stop the cut deck -> gain back 150 ms later, echo left alone (knob still turned)", rs2 && rs2.ms === 150 && KM.cutTimer === 0 && engine.getValue(EC1, "enabled") === 1 && engine.getValue(C1, "pregain") === 0);
rs2.fn(); knob(1, 64);                                            // deck stopped -> kill at once
check("auto-cut: gain back, then centre kills the echo without touching the stopped deck", engine.getValue(C1, "pregain") === 1.3 && engine.getValue(EC1, "enabled") === 0 && engine.getValue(C1, "play") === 0);

values[k(C1, "play")] = 1; values[k(C1, "local_bpm")] = 0; nT = timers.length; knob(1, 127); wt = timers[nT];
wt.fn(); wt.fn();
check("auto-cut: no beat grid -> never cuts", engine.getValue(C1, "pregain") === 1.3 && KM.cutGain === null);
knob(1, 64); values[k(C1, "local_bpm")] = 120;
check("auto-cut: no beat grid -> centre still kills the echo at once", engine.getValue(EC1, "enabled") === 0 && KM.cutTimer === 0);

// Echo -> Smart CFX: tail killed, lows back, links re-synced to the knob
at(16.5); knob(1, 127);
nT = timers.length; var nSt = stCalls.length; pad2(1);
var rt = timers[nT], st = stCalls.slice(nSt);
check("pad 2: Echo -> Smart CFX kills the echo and restores the lows (" + lows() + ")", KM.name() === "smart" && !KM.echoOn && lows() === "1/0.8");
check("Smart CFX re-sync: slots off, echo time/feedback back to the preset, super1 = knob (1)", slots(1) === "000" && engine.getValue(EC1, "parameter1") === 0.75 && engine.getValue(EC1, "parameter2") === 0.55 && Math.abs(engine.getValue(QE1, "super1") - 1) < 1e-9);
check("Smart CFX re-sync: 50 ms one-shot, pad dark, blink stopped", rt && rt.ms === 50 && rt.oneShot && leds["94:32"] === 0 && KM.blinkTimer === 0 && stopped.indexOf(blink === undefined ? -1 : timers.indexOf(blink) + 1) !== -1);
check("Smart CFX re-sync: script soft takeover on super1 is off for the write (old value " + (st[0] && st[0].value.toFixed(2)) + ") and back on after it (knob value)", st.length === 2 && st[0].key === QE1 + ",super1" && st[0].on === false && st[1].on === true && Math.abs(st[1].value - 1) < 1e-9 && Math.abs(st[0].value - 1) > 0.1);
rt.fn();
check("Smart CFX re-sync: slots back on", slots(1) === "111");
knob(1, 70);
check("Smart CFX: knob drives super1 again", Math.abs(engine.getValue(QE1, "super1") - kv(70)) < 1e-9);

// Deck 2 left in echo mode with the echo running when the mapping shuts down
pad2(2); pad2(2); knob(2, 64); knob(2, 127);
check("deck 2: echo mode is per deck (deck 2 echoing, deck 1 Smart CFX)", R.knobMode.name() === "echo" && R.knobMode.echoOn && KM.name() === "smart" && lows() === "1/0.4");
values[k(C1, "play")] = 0; values[k(C2, "play")] = 0;
DJ2GO2Touch.shutdown();
check("shutdown stops the counter timer", stopped.indexOf(DJ2GO2Touch.counterTimer) !== -1);
check("shutdown: brake keys disconnected", keyConns(KB1) === 0 && keyConns(KB2) === 0);
check("shutdown: deck 2 echo killed, lows restored, Smart CFX slots on, blink stopped", !R.knobMode.echoOn && lows() === "1/0.8" && slots(2) === "111" && R.knobMode.blinkTimer === 0);

print(fails === 0 ? "ALL TESTS PASSED" : fails + " TEST(S) FAILED");
