#!/usr/bin/env python3
"""Reject growth of large exact duplicates and unapproved build/archive copies."""
import collections
import json
import pathlib
import re
import subprocess
import sys

def git(*args):
    return subprocess.check_output(["git", *args])

def tree(ref):
    entries = {}
    for record in git("ls-tree", "-r", "-z", ref).split(b"\0"):
        if not record:
            continue
        meta, path = record.split(b"\t", 1)
        mode, typ, sha = meta.decode().split()
        if typ == "blob":
            entries[path.decode("utf-8", "surrogateescape")] = sha
    return entries

def groups(entries):
    result = collections.defaultdict(set)
    for path, sha in entries.items():
        result[sha].add(path)
    return result

def main():
    base, head = sys.argv[1:3]
    old, new = tree(base), tree(head)
    previous, current = groups(old), groups(new)
    exc_path = pathlib.Path(".github/storage-exceptions.json")
    exceptions = json.loads(exc_path.read_text()) if exc_path.exists() else {}
    if not isinstance(exceptions, dict) or any(not isinstance(v, str) or not v.strip() for v in exceptions.values()):
        raise ValueError("Storage exceptions must be an object of exact paths and nonempty approval reasons")
    changed = {p for p, sha in new.items() if old.get(p) != sha}
    errors = set()
    sizes = {}
    def size(sha):
        if sha not in sizes:
            sizes[sha] = int(git("cat-file", "-s", sha))
        return sizes[sha]
    for sha, paths in current.items():
        old_paths = previous.get(sha, set())
        if len(paths) > max(1, len(old_paths)) and size(sha) >= 65536:
            for p in sorted(paths - old_paths):
                if p not in exceptions:
                    errors.add(f"Duplicate content growth: {p} ({size(sha)} bytes; {len(paths)} copies)")
    versioned = re.compile(r"(?:^|/)(?:legacy|archive|v\d+(?:\.\d+)*)(?:/.*\.html$|\.html$)|(?:^|/)(?:backup|snapshot|preview)[-_].*\.html$", re.I)
    for p in sorted(changed - old.keys()):
        if p in exceptions:
            continue
        if versioned.search(p):
            errors.add(f"New versioned/legacy HTML: {p}")
        if p.lower().endswith((".zip", ".7z", ".rar", ".tar", ".tgz", ".tar.gz")) and size(new[p]) >= 1048576:
            errors.add(f"New large archive: {p} ({size(new[p])} bytes)")
    for e in sorted(errors):
        print(e)
    print(f"Storage guard: {len(old)} -> {len(new)} tracked blobs; {len(errors)} violations")
    return bool(errors)

if __name__ == "__main__":
    sys.exit(main())
