#!/usr/bin/env bash
# Automated shell tests for packages-dash CI scripts.
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "$0")/.." && pwd -P)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# --- 1. source-config.sh -----------------------------------------------------

zgs_out="$("$repo_root/scripts/source-config.sh" zgs)"
grep -qx 'APT_GPG_KEY_ID=00FEFC3098FD95D5D83183E9B7E28BD3F2E434EF' <<<"$zgs_out" \
  || fail "zgs must load its real GPG key id"
grep -qx 'LOG_REPO=zitzhen/ZGS-build-log' <<<"$zgs_out" \
  || fail "zgs log repo mismatch"

kss_out="$("$repo_root/scripts/source-config.sh" kss)"
grep -qx 'APT_LABEL=KzhenTo' <<<"$kss_out" \
  || fail "kss label must be KzhenTo (not zhento-Software-Source)"

# Missing gpgKeyId must fail hard (no fallback default)
cat > "$tmp/bad-sources.json" <<'JSON'
{
  "sources": [
    {
      "id": "broken",
      "label": "Broken",
      "description": "Broken",
      "origin": "ZIT Studio",
      "aptUrl": "https://apt.example.com",
      "sourceRepo": "zitzhen/broken",
      "softwareListUrl": "https://raw.githubusercontent.com/zitzhen/broken/main/Software.list",
      "logRepo": "zitzhen/broken-log",
      "secretPrefix": "BROKEN"
    }
  ]
}
JSON
if "$repo_root/scripts/source-config.sh" broken "$tmp/bad-sources.json" >/dev/null 2>&1; then
  fail "source-config.sh must fail when gpgKeyId is missing"
fi

# --- 2. discard-artifacts.sh: partial discard (including multi-binary) -------

pkg_dir="$tmp/pkgs1"
log_dir="$tmp/logs1"
mkdir -p "$pkg_dir" "$log_dir"

touch "$pkg_dir/calamares-a_1.0_amd64.deb"
touch "$pkg_dir/calamares-b_1.0_amd64.deb"
touch "$pkg_dir/patchsplit_1.5_amd64.deb"

cat > "$pkg_dir/zitzhen-calamares-settings-zhento.meta.json" <<'JSON'
{
  "upstream": "https://github.com/zitzhen/calamares-settings-zhento",
  "ref": "main",
  "commit": "aaa111",
  "urgency": "medium",
  "debs": [
    {"file": "calamares-a_1.0_amd64.deb", "package": "calamares-a"},
    {"file": "calamares-b_1.0_amd64.deb", "package": "calamares-b"}
  ]
}
JSON

cat > "$pkg_dir/zitzhen-patchsplit.meta.json" <<'JSON'
{
  "upstream": "https://github.com/zitzhen/patchsplit",
  "ref": "main",
  "commit": "bbb222",
  "urgency": "medium",
  "debs": [
    {"file": "patchsplit_1.5_amd64.deb", "package": "patchsplit"}
  ]
}
JSON

printf 'build ok\n' > "$log_dir/zitzhen-calamares-settings-zhento.log"
printf 'build ok\n' > "$log_dir/zitzhen-patchsplit.log"

cat > "$tmp/discards1.json" <<'JSON'
{
  "run_id": 12345,
  "discards": [
    {
      "package_url": "https://github.com/zitzhen/calamares-settings-zhento",
      "requested_by": "devuser",
      "stop_requested_at": 1797000000
    }
  ]
}
JSON

out1="$("$repo_root/scripts/discard-artifacts.sh" "$pkg_dir" "$tmp/discards1.json" "$log_dir" 2>/dev/null)"
grep -qx 'discarded_count=1' <<<"$out1" || fail "expected discarded_count=1, got: $out1"
grep -qx 'remaining_debs=1' <<<"$out1" || fail "expected remaining_debs=1, got: $out1"
[[ ! -f "$pkg_dir/calamares-a_1.0_amd64.deb" ]] || fail "calamares-a should be removed"
[[ ! -f "$pkg_dir/calamares-b_1.0_amd64.deb" ]] || fail "calamares-b should be removed"
[[ -f "$pkg_dir/patchsplit_1.5_amd64.deb" ]] || fail "patchsplit should remain"
grep -q '^discarded: yes (requested by @devuser at ' "$log_dir/zitzhen-calamares-settings-zhento.log" \
  || fail "discard footer missing from log"
if grep -q '^discarded:' "$log_dir/zitzhen-patchsplit.log"; then
  fail "kept package log must not have discard footer"
fi

# --- 3. discard-artifacts.sh: full discard (0 remaining .deb edge case) ------

pkg_dir2="$tmp/pkgs2"
log_dir2="$tmp/logs2"
mkdir -p "$pkg_dir2" "$log_dir2"
touch "$pkg_dir2/patchsplit_1.5_amd64.deb"
cp "$pkg_dir/zitzhen-patchsplit.meta.json" "$pkg_dir2/"
printf 'build ok\n' > "$log_dir2/zitzhen-patchsplit.log"

cat > "$tmp/discards2.json" <<'JSON'
{
  "run_id": 12346,
  "discards": [
    {
      "package_url": "https://github.com/zitzhen/patchsplit",
      "requested_by": "devuser",
      "stop_requested_at": 1797000100
    }
  ]
}
JSON

out2="$("$repo_root/scripts/discard-artifacts.sh" "$pkg_dir2" "$tmp/discards2.json" "$log_dir2" 2>/dev/null)"
grep -qx 'discarded_count=1' <<<"$out2" || fail "expected discarded_count=1, got: $out2"
grep -qx 'remaining_debs=0' <<<"$out2" || fail "expected remaining_debs=0, got: $out2"
[[ ! -f "$pkg_dir2/patchsplit_1.5_amd64.deb" ]] || fail "patchsplit deb should be removed"
grep -q '^discarded: yes (requested by @devuser at ' "$log_dir2/zitzhen-patchsplit.log" \
  || fail "log must be preserved with discard footer even when 0 debs remain"

echo "PASS: all CI script tests succeeded"
