#!/usr/bin/env bash
# Build a binary package from an upstream repository with debian/ metadata.
# Writes a <slug>.meta.json alongside the .deb files so publish/discard steps
# can map every produced .deb back to its exact upstream repository URL and arch.
#
# Usage: build-deb.sh <upstream-url> <output-dir> [log-file] [ref-spec] [arch]
set -euo pipefail

if [[ $# -lt 2 || $# -gt 5 ]]; then
  echo "Usage: build-deb.sh <upstream-url> <output-dir> [log-file] [ref-spec] [arch]" >&2
  exit 1
fi

upstream_url="$1"
output_dir="$2"
log_file="${3:-}"
ref_spec="${4:-}"
arch_suffix="${5:-${TARGET_ARCH:-$(dpkg --print-architecture 2>/dev/null || echo amd64)}}"
source_label="${SOURCE_LABEL:-packages-dash}"

if [[ -n "$log_file" ]]; then
  mkdir -p "$(dirname -- "$log_file")"
  resolve_file="$(mktemp)"
  export resolve_file
  {
    printf '%s build log\n' "$source_label"
    printf 'upstream : %s\n' "$upstream_url"
    printf 'request  : %s\n' "${ref_spec:-(default branch)}"
    printf 'arch     : %s\n' "$arch_suffix"
    if [[ -n "${BATCH_ID:-}" ]]; then
      printf 'batch    : %s\n' "$BATCH_ID"
    fi
    printf 'started  : %s\n' "$(date -u '+%Y-%m-%d %H:%M:%S UTC')"
    printf 'host     : %s\n' "$(uname -srm 2>/dev/null || printf 'unknown')"
    printf 'runner   : %s\n' "${RUNNER_OS:-local}${RUNNER_ARCH:+/${RUNNER_ARCH}}"
    printf 'commit   : %s\n' "${GITHUB_SHA:-unknown}"
    printf 'run      : %s\n' "${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-zitzhen/packages-dash}/actions/runs/${GITHUB_RUN_ID:-0}"
    printf '%s\n' '--------------------------------------------------------------------------'
  } >"$log_file"

  set +e
  bash "${BASH_SOURCE[0]}" "$upstream_url" "$output_dir" "" "$ref_spec" "$arch_suffix" 2>&1 \
    | tee -a "$log_file"
  status="${PIPESTATUS[0]}"
  set -e

  {
    printf '%s\n' '--------------------------------------------------------------------------'
    if [[ -s "$resolve_file" ]]; then
      sed 's/^upstream : /source   : /' "$resolve_file"
    fi
    printf 'finished : %s\n' "$(date -u '+%Y-%m-%d %H:%M:%S UTC')"
    printf 'exit     : %s\n' "$status"
  } >>"$log_file"
  rm -f "$resolve_file"
  exit "$status"
fi

work_dir=""
resolve_file="${resolve_file:-}"

cleanup() {
  if [[ -n "${work_dir:-}" ]]; then
    rm -rf "$work_dir"
  fi
  return 0
}
trap cleanup EXIT

build() {
  if [[ ! "$upstream_url" =~ ^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/?$ ]]; then
    echo "Error: invalid upstream URL: $upstream_url" >&2
    return 1
  fi

  clean_path="$(printf '%s' "$PATH" | tr ':' '\n' | grep -v '\.cargo/bin' | paste -sd: -)"
  if [[ -n "$clean_path" ]]; then
    PATH="$clean_path"
    export PATH
  fi
  unset RUSTUP_HOME RUSTUP_TOOLCHAIN CARGO_HOME RUSTC RUSTDOC RUSTFLAGS || true

  work_dir="$(mktemp -d)"
  source_dir="$work_dir/source"
  script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"

  clone_args=(--depth 1 --quiet)
  resolved_ref=""
  resolved_sha=""
  if [[ -n "$ref_spec" ]]; then
    resolution="$("$script_dir/resolve-upstream-ref.sh" "$upstream_url" "$ref_spec")"
    resolved_ref="${resolution%%$'\t'*}"
    resolved_sha="${resolution##*$'\t'}"
    if [[ -z "$resolved_ref" || -z "$resolved_sha" ]]; then
      echo "Error: could not resolve '$ref_spec' for $upstream_url" >&2
      return 1
    fi
    clone_args+=(--branch "$resolved_ref")
    echo "Building $ref_spec -> $resolved_ref ($resolved_sha)" >&2
  fi

  echo "Cloning $upstream_url" >&2
  if ! git clone "${clone_args[@]}" "$upstream_url" "$source_dir"; then
    echo "Error: failed to clone $upstream_url" >&2
    return 1
  fi

  checked_out="$(git -C "$source_dir" rev-parse HEAD 2>/dev/null || true)"
  if [[ -n "$resolved_sha" && -n "$checked_out" && "$checked_out" != "$resolved_sha" ]]; then
    case "$ref_spec" in
      tag=*) wanted_ref="refs/tags/${ref_spec#tag=}" ;;
      branch=*) wanted_ref="refs/heads/${ref_spec#branch=}" ;;
      *) wanted_ref="" ;;
    esac
    if [[ -n "$wanted_ref" ]] \
      && git -C "$source_dir" fetch --depth 1 --quiet origin "$wanted_ref" 2>/dev/null; then
      git -C "$source_dir" checkout --quiet --detach FETCH_HEAD
      checked_out="$(git -C "$source_dir" rev-parse HEAD)"
    fi
  fi

  if [[ -n "$resolved_sha" && -n "$checked_out" && "$checked_out" != "$resolved_sha" ]]; then
    echo "Warning: $upstream_url moved while resolving '$ref_spec'" >&2
    echo "         resolved $resolved_sha, built $checked_out" >&2
  fi
  resolved_sha="${checked_out:-unknown}"

  urgency="unknown"
  if [[ -f "$source_dir/debian/changelog" ]] && command -v dpkg-parsechangelog >/dev/null 2>&1; then
    urgency="$(dpkg-parsechangelog -l "$source_dir/debian/changelog" -S urgency 2>/dev/null || echo unknown)"
  fi

  if [[ -n "${resolve_file:-}" ]]; then
    printf 'ref      : %s\n' "${resolved_ref:-(default branch)}" > "$resolve_file"
    printf 'upstream : %s\n' "${resolved_sha:-unknown}" >> "$resolve_file"
    printf 'urgency  : %s\n' "$urgency" >> "$resolve_file"
  fi

  if [[ ! -d "$source_dir/debian" ]]; then
    echo "Error: $upstream_url has no debian/ directory; cannot build a .deb" >&2
    return 1
  fi

  echo "Refreshing package indexes" >&2
  sudo apt-get update -qq

  echo "Installing build dependencies for $upstream_url" >&2
  (
    cd "$source_dir"
    sudo mk-build-deps --install --remove \
      --tool='apt-get -y --no-install-recommends' debian/control
    echo "Running dpkg-buildpackage for $upstream_url" >&2
    dpkg-buildpackage -b -us -uc
  )

  mkdir -p "$output_dir"
  shopt -s nullglob
  local debs=("$work_dir"/*_"$arch_suffix".deb "$work_dir"/*_all.deb)
  shopt -u nullglob

  if (( ${#debs[@]} == 0 )); then
    echo "Error: no ${arch_suffix}/all .deb was produced from $upstream_url" >&2
    return 1
  fi

  cp "${debs[@]}" "$output_dir/"

  # Emit per-(upstream, arch) meta.json so discard-artifacts.sh can remove every
  # .deb produced by a stopped upstream across all architectures without filename
  # collisions when download-artifact merges multiple build jobs.
  local slug meta_file deb_json="[]" deb base pkg ver arch src_pkg
  slug="$("$script_dir/log-file-name.sh" "$upstream_url" "$arch_suffix")"
  slug="${slug%.log}"
  meta_file="$output_dir/${slug}.meta.json"

  for deb in "${debs[@]}"; do
    base="$(basename "$deb")"
    pkg="$(dpkg-deb -f "$deb" Package 2>/dev/null || true)"
    ver="$(dpkg-deb -f "$deb" Version 2>/dev/null || true)"
    arch="$(dpkg-deb -f "$deb" Architecture 2>/dev/null || true)"
    src_pkg="$(dpkg-deb -f "$deb" Source 2>/dev/null || printf '%s' "$pkg")"
    deb_json="$(jq -c --arg file "$base" --arg name "$pkg" --arg version "$ver" --arg arch "$arch" --arg source "$src_pkg" \
      '. + [{file: $file, package: $name, version: $version, arch: $arch, source: $source}]' <<<"$deb_json")"
    echo "Built $base" >&2
  done

  jq -n \
    --arg upstream "${upstream_url%/}" \
    --arg arch "$arch_suffix" \
    --arg ref "${resolved_ref:-}" \
    --arg commit "$resolved_sha" \
    --arg urgency "$urgency" \
    --argjson debs "$deb_json" \
    '{upstream: $upstream, arch: $arch, ref: $ref, commit: $commit, urgency: $urgency, debs: $debs}' \
    > "$meta_file"
}

build
exit $?
