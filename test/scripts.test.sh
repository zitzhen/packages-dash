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
grep -qx 'SUPPORTED_ARCHES=amd64 arm64' <<<"$zgs_out" \
  || fail "zgs must support amd64 arm64"

zss_out="$("$repo_root/scripts/source-config.sh" zss)"
grep -qx 'SUPPORTED_ARCHES=amd64 arm64' <<<"$zss_out" \
  || fail "zss must support amd64 arm64"

kss_out="$("$repo_root/scripts/source-config.sh" kss)"
grep -qx 'APT_LABEL=KzhenTo' <<<"$kss_out" \
  || fail "kss label must be KzhenTo (not zhento-Software-Source)"
grep -qx 'SUPPORTED_ARCHES=amd64' <<<"$kss_out" \
  || fail "kss must currently default to amd64"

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

# --- 4. Multi-arch manifest parsing, matrix expansion, and arch overrides ----

cat > "$tmp/Software.list" <<'EOF'
# Sample manifest
https://github.com/zitzhen/patchsplit arm64=true
https://github.com/Iamliuxiaozhen/ddm-sync
https://github.com/zitzhen/BlockIDE#tag=v1.0.5-3 arm64=true # pinned
EOF

parsed="$("$repo_root/scripts/parse-software-list.sh" "$tmp/Software.list" 2>/dev/null)"
jq -e 'length == 3 and .[0].arm64 == true and .[1].arm64 == false and .[2].ref == "tag=v1.0.5-3" and .[2].arm64 == true' <<<"$parsed" >/dev/null \
  || fail "parse-software-list.sh failed to parse arm64 flags: $parsed"

selected="$("$repo_root/scripts/select-software.sh" "$tmp/Software.list" "https://github.com/zitzhen/patchsplit,https://github.com/Iamliuxiaozhen/ddm-sync" 2>/dev/null)"
expanded="$("$repo_root/scripts/expand-build-matrix.sh" "$selected" "" "amd64 arm64" 2>/dev/null)"
jq -e 'length == 3 and (map("\(.url)|\(.arch)|\(.runner)") == [
  "https://github.com/zitzhen/patchsplit|amd64|ubuntu-latest",
  "https://github.com/zitzhen/patchsplit|arm64|ubuntu-26.04-arm",
  "https://github.com/Iamliuxiaozhen/ddm-sync|amd64|ubuntu-latest"
])' <<<"$expanded" >/dev/null \
  || fail "expand-build-matrix.sh default expansion mismatch: $expanded"

# Manual override enables arm64 on a non-arm64 package
overridden="$("$repo_root/scripts/expand-build-matrix.sh" "$selected" '{"https://github.com/Iamliuxiaozhen/ddm-sync":["amd64","arm64"]}' "amd64 arm64" 2>/dev/null)"
jq -e 'length == 4 and any(.[]; .url == "https://github.com/Iamliuxiaozhen/ddm-sync" and .arch == "arm64")' <<<"$overridden" >/dev/null \
  || fail "expand-build-matrix.sh manual override failed: $overridden"

# Source guard rejects arm64 override when source only supports amd64
if "$repo_root/scripts/expand-build-matrix.sh" "$selected" '{"https://github.com/zitzhen/patchsplit":["amd64","arm64"]}' "amd64" >/dev/null 2>&1; then
  fail "expand-build-matrix.sh must reject arm64 override when supported-arches is amd64"
fi

# --- 5. log-file-name.sh with architecture suffix ----------------------------

log_arm="$("$repo_root/scripts/log-file-name.sh" "https://github.com/zitzhen/patchsplit" "arm64")"
[[ "$log_arm" == "zitzhen-patchsplit-arm64.log" ]] || fail "unexpected arch log name: $log_arm"

# --- 6. discard-artifacts.sh with dual-arch meta.json ------------------------

