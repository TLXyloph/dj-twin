"""Offline check of smart_fade_check's restore decisions. Run: .venv/bin/python -I tests/smoke/test_iac_smoke_logic.py"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "scripts"))
import iac_smoke as S  # noqa: E402


class FakeBus:
    """Mixxx stand-in. script: one behaviour per pad-4 press:
    ("apply", delay) toggle and reply after delay; ("silent",) toggle, no reply;
    ("skip",) nothing; ("echo",) reply with the unchanged state; ("raise",) KeyboardInterrupt."""

    def __init__(self, state, script, initial_reply=True):
        self.state, self.script, self.clock, self.taps = state, list(script), 1.0, 0
        self.msgs = [(0.5, state)] if initial_reply else []
        self.pending = []

    def mark(self):
        return self.clock

    def sleep(self, seconds):
        self.clock += seconds
        due = [p for p in self.pending if p[0] <= self.clock]
        self.pending = [p for p in self.pending if p[0] > self.clock]
        self.msgs += due

    def last_led(self, since):
        vals = [v for t, v in self.msgs if t >= since]
        return vals[-1] if vals else None

    def send(self, msg):
        if msg != S.PAD4_PRESS:
            return
        self.taps += 1
        kind = self.script.pop(0) if self.script else ("apply", 0.05)
        if kind[0] == "raise":
            raise KeyboardInterrupt
        if kind[0] in ("apply", "silent"):
            self.state ^= 127
        if kind[0] == "apply":
            self.pending.append((self.clock + kind[1], self.state))
        elif kind[0] == "echo":
            self.pending.append((self.clock + 0.05, self.state))


def run(state, script, **kw):
    bus = FakeBus(state, script, **kw)
    try:
        ok, text = S.smart_fade_check(bus)
    except KeyboardInterrupt:
        ok, text = None, "interrupted"
    return bus, ok, text


def check(name, cond):
    print(("ok   " if cond else "FAIL ") + name)
    return cond


results = []
for start in (127, 0):
    b, ok, _ = run(start, [])
    results.append(check(f"normal from {start}: pass, 2 taps, state kept", ok and b.taps == 2 and b.state == start))
b, ok, _ = run(127, [("apply", 0.05), ("apply", 0.5)])
results.append(check("tap 2 reply late (0.5 s): pass, no extra tap", ok and b.taps == 2 and b.state == 127))
b, ok, t = run(127, [("apply", 0.05), ("echo",)])
results.append(check("tap 2 not applied (LED unchanged): fail, restored", ok is False and b.taps == 3 and b.state == 127))
b, ok, t = run(127, [("apply", 0.05), ("skip",)])
results.append(check("tap 2 no reply: inconclusive, no more taps", ok is False and "inconclusive" in t and b.taps == 2))
b, ok, t = run(127, [("silent",)])
results.append(check("tap 1 no reply: inconclusive, no more taps", ok is False and "inconclusive" in t and b.taps == 1))
b, ok, t = run(127, [], initial_reply=False)
results.append(check("no initial LED: inconclusive, zero taps", ok is False and "inconclusive" in t and b.taps == 0))
b, ok, t = run(127, [("apply", 0.05), ("raise",)])
results.append(check("interrupt between taps: restored", ok is None and b.state == 127 and b.taps == 3))
print("ALL OK" if all(results) else "FAILURES")
sys.exit(0 if all(results) else 1)
