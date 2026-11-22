// Mixxx 2.6's engine.brake() for the mapping tests, after
// ControllerScriptInterfaceLegacy::brake() and scratchProcess()
// (src/controllers/scripting/legacy/controllerscriptinterfacelegacy.cpp) and
// src/util/alphabetafilter.h:
//   - brake() sets scratch2 to the deck's rate and starts a 1 ms timer with an
//     alpha-beta filter: alpha 1/512, beta (1/512)/1024 x the factor, where a
//     factor above 1 is first scaled to 1 + (factor - 1) / 10;
//   - every tick the filter observes rampTo (0.01) x m_rampFactor. That is 0
//     until the deck's jog is first touched in that engine (scratchEnable sets
//     it), 0.001 after;
//   - scratch2 (the deck's playback rate) follows the filter's predicted rate,
//     and the deck stops on the first tick where that rate falls below rampTo.
// Times assume Mixxx gets the 1 ms timer it asks for.
// Usage: load(TESTS + "/brake_sim.js"); new BrakeSim(factor, rate, rampFactor).

var BrakeSim = function(factor, rate, rampFactor) {
    var scaled = factor > 1 ? (factor - 1) / 10 + 1 : factor;
    this.alpha = 1 / 512;
    this.beta = (1 / 512) / 1024 * scaled;
    this.dt = 0.001;
    this.x = 0;
    this.v = rate;
    this.rate = rate;   // scratch2: what the deck plays at until the next tick
    this.rampTo = 0.01;
    this.observed = this.rampTo * (rampFactor || 0);
    this.stopped = false;
};

// One 1 ms timer tick (scratchProcess). Returns false once the deck stopped.
BrakeSim.prototype.tick = function() {
    var predicted = this.x + this.v * this.dt;
    var residual = this.observed - predicted;
    this.x = predicted + residual * this.alpha - this.observed;
    this.v += residual * this.beta / this.dt;
    if (this.v < this.rampTo) {
        this.rate = 0;
        this.stopped = true;
    } else {
        this.rate = this.v;
    }
    return !this.stopped;
};

// A whole brake from full speed (rate 1): the time to stop, and the distance
// covered in ms of full-speed playback (the integral of the rate over time).
BrakeSim.run = function(factor, rampFactor) {
    var b = new BrakeSim(factor, 1, rampFactor), ms = 0, travel = 0;
    do {
        travel += b.rate; // the deck plays this ms at scratch2...
        ms++;
    } while (b.tick());   // ...then the timer fires
    return {stopMs: ms, travelMs: travel};
};
