#!/usr/bin/env bash
# Offline cache and integrity checks. The real manifest parser has its own Bun tests.
set -Eeuo pipefail

cli="$(dirname -- "${BASH_SOURCE[0]}")/swubase-worktree-dev"
export SWUBASE_WORKTREE_STATE_ROOT
SWUBASE_WORKTREE_STATE_ROOT=$(mktemp -d)
trap 'rm -rf -- "$SWUBASE_WORKTREE_STATE_ROOT"' EXIT
export SWUBASE_DEV_DUMP_PATH=/nonexistent/local-override
export checksum
checksum=$(printf 'fixture' | sha256sum | cut -d' ' -f1)
cached="$SWUBASE_WORKTREE_STATE_ROOT/dumps/$checksum.dmp"

bun() {
  [[ $1 == scripts/worktree-dev/read-sanitized-manifest.ts ]] || return 1
  printf 'https://example.test/generations/test.dmp\t%s\t7\n' "$checksum"
}

curl() {
  [[ " $* " != *' --location '* && ${!#} == https://example.test/generations/test.dmp ]] || return 1
  while [[ $# -gt 1 && $1 != --output ]]; do shift; done
  printf '%s' "${test_body:-fixture}" > "$2"
  printf '%s' "${test_status:-200}"
}
export -f bun curl

expect_failure() {
  if "$cli" download-dump > /dev/null 2>&1; then
    echo "Expected the downloader to fail." >&2
    exit 1
  fi
  [[ ! -e $cached && -z $(find "$SWUBASE_WORKTREE_STATE_ROOT/dumps" -type f -print -quit) ]]
}

test_status=302 expect_failure
test_body=short expect_failure
test_body=corrupt expect_failure
[[ $("$cli" download-dump) == "$cached" && $(<"$cached") == fixture ]]
[[ $(test_status=503 "$cli" download-dump) == "$cached" ]]
printf 'corrupt' > "$cached"
[[ $("$cli" download-dump) == "$cached" && $(<"$cached") == fixture ]]
echo "Public download and cache tests passed."