pkg_dir3="$tmp/pkgs3"
log_dir3="$tmp/logs3"
mkdir -p "$pkg_dir3" "$log_dir3"
touch "$pkg_dir3/patchsplit_1.5_amd64.deb" "$pkg_dir3/patchsplit_1.5_arm64.deb"

cat > "$pkg_dir3/zitzhen-patchsplit-amd64.meta.json" <<'JSON'
{
  "upstream": "https://github.com/zitzhen/patchsplit",
  "arch": "amd64",
  "debs": [{"file": "patchsplit_1.5_amd64.deb", "package": "patchsplit", "arch": "amd64"}]
}
JSON
cat > "$pkg_dir3/zitzhen-patchsplit-arm64.meta.json" <<'JSON'
{
  "upstream": "https://github.com/zitzhen/patchsplit",
  "arch": "arm64",
  "debs": [{"file": "patchsplit_1.5_arm64.deb", "package": "patchsplit", "arch": "arm64"}]
}
JSON
printf 'amd64 ok\n' > "$log_dir3/zitzhen-patchsplit-amd64.log"
printf 'arm64 ok\n' > "$log_dir3/zitzhen-patchsplit-arm64.log"

out3="$("$repo_root/scripts/discard-artifacts.sh" "$pkg_dir3" "$tmp/discards2.json" "$log_dir3" 2>/dev/null)"
grep -qx 'discarded_count=1' <<<"$out3" || fail "dual-arch discard must count 1 upstream, got: $out3"
grep -qx 'remaining_debs=0' <<<"$out3" || fail "dual-arch discard must remove both debs, got: $out3"
[[ ! -f "$pkg_dir3/patchsplit_1.5_amd64.deb" && ! -f "$pkg_dir3/patchsplit_1.5_arm64.deb" ]] \
  || fail "both amd64 and arm64 debs must be removed"
grep -q '^discarded: yes ' "$log_dir3/zitzhen-patchsplit-amd64.log" || fail "amd64 log missing discard footer"
grep -q '^discarded: yes ' "$log_dir3/zitzhen-patchsplit-arm64.log" || fail "arm64 log missing discard footer"

# --- 7. merge-artifacts.sh preserves other arch on partial rebuild -----------

make_deb() {
  local dir="$1" pkg="$2" ver="$3" arch="$4" out="$5"
  rm -rf "$dir"
  mkdir -p "$dir/DEBIAN"
  chmod 755 "$dir/DEBIAN"
  cat > "$dir/DEBIAN/control" <<EOF
Package: $pkg
Version: $ver
Architecture: $arch
Maintainer: Test <test@example.com>
Description: Test package
EOF
  dpkg-deb --build "$dir" "$out" >/dev/null
}

if command -v dpkg-deb >/dev/null 2>&1; then
  built_dir="$tmp/merge-built"
  pub_dir="$tmp/merge-pub"
  mkdir -p "$built_dir" "$pub_dir/pool/main/p/patchsplit"
  make_deb "$tmp/deb-src" patchsplit 2.0 amd64 "$built_dir/patchsplit_2.0_amd64.deb"
  make_deb "$tmp/deb-src" patchsplit 1.0 amd64 "$pub_dir/pool/main/p/patchsplit/patchsplit_1.0_amd64.deb"
  make_deb "$tmp/deb-src" patchsplit 1.0 arm64 "$pub_dir/pool/main/p/patchsplit/patchsplit_1.0_arm64.deb"

  "$repo_root/scripts/merge-artifacts.sh" "$built_dir" "$pub_dir" 2>/dev/null
  [[ -f "$built_dir/patchsplit_2.0_amd64.deb" ]] || fail "rebuilt amd64 deb must remain"
  [[ ! -f "$built_dir/patchsplit_1.0_amd64.deb" ]] || fail "old amd64 deb must be replaced"
  [[ -f "$built_dir/patchsplit_1.0_arm64.deb" ]] || fail "published arm64 deb must be preserved"
fi

echo "PASS: all CI script tests succeeded"
