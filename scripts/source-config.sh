#!/usr/bin/env bash
# Read per-source configuration from config/sources.json.
# Fails hard if the source id is unknown or any required field (especially gpgKeyId) is missing.
#
# Usage: source-config.sh <source-id> [config-file]
# Prints KEY=VALUE lines suitable for $GITHUB_ENV or eval.
set -euo pipefail

if [[ $# -lt 1 || $# -gt 2 ]]; then
  echo "Usage: source-config.sh <source-id> [config-file]" >&2
  exit 1
fi

source_id="$1"
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
config_file="${2:-$script_dir/../config/sources.json}"

if [[ ! -f "$config_file" ]]; then
  echo "Error: sources config not found: $config_file" >&2
  exit 1
fi

if ! command -v jq >/dev/null 2>&1; then
  echo "Error: jq is required" >&2
  exit 1
fi

entry="$(jq -ce --arg id "$source_id" '.sources[] | select(.id == $id)' "$config_file" 2>/dev/null || true)"
if [[ -z "$entry" ]]; then
  echo "Error: unknown source '$source_id' in $config_file" >&2
  exit 1
fi

require_field() {
  local field="$1"
  local val
  val="$(jq -r --arg f "$field" '.[$f] // empty' <<<"$entry")"
  if [[ -z "$val" ]]; then
    echo "Error: source '$source_id' is missing required field '$field'" >&2
    exit 1
  fi
  printf '%s' "$val"
}

label="$(require_field label)"
description="$(require_field description)"
origin="$(require_field origin)"
apt_url="$(require_field aptUrl)"
gpg_key_id="$(require_field gpgKeyId)"
source_repo="$(require_field sourceRepo)"
software_list_url="$(require_field softwareListUrl)"
log_repo="$(require_field logRepo)"
secret_prefix="$(require_field secretPrefix)"

if [[ ! "$gpg_key_id" =~ ^[0-9A-Fa-f]{40}$ ]]; then
  echo "Error: source '$source_id' has invalid 40-hex gpgKeyId: $gpg_key_id" >&2
  exit 1
fi

supported_arches="$(jq -r 'if (.supportedArches | type) == "array" and (.supportedArches | length) > 0 then (.supportedArches | join(" ")) else empty end' <<<"$entry")"
if [[ -z "$supported_arches" ]]; then
  echo "Error: source '$source_id' is missing required non-empty array 'supportedArches'" >&2
  exit 1
fi
for a in $supported_arches; do
  case "$a" in
    amd64|arm64) ;;
    *)
      echo "Error: source '$source_id' has unsupported architecture '$a'" >&2
      exit 1
      ;;
  esac
done

printf 'SOURCE_ID=%s\n' "$source_id"
printf 'SOURCE_LABEL=%s\n' "$label"
printf 'APT_ORIGIN=%s\n' "$origin"
printf 'APT_LABEL=%s\n' "$label"
printf 'APT_DESCRIPTION=%s\n' "$description"
printf 'APT_REPO_URL=%s\n' "$apt_url"
printf 'APT_GPG_KEY_ID=%s\n' "$gpg_key_id"
printf 'SOURCE_REPO=%s\n' "$source_repo"
printf 'SOFTWARE_LIST_URL=%s\n' "$software_list_url"
printf 'LOG_REPO=%s\n' "$log_repo"
printf 'SECRET_PREFIX=%s\n' "$secret_prefix"
printf 'SUPPORTED_ARCHES=%s\n' "$supported_arches"
