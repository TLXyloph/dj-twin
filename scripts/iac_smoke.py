"""Smoke test for the virtual DJ2GO2 mapping over the macOS IAC bus (MIDI protocol v1).

Run with Mixxx open and the "IAC Driver Bus 1" controller enabled:
    .venv/bin/python -I scripts/iac_smoke.py [--owner] [--port "IAC Driver Bus 1"] [--wait SECONDS]

IAC echoes every message back to every listener, including ours. We send only on channels
4 and 6 (status nibble 4 and 6), so those exact messages are echoes. Mixxx sends only on
channels 7-14, so anything from Mixxx on channels 0, 1, 4, 5 or 15 that we did not send
is a failure.
"""
import argparse
import sys
import threading
import time

import rtmidi

REFRESH = (0x96, 0x00, 0x7F)
PAD4_PRESS = (0x94, 0x34, 0x7F)
PAD4_RELEASE = (0x84, 0x34, 0x00)
LED_STATUS, LED_NOTE = 0x9C, 0x34  # deck 1 pad 4 LED (Smart Fade)
GLOBAL_CC = 0xBE  # cc 3 = brain owner, cc 4 = protocol version
BAD_CHANNELS = {0, 1, 4, 5, 15}


class Bus:
    """The IAC port, with a thread-safe log of everything received."""

    def __init__(self, name):
        self.midi_in, self.midi_out = rtmidi.MidiIn(), rtmidi.MidiOut()
        for dev in (self.midi_in, self.midi_out):
            ports = dev.get_ports()
            match = [i for i, p in enumerate(ports) if p == name or p.startswith(name + " ")]
            if not match:
                raise LookupError(f'MIDI port "{name}" not found (have: {ports or "none"})')
            dev.open_port(match[0])
        self.midi_in.ignore_types(sysex=True, timing=True, active_sense=True)
        self.lock = threading.Lock()
        self.rx = []  # (time, tuple(message))
        self.sent = []  # tuple(message), for echo filtering
        self.midi_in.set_callback(self._on_message)

    def _on_message(self, event, _data):
        with self.lock:
            self.rx.append((time.monotonic(), tuple(event[0])))

    def send(self, msg):
        with self.lock:
            self.sent.append(msg)
        self.midi_out.send_message(list(msg))

    def mixxx_messages(self, since=0.0):
        """Received messages, with one echo removed per message we sent."""
        with self.lock:
            pending, out = list(self.sent), []
            for t, msg in self.rx:
                if t < since:
                    continue
                if msg in pending:
                    pending.remove(msg)
                else:
                    out.append(msg)
            return out

    def wait_for(self, pred, timeout, since=0.0):
        """Return the first Mixxx message matching pred within timeout, else None."""
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            for msg in self.mixxx_messages(since):
                if pred(msg):
                    return msg
            time.sleep(0.01)
        return None

    def latest(self, pred, since=0.0):
        found = [m for m in self.mixxx_messages(since) if pred(m)]
        return found[-1] if found else None

    def close(self):
        self.midi_in.cancel_callback()
        self.midi_in.close_port()
        self.midi_out.close_port()


def global_cc(cc):
    return lambda m: len(m) == 3 and m[0] == GLOBAL_CC and m[1] == cc


def led_pred(m):
    return len(m) == 3 and m[0] == LED_STATUS and m[1] == LED_NOTE


def tap_pad4(bus):
    bus.send(PAD4_PRESS)
    time.sleep(0.05)
    bus.send(PAD4_RELEASE)


def led_after_tap(bus, wait):
    """Tap pad 4 and return the LED value it produces (None if no LED message)."""
    t0 = time.monotonic()
    tap_pad4(bus)
    msg = bus.wait_for(led_pred, wait, since=t0)
    return msg[2] if msg else None


def report(ok, text):
    print(("PASS " if ok else "FAIL ") + text)
    return ok


def run_checks(bus, wait):
    results = []
    t0 = time.monotonic()
    bus.send(REFRESH)
    version = bus.wait_for(global_cc(4), wait, since=t0)
    results.append(report(bool(version) and version[2] == 1,
                          f"protocol version cc4 = {version[2] if version else '?'} (want 1)"))
    owner = bus.latest(global_cc(3), since=t0)
    results.append(report(bool(owner) and owner[2] == 2,
                          f"owner cc3 = {owner[2] if owner else '?'} (want 2, no board)"))

    # Smart Fade starts on (LED 127). Toggle off and back on; restore whatever we found.
    state = bus.latest(led_pred, since=t0)
    start = state[2] if state else 127
    first = led_after_tap(bus, wait)
    second = led_after_tap(bus, wait)
    want_first = 0 if start else 127
    ok = first == want_first and second == start
    if not ok and first is not None and second is None:
        # The second tap may have been lost; make sure we leave it as we found it.
        if first != start:
            led_after_tap(bus, wait)
    results.append(report(ok, f"pad 4 LED {start} -> {first} -> {second} (want {start} -> {want_first} -> {start})"))

    t1 = time.monotonic()
    time.sleep(2.0)
    stray = [m for m in bus.mixxx_messages(since=t1) if (m[0] & 0x0F) in BAD_CHANNELS]
    results.append(report(not stray, "no Mixxx messages on channels 0/1/4/5/15"
                          + (f" (got {[hex(b) for m in stray[:3] for b in m]})" if stray else "")))
    return all(results)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--owner", action="store_true", help="only print the brain owner")
    ap.add_argument("--port", default="IAC Driver Bus 1")
    ap.add_argument("--wait", type=float, default=1.0, help="seconds to wait for each reply")
    args = ap.parse_args()
    try:
        bus = Bus(args.port)
    except LookupError as e:
        print(e)
        return 2
    try:
        t0 = time.monotonic()
        bus.send(REFRESH)
        if bus.wait_for(lambda m: m[0] & 0xF0 in (0x90, 0xB0), args.wait, since=t0) is None:
            if args.owner:
                print("owner ?")
                return 0
            print("FAIL no reply from Mixxx (is it running with the IAC Driver Bus 1 controller enabled?)")
            return 1
        if args.owner:
            time.sleep(0.2)
            owner = bus.latest(global_cc(3), since=t0)
            print(f"owner {owner[2] if owner else '?'}")
            return 0
        return 0 if run_checks(bus, args.wait) else 1
    finally:
        bus.close()


if __name__ == "__main__":
    sys.exit(main())
