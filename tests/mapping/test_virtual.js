// Virtual DJ2GO2 adapter (Numark_DJ2GO2_Touch_Virtual.js) and its XML.
// Inputs are gated until this engine owns the brain, so every input scenario
// brings the skin up first: the virtual then finds brain_owner 0 and claims 2.
var SYS = arguments[0], SRC = arguments[1]; load(arguments[2] + "/stubs.js");
loadBrain(SYS, SRC);

var PC = "[PhraseCounter]", G1 = "[Channel1]";
var O = function() { return DJ2GO2Touch.Owner; };
var V = function() { return DJ2GO2Touch.Virtual; };
var L = function() { return DJ2GO2Touch.leftDeck; };
var owner = function() { return engine.getValue(PC, "brain_owner"); };
var near = function(a, b) { return Math.abs(a - b) < 1e-9; };

// A fresh virtual engine: the shared scripts, then the adapter, then init()
// (the skin not up yet). `before` runs between the adapter and init(), where
// the feedback file would load.
function start(before) {
    reloadMapping(SRC);
    load(SRC + "/Numark_DJ2GO2_Touch_Virtual.js");
    if (before) { before(); }
    DJ2GO2Touch.init();
}
// The LateNightPhrase skin comes up; the pending retry finds it (R3).
function skinUp() {
    values[k(PC, "enabled")] = 1;
    timers[DJ2GO2Touch.retryTimer - 1].fn();
}
var channel = function(status) { return status & 0x0F; };
var outputOnly = function(status) { return channel(status) >= 7 && channel(status) <= 14; };

// ---- Lights, sysex, jog --------------------------------------------------------
start();
skinUp();
var ledKeys = Object.keys(leds);
check("leds remapped: play d1 -> 98:0, smart fade pad4 d2 -> 9d:34, nothing on 90/91/94/95/9f",
    O().id === 2 && O().active && leds["98:0"] !== undefined && leds["9d:34"] !== undefined &&
    ledKeys.every(function(key) { return !/^(90|91|94|95|9f):/.test(key); }) &&
    sent.length > 0 && sent.every(function(m) { return outputOnly(m.s); }));
check("no sysex", sysex === 0 && DJ2GO2Touch.ControllerStatusSysex === null);

L().wheelTouch(0, 0x06, 0x7F, 0x90, G1);
var want = [1, 720, 33 + 1 / 3, 1 / 8, 1 / 256];
check("jog 720", scratch.length === 1 && scratch[0].length === 5 &&
    want.every(function(v, i) { return scratch[0][i] === v; }));

// ---- 14-bit tempo fader ----------------------------------------------------------
// MSB 0x40, LSB 0x00 = 8192 of 0..16383. The components Pot scale is centre
// exact, like Mixxx's own 7-bit conversion ((v - 1) / (max - 1) above the
// middle, v / (max + 1) below), so 8192 is exactly 0.5 (rate 0) and one LSB
// above the middle is 1/16382. The fader is inverted (rate = 1 - position).
var tf = L().tempoFader;
tf.inputMSB(0, 0x09, 0x40, 0xB0, G1);
tf.inputLSB(0, 0x29, 0x00, 0xB0, G1);
var centre = engine.getParameter(G1, "rate");
tf.inputLSB(0, 0x29, 0x01, 0xB0, G1);
var step = centre - engine.getParameter(G1, "rate");
check("14-bit tempo", near(centre, 0.5) && near(step, 1 / 16382));

// ---- Mixer faders: Mixxx's 7-bit conversion, as the hardware's <normal/> -----------
V().crossfader(15, 0x08, 0x7F, 0xBF, "[Master]");
var xf = engine.getParameter("[Master]", "crossfader");
V().masterGain(15, 0x0A, 0x40, 0xBF, "[Master]");
V().headGain(15, 0x0C, 0x41, 0xBF, "[Master]");
check("mixer faders: crossfader / gain / headGain = midiToParam(value)",
    xf === 1 && engine.getParameter("[Master]", "gain") === 0.5 &&
    near(engine.getParameter("[Master]", "headGain"), 64 / 126) &&
    V().midiToParam(0) === 0 && V().midiToParam(63) === 63 / 128 && V().midiToParam(64) === 0.5 &&
    V().midiToParam(65) === 64 / 126 && V().midiToParam(127) === 1);

// ---- Passive: the board owns the brain -------------------------------------------
engine.setValue(PC, "brain_owner", 1);   // the board's engine writes 1: this virtual stands down
var snapshot = JSON.stringify(values), nSent = sent.length, nScratch = scratch.length;
L().playButton.input(0, 0x00, 0x7F, 0x90, G1);
L().stemButtons[1].input(4, 0x21, 0x7F, 0x94, "[Channel1_Stem1]");
V().crossfader(15, 0x08, 0x00, 0xBF, "[Master]");
L().wheelTouch(0, 0x06, 0x7F, 0x90, G1);
L().wheelTurn(0, 0x06, 0x01, 0xB0, G1);
tf.inputLSB(0, 0x29, 0x05, 0xB0, G1);
DJ2GO2Touch.browseEncoder.input(15, 0x00, 0x01, 0xBF, "[Library]");
var unchanged = !O().active && JSON.stringify(values) === snapshot && sent.length === nSent &&
    scratch.length === nScratch;
