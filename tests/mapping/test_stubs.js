// Smoke test: stubs load the mapping and init() sends one sysex, no scratch.
var SYS = arguments[0], SRC = arguments[1];
load(arguments[2] + "/stubs.js");
loadBrain(SYS, SRC);
DJ2GO2Touch.init();
check("init sends exactly one sysex", sysex === 1);
check("init enables no scratch", scratch.length === 0);
finish();
