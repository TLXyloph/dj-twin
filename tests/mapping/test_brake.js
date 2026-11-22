// Brake Out (⌃Q / ⌃P) stops the deck on the next phrase's beat 1: the mapping's
// BrakeOut against Mixxx 2.6's brake filter (brake_sim.js), polled every 20 ms
// as in Mixxx. A 4th argument "verbose" prints the table and every stop:
//   jsc tests/mapping/test_brake.js -- SYS SRC TESTS verbose
var SYS = arguments[0], SRC = arguments[1], TESTS = arguments[2], VERBOSE = arguments[3] === "verbose";
load(TESTS + "/stubs.js");
load(TESTS + "/brake_sim.js");
loadBrain(SYS, SRC);

var G = "[Channel1]", PHRASE = 32, TOLERANCE = 0.05; // beats
var BPMS = [85, 120, 140];
// Beat (from the cue) at the press, all in the phrase that ends on beat 32: its
// start, the middle, around the trigger, and later than the trigger.
var PRESSES = [0.37, 8.1, 16, 24.55, 28.2, 30, 30.5, 30.9, 31.2, 31.5, 31.75, 31.9, 31.97];

// ---- The table is what Mixxx's filter does ------------------------------------
check("brake_sim: with m_rampFactor 0.001 it reproduces the previous table's stop times (independent derivation)",
    [[1, 2413], [3, 1967], [10, 1291], [32, 735], [90, 424], [300, 223]].every(function(row) {
        return BrakeSim.run(row[0], 0.001).stopMs === row[1];
    }));
var table = DJ2GO2Touch.brakeTable;
check("brake table: rows [factor, stopMs, travelMs] match the simulated filter (m_rampFactor 0)",
    table.length > 2 && table.every(function(row) {
        var r = BrakeSim.run(row[0], 0);
        return row.length === 3 && row[1] === r.stopMs && Math.abs(row[2] - r.travelMs) <= 0.05;
    }));
if (VERBOSE) {
    print("table [factor, stopMs, travelMs]:");
    table.forEach(function(row) { print("  " + JSON.stringify(row)); });
}

// ---- A deck playing at `bpm` (its track's own tempo `native`), pressed at a beat
function simulate(bpm, native, pressAt, rampFactor) {
    reloadMapping(SRC);
    var rate = bpm / native, spb = 44100 * 2 * 60 / native, total = spb * 1000; // interleaved samples per beat
    [["track_loaded", 1], ["track_samples", total], ["track_samplerate", 44100], ["local_bpm", native],
        ["bpm", bpm], ["cue_point", 0], ["beat_closest", 0], ["play", 1]].forEach(function(kv) {
        values[k(G, kv[0])] = kv[1];
    });
    var beat = pressAt, sim = null, calls = 0, factor = null, brakeMs = 0;
    var place = function() { values[k(G, "playposition")] = beat * spb / total; };
    engine.brake = function(deck, on, f) {
        if (on) {
            sim = new BrakeSim(f, rate, rampFactor);
            calls++;
            factor = f;
        } else {
            sim = null;
        }
    };
    place();
    var BO = new DJ2GO2Touch.BrakeOut({deckGroup: G, deckNumber: 1});
    BO.press();
    var poll = timers[BO.timer - 1].fn, target = BO.target;
    for (var ms = 1; ms < 60000 && values[k(G, "play")]; ms++) {
        fakeNow++;
        beat += (sim ? sim.rate : rate) * native / 60000; // this ms of playback
        place();
        if (sim) {
            brakeMs++;
            if (!sim.tick()) {
                values[k(G, "play")] = 0; // Mixxx stops the deck when the brake ends
            }
        }
        if (ms % DJ2GO2Touch.pollMs === 0 && BO.timer) {
            poll();
        }
    }
    return {target: target, stop: beat, err: beat - target, calls: calls, factor: factor, brakeMs: brakeMs,
        nominalMs: DJ2GO2Touch.brakeBeats * 60000 / bpm, toGo: target - pressAt};
}

function sweep(bpm, native, rampFactor) {
    var worst = 0, ok = true, early = true, late = true;
    PRESSES.forEach(function(p) {
        var r = simulate(bpm, native, p, rampFactor);
        worst = Math.max(worst, Math.abs(r.err));
        ok = ok && r.target === PHRASE && r.calls === 1 && Math.abs(r.err) <= TOLERANCE;
        // Pressed in time: the brake feels like brakeBeats beats. Later: shorter, still on the beat.
        if (r.brakeMs > 0 && r.toGo > 2) {
            early = early && Math.abs(r.brakeMs / r.nominalMs - 1) <= 0.05;
        } else {
            late = late && r.brakeMs < r.nominalMs * 1.05;
        }
        if (VERBOSE) {
            print("  " + bpm + " BPM (track " + native + ", m_rampFactor " + rampFactor + "): press " +
                p + " (" + r.toGo.toFixed(2) + " beats to go) -> factor " + r.factor.toFixed(2) + ", brake " +
                r.brakeMs + " ms, stops at beat " + r.stop.toFixed(3) + " (" + (r.err >= 0 ? "+" : "") + r.err.toFixed(3) + ")");
        }
    });
    return {ok: ok && early && late, worst: worst, early: early, late: late};
}

BPMS.forEach(function(bpm) {
    [0, 0.001].forEach(function(rf) {
        var s = sweep(bpm, bpm, rf);
        check("brake out at " + bpm + " BPM (m_rampFactor " + rf + "): every press stops on the next phrase's beat 1 within " +
            TOLERANCE + " beat (worst " + s.worst.toFixed(3) + "), one brake each, about " + DJ2GO2Touch.brakeBeats +
            " beats long when pressed in time, shorter when late", s.ok);
    });
});
// A pitched deck: a 90 BPM track played at 85 (rate 0.944).
var pitched = sweep(85, 90, 0);
check("brake out, 90 BPM track pitched to 85: stops within " + TOLERANCE + " beat (worst " + pitched.worst.toFixed(3) + ")",
    pitched.ok);

finish();
