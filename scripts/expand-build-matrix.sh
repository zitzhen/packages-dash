#!/usr/bin/env bash
# Expand a JSON array of repository entries (from parse-software-list.sh or
# select-software.sh) into a GitHub Actions build matrix with per-architecture
# runner assignments.
#
# By default, every entry is built for amd64 on ubuntu-latest, and entries with
# "arm64": true also produce an arm64 build on ubuntu-26.04-arm (when arm64 is
# permitted by supported-arches).
#
# Optional per-repository overrides (arch-overrides-json, e.g.
# '{"https://github.com/a/b":["amd64","arm64"]}') allow packages-dash to trigger
# manual arm64 or single-arch builds while still enforcing supported-arches.
#
# Usage: expand-build-matrix.sh [packages-json] [arch-overrides-json] [supported-arches]
#   If packages-json is omitted or "-", reads the JSON array from stdin.
set -euo pipefail

if [[ $# -gt 3 ]]; then
  echo "Usage: expand-build-matrix.sh [packages-json] [arch-overrides-json] [supported-arches]" >&2
  exit 1
fi

if [[ $# -ge 1 && "$1" != "-" ]]; then
  input_json="$1"
else
  input_json="$(cat)"
fi

overrides_json="${2:-}"
supported_arches="${3:-amd64 arm64}"

python3 - "$input_json" "$overrides_json" "$supported_arches" <<'PY'
import json
import re
import sys

RUNNERS = {
    "amd64": "ubuntu-latest",
    "arm64": "ubuntu-26.04-arm",
}
CANONICAL_ORDER = ("amd64", "arm64")

entries = json.loads(sys.argv[1])
if not isinstance(entries, list):
    print("Error: expected a JSON array of package entries", file=sys.stderr)
    raise SystemExit(1)

raw_supported = [a for a in re.split(r"[\s,]+", sys.argv[3].strip()) if a]
if not raw_supported:
    raw_supported = ["amd64"]
supported = set()
for a in raw_supported:
    if a not in RUNNERS:
        print(f"Error: unsupported architecture in supported-arches: {a}", file=sys.stderr)
        raise SystemExit(1)
    supported.add(a)

def norm_url(u: str) -> str:
    u = u.strip().rstrip("/")
    if u.endswith(".git"):
        u = u[:-4]
    return u

overrides = {}
if sys.argv[2].strip():
    raw_overrides = json.loads(sys.argv[2])
    if not isinstance(raw_overrides, dict):
        print("Error: arch-overrides-json must be a JSON object", file=sys.stderr)
        raise SystemExit(1)
    for k, v in raw_overrides.items():
        if not isinstance(v, list) or not v:
            print(f"Error: arch override for {k} must be a non-empty array", file=sys.stderr)
            raise SystemExit(1)
        cleaned = set()
        for a in v:
            if not isinstance(a, str) or a not in RUNNERS:
                print(f"Error: unknown architecture '{a}' in override for {k}", file=sys.stderr)
                raise SystemExit(1)
            if a not in supported:
                print(f"Error: architecture '{a}' is not supported by this source (allowed: {sorted(supported)})", file=sys.stderr)
                raise SystemExit(1)
            cleaned.add(a)
        overrides[norm_url(k)] = [a for a in CANONICAL_ORDER if a in cleaned]

matrix = []
for item in entries:
    url = item["url"]
    ref = item.get("ref", "")
    key = norm_url(url)
    if key in overrides:
        arches = overrides[key]
    else:
        arches = ["amd64"]
        if item.get("arm64") is True and "arm64" in supported:
            arches.append("arm64")
    for arch in arches:
        matrix.append({
            "url": url,
            "ref": ref,
            "arch": arch,
            "runner": RUNNERS[arch],
        })

print(json.dumps(matrix, separators=(",", ":")))
print(f"Expanded {len(entries)} package(s) into {len(matrix)} build job(s)", file=sys.stderr)
PY