V().command(6, 0x01, 0x7F, 0x96);        // the twin's take-over
L().playButton.input(0, 0x00, 0x7F, 0x90, G1);
check("passive gates input", unchanged && owner() === 2 && O().active && !!engine.getValue(G1, "play"));

// ---- Refresh without Feedback (before Task 5): every deck light again -------------
leds = {}; sent = [];
V().command(6, 0x00, 0x00, 0x96);        // release of the refresh note: nothing
var quiet = sent.length === 0;
V().command(6, 0x00, 0x7F, 0x96);
check("refresh (0x96 0x00) resends every deck light; value 0 does nothing",
    quiet && ledKeys.every(function(key) { return leds[key] !== undefined; }) &&
    sent.every(function(m) { return outputOnly(m.s); }));

// ---- Feedback hooks (Task 5 defines DJ2GO2Touch.Feedback) ---------------------------
var fb = [];
start(function() {
    DJ2GO2Touch.Feedback = {
        start: function() { fb.push("start"); },
        stop: function() { fb.push("stop owner=" + owner()); },
        refresh: function() { fb.push("refresh"); },
    };
});
var started = fb.join() === "start";
var noSkinClaim = O().claim();
V().command(6, 0x01, 0x7F, 0x96);        // no skin: the take-over is ignored
var ignored = noSkinClaim === false && fb.length === 1 && !O().active && values[k(PC, "brain_owner")] === undefined;
skinUp();                                // unowned: claims 2 (onSkin, not a command)
engine.setValue(PC, "brain_owner", 1);
V().command(6, 0x01, 0x7F, 0x96);        // take-over: refresh
var tookOver = owner() === 2 && O().active && fb.length === 2;
var claimAgain = O().claim();
V().command(6, 0x00, 0x7F, 0x96);        // refresh
V().command(6, 0x00, 0x00, 0x96);        // its release: nothing
DJ2GO2Touch.shutdown();
check("feedback hooks: start after init; claim() false without skin, true with it; refresh on take-over and on refresh; stop first on shutdown",
    started && ignored && tookOver && claimAgain === true &&
    fb.join() === "start,refresh,refresh,stop owner=2" && owner() === 0);

// ---- Passive releases (R8): only for a press this engine accepted; take-over needs value > 0 ----
// The twin sends every pad, PFL and CUE Note Off on link-up. Push-type
// controls write 0 on release, so a stray one would cut the board's cue.
start(); skinUp();
engine.setValue(PC, "brain_owner", 1);   // passive, nothing held
values[k(G1, "cue_default")] = 1; values[k(G1, "pfl")] = 1;   // the board holds CUE; its headphone cue is on
engine.scratchEnable(1, 236, 33 + 1 / 3, 1 / 8, 1 / 256);    // the board's jog is touched
scratchOff = [];
L().cueButton.input(0, 0x01, 0x00, 0x80, G1);
L().pflButton.input(0, 0x1B, 0x00, 0x80, G1);
L().cueButton.input(0, 0x01, 0x00, 0x90, G1);   // Note On value 0 is a release too
L().wheelTouch(0, 0x06, 0x00, 0x80, G1);
var dropped = values[k(G1, "cue_default")] === 1 && values[k(G1, "pfl")] === 1 && scratchOff.length === 0;
values[k(G1, "cue_default")] = 0;
L().cueButton.input(0, 0x01, 0x7F, 0x90, G1);
check("passive, nothing held: CUE, PFL and jog releases are dropped (cue_default and pfl stay 1, no scratchDisable); a press too",
    dropped && values[k(G1, "cue_default")] === 0);

start(); skinUp();                       // the twin owns the brain
L().cueButton.input(0, 0x01, 0x7F, 0x90, G1);   // CUE held on the twin...
L().wheelTouch(0, 0x06, 0x7F, 0x90, G1);        // ...and its jog touched
var held = values[k(G1, "cue_default")] === true && scratching[1] === true;
engine.setValue(PC, "brain_owner", 1);   // the board takes over
var passive = !O().active;
scratchOff = [];
L().cueButton.input(0, 0x01, 0x00, 0x80, G1);
L().wheelTouch(0, 0x06, 0x00, 0x80, G1);
check("Review Focus 5: a CUE press and a jog touch accepted while owning are let go after the board takes over (cue_default released, scratchDisable(1))",
    held && passive && values[k(G1, "cue_default")] === false && scratchOff.indexOf(1) !== -1);
values[k(G1, "cue_default")] = 1;        // now the board holds CUE
L().cueButton.input(0, 0x01, 0x00, 0x80, G1);
check("a released key is forgotten: a second CUE release is dropped", values[k(G1, "cue_default")] === 1);

