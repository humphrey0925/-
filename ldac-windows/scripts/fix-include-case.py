"""Adds symlinks so that the WDK's inconsistently cased #includes resolve on Linux."""
import os
import re
import sys

INCLUDE = re.compile(rb'^\s*#\s*include\s*[<"]([^>"]+)[>"]', re.M)

headers = {}
for folder, _, names in os.walk(sys.argv[1]):
    for name in names:
        headers.setdefault(name.lower(), []).append((folder, name))

for folder, name in [h for group in headers.values() for h in group]:
    if not name.lower().endswith((".h", ".inl")):
        continue
    with open(os.path.join(folder, name), "rb") as f:
        text = f.read()
    for match in INCLUDE.findall(text):
        wanted = os.path.basename(match.decode("latin-1").replace("\\", "/"))
        for target_folder, actual in headers.get(wanted.lower(), []):
            link = os.path.join(target_folder, wanted)
            if wanted != actual and not os.path.lexists(link):
                os.symlink(actual, link)
