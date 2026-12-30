#!/usr/bin/env bash
# Remove .deb artifacts produced by upstream repositories that were stopped
# mid-build, while keeping their build logs intact with a discard footer.
#
# Usage: discard-artifacts.sh <packages-dir> <discards-json-file> [logs-dir]
# Prints key=value lines suitable for $GITHUB_OUTPUT:
#   discarded_count=<count of discarded upstreams>
#   remaining_debs=<count of remaining .deb files>
set -euo pipefail

if [[ $# -lt 2 || $# -gt 3 ]]; then
  echo "Usage: discard-artifacts.sh <packages-dir> <discards-json-file> [logs-dir]" >&2
  exit 1
fi

packages_dir="$1"
discards_file="$2"
logs_dir="${3:-}"
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"

if [[ ! -d "$packages_dir" ]]; then
  echo "Error: packages directory not found: $packages_dir" >&2
  exit 1
fi
if [[ ! -f "$discards_file" ]]; then
  echo "Error: discards JSON file not found: $discards_file" >&2
  exit 1
fi
if ! command -v jq >/dev/null 2>&1; then
  echo "Error: jq is required" >&2
  exit 1
fi

declare -A discarded_upstreams=()

shopt -s nullglob
metas=("$packages_dir"/*.meta.json)
shopt -u nullglob

for meta in "${metas[@]}"; do
  upstream="$(jq -r '.upstream // empty' "$meta")"
  [[ -z "$upstream" ]] && continue
  upstream="${upstream%/}"
  meta_arch="$(jq -r '.arch // empty' "$meta")"

  match="$(jq -ce --arg u "$upstream" '
    (.discards // [])
    | map(select((.package_url | sub("/$"; "")) == $u))
    | .[0] // empty
  ' "$discards_file" 2>/dev/null || true)"

  if [[ -n "$match" ]]; then
    requested_by="$(jq -r '.requested_by // "unknown"' <<<"$match")"
    stop_ts="$(jq -r '.stop_requested_at // empty' <<<"$match")"
    if [[ "$stop_ts" =~ ^[0-9]+$ ]]; then
      stop_iso="$(date -u -d "@$stop_ts" '+%Y-%m-%d %H:%M:%S UTC' 2>/dev/null || printf '%s' "$stop_ts")"
    else
      stop_iso="${stop_ts:-unknown}"
    fi

    mapfile -t deb_files < <(jq -r '.debs[]?.file // empty' "$meta")
    for f in "${deb_files[@]}"; do
      [[ -z "$f" ]] && continue
      rm -f "$packages_dir/$f"
      echo "Discarded artifact $f (upstream: $upstream${meta_arch:+, arch: $meta_arch}, requested by @$requested_by)" >&2
    done
    rm -f "$meta"
    discarded_upstreams["$upstream"]=1

    if [[ -n "$logs_dir" && -d "$logs_dir" ]]; then
      if [[ -n "$meta_arch" ]]; then
        slug="$("$script_dir/log-file-name.sh" "$upstream" "$meta_arch")"
      else
        slug="$("$script_dir/log-file-name.sh" "$upstream")"
      fi
      if [[ -f "$logs_dir/$slug" ]]; then
        printf 'discarded: yes (requested by @%s at %s)\n' "$requested_by" "$stop_iso" >> "$logs_dir/$slug"
      fi
    fi
  fi
done

shopt -s nullglob
remaining=("$packages_dir"/*.deb)
shopt -u nullglob

printf 'discarded_count=%d\n' "${#discarded_upstreams[@]}"
printf 'remaining_debs=%d\n' "${#remaining[@]}"