start(); skinUp();
engine.setValue(PC, "brain_owner", 1);   // passive
V().command(6, 0x01, 0, 0x96);           // the take-over note's release
check("take-over needs value > 0", owner() === 1 && !O().active);
start(); skinUp();                       // the twin owns the brain
L().wheelTouch(0, 0x06, 0x7F, 0x90, G1);
engine.setValue(PC, "brain_owner", 1);   // the board takes over
var nEnable = scratch.length;
scratchOff = [];
L().wheelTouch(0, 0x06, 0x00, 0x90, G1); // jog released as Note On, value 0
check("passive: jog Note On value 0 releases a touch accepted while owning (scratchDisable, no scratchEnable)",
    scratch.length === nEnable && scratchOff.indexOf(1) !== -1);

// ---- XML -------------------------------------------------------------------------------
function readXml(name) {
    var text = readFile(SRC + "/" + name), out = [], re = /<control>([\s\S]*?)<\/control>/g, m;
    var tag = function(body, t) {
        var r = new RegExp("<" + t + ">([^<]*)</" + t + ">").exec(body);
        return r ? r[1] : null;
    };
    while ((m = re.exec(text))) {
        var status = parseInt(tag(m[1], "status"), 16), midino = parseInt(tag(m[1], "midino"), 16);
        out.push({pair: status.toString(16) + ":" + midino.toString(16), status: status,
            group: tag(m[1], "group"), key: tag(m[1], "key"), script: m[1].indexOf("<script-binding/>") !== -1});
    }
    return {text: text, controls: out};
}
var hw = readXml("Numark_DJ2GO2_Touch_FX.midi.xml"), vx = readXml("Numark_DJ2GO2_Touch_Virtual.midi.xml");
var byPair = function(list) {
    var map = {};
    list.forEach(function(c) { map[c.pair] = c; });
    return map;
};
var hwMap = byPair(hw.controls), vMap = byPair(vx.controls);
// The exceptions: pair -> the virtual's key (the hardware pairs keep their group).
var changed = {
    "bf:8": "DJ2GO2Touch.Virtual.crossfader",
    "bf:a": "DJ2GO2Touch.Virtual.masterGain",
    "bf:c": "DJ2GO2Touch.Virtual.headGain",
    "b0:9": "DJ2GO2Touch.leftDeck.tempoFader.inputMSB",
    "b1:9": "DJ2GO2Touch.rightDeck.tempoFader.inputMSB",
};
var added = {
    "b0:29": "DJ2GO2Touch.leftDeck.tempoFader.inputLSB",
    "b1:29": "DJ2GO2Touch.rightDeck.tempoFader.inputLSB",
    "96:0": "DJ2GO2Touch.Virtual.command",
    "96:1": "DJ2GO2Touch.Virtual.command",
};
var extra = vx.controls.filter(function(c) { return !hwMap[c.pair]; }).map(function(c) { return c.pair; });
check("xml parity",
    hw.controls.length === 116 && vx.controls.length === hw.controls.length + 4 &&
    Object.keys(vMap).length === vx.controls.length &&
    hw.controls.every(function(c) {
        var v = vMap[c.pair];
        return v !== undefined && v.group === c.group && v.key === (changed[c.pair] || c.key);
    }) &&
    extra.sort().join() === Object.keys(added).sort().join() &&
    extra.every(function(p) { return vMap[p].key === added[p]; }) &&
    vx.controls.every(function(c) { return c.script; }));

var files = [], fre = /<file ([^>]*)\/>/g, fm;
while ((fm = fre.exec(vx.text))) { files.push(fm[1]); }
check("xml header: name, controller id, script files in load order",
    vx.text.indexOf("<name>Numark DJ2GO2 Touch (Virtual, IAC)</name>") !== -1 &&
    vx.text.indexOf('<controller id="DJ2GO2 Virtual">') !== -1 &&
    files.join("|") === [
        'filename="lodash.mixxx.js"',
        'filename="midi-components-0.0.js"',
        'functionprefix="DJ2GO2Touch" filename="Numark_DJ2GO2_Touch_FX_scripts.js"',
        'filename="Numark_DJ2GO2_Touch_FX_transitions.js"',
        'filename="Numark_DJ2GO2_Touch_FX_smartfade.js"',
        'filename="Numark_DJ2GO2_Touch_FX_knobmode.js"',
        'filename="Numark_DJ2GO2_Touch_FX_owner.js"',
        'filename="Numark_DJ2GO2_Touch_FX_commands.js"',
        'filename="Numark_DJ2GO2_Touch_Virtual.js"',
        'filename="Numark_DJ2GO2_Touch_Virtual_feedback.js"',
    ].join("|"));

// Review Focus 3: Mixxx reads its own IAC output back, so no input entry may
// sit on an output channel (7-14).
check("echo never matches input", vx.controls.length > 0 &&
    vx.controls.every(function(c) { return !outputOnly(c.status); }));

finish();
