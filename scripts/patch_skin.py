"""Adds the missing [PhraseCounter] attributes (scripts/skin_attributes.txt) to a skin.xml.

Usage: python -I scripts/patch_skin.py SKIN_XML [--check]
--check prints the missing names and exits 1 if any, 0 if none; it writes nothing.
Otherwise it writes SKIN_XML.bak-<YYYYMMDD-HHMMSS>, then inserts each missing attribute
right after the last existing [PhraseCounter] attribute line, with its indentation.
"""
import datetime
import os
import re
import shutil
import sys

NAMES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "skin_attributes.txt")
LINE = re.compile(r'^(\s*)<attribute config_key="\[PhraseCounter\],([^"]+)"')


def wanted():
    with open(NAMES, encoding="utf-8") as f:
        return [l.strip().split(",", 1)[1] for l in f if l.strip()]


def main(argv):
    args = [a for a in argv if a != "--check"]
    check = len(args) != len(argv)
    if len(args) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    path = args[0]
    with open(path, encoding="utf-8", newline="") as f:
        text = f.read()
    lines = text.splitlines(True)
    have, last, indent = set(), None, ""
    for i, line in enumerate(lines):
        m = LINE.match(line)
        if m:
            have.add(m.group(2))
            last, indent = i, m.group(1)
    missing = [n for n in wanted() if n not in have]
    if check:
        for n in missing:
            print(n)
        return 1 if missing else 0
    if not missing:
        print("nothing to add")
        return 0
    if last is None:
        print("no [PhraseCounter] attribute to anchor on: " + path, file=sys.stderr)
        return 2
    eol = "\r\n" if lines[last].endswith("\r\n") else "\n"
    if not lines[last].endswith(("\n", "\r")):
        lines[last] += eol
    new = ['%s<attribute config_key="[PhraseCounter],%s">0</attribute>%s' % (indent, n, eol) for n in missing]
    lines[last + 1:last + 1] = new
    bak = "%s.bak-%s" % (path, datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))
    shutil.copy2(path, bak)
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write("".join(lines))
    print("added %d attributes (backup %s)" % (len(missing), bak))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
