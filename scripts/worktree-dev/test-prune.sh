#!/usr/bin/env bash
# Offline CLI regression tests. All state, checkouts, and service probes are fixtures.
set -Eeuo pipefail

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
sandbox=$(mktemp -d)
trap 'rm -rf -- "${sandbox}"' EXIT
export SWUBASE_WORKTREE_STATE_ROOT="${sandbox}/state"
export SWUBASE_WORKTREE_CONFIG_DIR="${sandbox}/config"
export PATH="${sandbox}/bin:${PATH}"
ports="${SWUBASE_WORKTREE_STATE_ROOT}/ports"
records="${SWUBASE_WORKTREE_STATE_ROOT}/worktrees"
mkdir -p "${ports}" "${records}" "${sandbox}/bin" "${sandbox}/repo/scripts"
cp -R "${script_dir}" "${sandbox}/repo/scripts/"
cd "${sandbox}/repo"
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
git init -q -b fixture
git -c user.name=test -c user.email=test@example.test commit --allow-empty -qm fixture
cli=scripts/worktree-dev/swubase-worktree-dev

# Never reach Docker, a listener, or the machine's Serve configuration.
cat > "${sandbox}/bin/docker" <<'STUB'
#!/usr/bin/env bash
root=$SWUBASE_WORKTREE_STATE_ROOT
if flock -n "$root/registry.lock" true; then echo unlocked >> "$root/unexpected"; fi
[[ ${PROBE_FAILURE:-} != docker ]] || exit 1
case "$*" in
  "container ls --all --quiet --no-trunc --filter name=^/swubase-db-${STALE_ID:-}$") echo stale-container ;;
  "volume ls --quiet --filter name=^swubase-db-data-${STALE_ID:-}$") echo "swubase-db-data-$STALE_ID" ;;
  *'inspect --format '*com.swubase.worktree-path-hash*)
    if [[ $1 == volume && ${BAD_LABEL:-} == yes ]]; then echo wrong; else echo "$STALE_HASH"; fi ;;
  *'inspect --format {{ index '*com.swubase.worktree-id*) echo "$STALE_ID" ;;
  'rm -f stale-container'|"volume rm swubase-db-data-${STALE_ID:-}") echo "$*" >> "$root/removed" ;;
  'container ls '*) echo test-container ;;
  'container inspect --format '*) echo '/other|container-01010101|{"5432/tcp":[{"HostPort":"5499"}]}|{}' ;;
  'volume ls '*) echo 'swubase-db-data-volume-02020202|' ;;
  'container inspect swubase-db-'*|'volume inspect swubase-db-data-'*) exit 1 ;;
  *) echo "$*" >> "$root/unexpected"; exit 1 ;;
esac
STUB
cat > "${sandbox}/bin/ss" <<'STUB'
#!/usr/bin/env bash
[[ ${PROBE_FAILURE:-} != ss ]] || exit 1
case "$*" in
  *:3099) echo LISTEN ;;
  *:3098) printf 'new-owner-abcdef01\n' > "$SWUBASE_WORKTREE_STATE_ROOT/ports/3098" ;;
  *:3097) touch "$SWUBASE_WORKTREE_STATE_ROOT/worktrees/registered-12345678.env" ;;
esac
STUB
cat > "${sandbox}/bin/tailscale" <<'STUB'
#!/usr/bin/env bash
[[ ${PROBE_FAILURE:-} != tailscale ]] || exit 1
if [[ $* == 'serve status --json' ]]; then
  echo '{"TCP":{"5180":{"HTTPS":true}},"Web":{"example.test:5179":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3199"}}}}}'
  exit 0
fi
echo "$*" >> "$SWUBASE_WORKTREE_STATE_ROOT/unexpected"
exit 1
STUB
chmod +x "${sandbox}/bin/"*

# Reproduce seven failed setups with three reservations each, no owner records.
for i in {1..7}; do
  for start in 5442 3010 3110; do
    printf 'absent-%08x\n' "$i" > "${ports}/$((start+i-1))"
  done
done
preview=$("$cli" prune 2>&1)
for file in "${ports}"/*; do
  grep -F "ports/${file##*/}" <<< "$preview" | grep -Fq "$(<"$file")" \
    || fail "Dry run missed ${file##*/} and its owner: $preview"
done
[[ $(find "$ports" -type f | wc -l) -eq 21 ]] || fail 'Dry run modified reservations'
"$cli" prune --yes > "$sandbox/confirmed"
[[ -z $(ls -A "$ports") ]] || fail 'Confirmed prune missed an orphan'
"$cli" prune --yes

# Exhaust the eight OAuth slots before setup can create a worktree record.
for port in {5173..5180}; do printf 'taken-%08x\n' "$port" > "$ports/$port"; done
if "$cli" setup > "$sandbox/setup.log" 2>&1; then fail 'Setup unexpectedly succeeded'; fi
grep -q 'No free frontend/OAuth' "$sandbox/setup.log" || fail 'Did not reach frontend exhaustion'
[[ $(find "$ports" -type f | wc -l) -eq 8 && -z $(ls -A "$records") ]] \
  || fail 'Setup leaked reservations'
for port in {5173..5180}; do
  [[ $(<"$ports/$port") == "$(printf 'taken-%08x' "$port")" ]] || fail 'Existing claim changed'
  rm -- "$ports/$port"
done

# Use the actual state writer so both live and stale paths exercise the CLI format.
export SWUBASE_WORKTREE_PUBLIC_ORIGIN_TEMPLATE='http://localhost:{frontend_port}'
export SWUBASE_WORKTREE_ACCESS_TAILSCALE_SERVE=false
(
  source scripts/worktree-dev/lib.sh
  initialize_registry
  acquire_registry_lock
  trap release_registry_lock EXIT
  ensure_current_state
)
live_id=$(<"$ports/5442")
live_record="$records/$live_id.env"
"$cli" status >/dev/null
"$cli" prune --yes
[[ -f $live_record && -f $ports/5442 ]] || fail 'Pruned a registered live owner'
mv "$live_record" "$sandbox/saved-record"
mv .swubase "$sandbox/missing-local"
"$cli" prune --yes
[[ -f $ports/5442 ]] || fail 'Ignored live Git checkout without either state file'
mv "$sandbox/missing-local" .swubase
printf 'unrelated-12341234\n' > "$ports/3010"
"$cli" prune --yes
[[ -f $ports/5442 && -f $ports/3010 ]] || fail 'Missed checkout or local state with absent registry'
mv "$sandbox/saved-record" "$live_record"

# Protect mismatched owners, records that must never be sourced, and linked paths.
printf 'wrong-01020304\n' > "$ports/3020"
printf 'SWUBASE_WORKTREE_ID=wrong-01020304\ntouch %s/unexpected\n' "$SWUBASE_WORKTREE_STATE_ROOT" > "$records/bad.env"
printf 'linked-11111111\n' > "$ports/3021"
ln -s "$sandbox/missing" "$records/linked-11111111.env"
printf 'target-22222222\n' > "$sandbox/target"
ln -s "$sandbox/target" "$ports/3022"
ln "$sandbox/target" "$ports/3023"
ln -s "$sandbox/absent" "$ports/3024"
mkdir "$ports/3025"
mkfifo "$ports/3026"
printf 'two-11111111\ntwo-11111111\n' > "$ports/3027"
printf 'nul-11111111\0\n' > "$ports/3028"
printf 'blank-11111111\n\n' > "$ports/3029"
printf '../outside-11111111\n' > "$ports/3030"
printf 'invalid\n' > "$ports/3031"
printf 'duplicate-12121212\n' > "$ports/3034"
cp "$ports/3034" "$ports/3035"
for name in 0000 5432 3100 05173 other 40000; do
  printf 'unmanaged-11111111\n' > "$ports/$name"
done

# Docker label, named volume, stopped container binding, Serve ports, proxy target, listener.
printf 'container-01010101\n' > "$ports/3032"
printf 'volume-02020202\n' > "$ports/3033"
for port in 5499 5180 5179 3199 3099; do printf 'busy-%08x\n' "$port" > "$ports/$port"; done
before=$(ls -A "$ports")
printf 'available-12345678\n' > "$ports/5178"
preview=$("$cli" prune)
[[ "$preview" == *'ports/5178'* && $(grep -c 'ports/' <<< "$preview") == 1 ]] || fail "$preview"
for probe in docker tailscale ss; do
  if PROBE_FAILURE=$probe "$cli" prune --yes > /dev/null 2>&1; then fail "Ignored failed $probe probe"; fi
  [[ -f $ports/5178 ]] || fail "Deleted without $probe verification"
done
"$cli" prune --yes
[[ $(ls -A "$ports") == "$before" && -f $live_record && -f $records/bad.env ]] || fail 'Unsafe cleanup'

# Simulate a non-cooperating writer between discovery and confirmation.
printf 'old-owner-11111111\n' > "$ports/3098"
printf 'registered-12345678\n' > "$ports/3097"
"$cli" prune --yes
[[ $(<"$ports/3098") == new-owner-abcdef01 && -f $ports/3097 ]] || fail 'Ignored reassignment'
mv "$ports/3098" "$sandbox/reassigned"

# A linked ports directory must be rejected before chmod, discovery, or removal.
mv "$ports" "$sandbox/real-ports"
ln -s "$sandbox/real-ports" "$ports"
if "$cli" prune --yes >/dev/null 2>&1; then fail 'Accepted symlinked registry directory'; fi
rm -- "$ports"
mv "$sandbox/real-ports" "$ports"

# Simulate a removed checkout. Its record cannot authorize deleting a
# reassigned port, or removing either resource with a conflicting label.
export STALE_ID=$live_id
export STALE_HASH
STALE_HASH=$(sed -n 's/^SWUBASE_WORKTREE_PATH_HASH=//p' "$live_record")
cd "$sandbox"
mv repo old-repo
mv old-repo/.swubase saved-local-state
cd old-repo
"$cli" prune --yes
[[ -f $live_record && $(<"$ports/3010") == unrelated-12341234 ]] || fail 'Pruned reassigned port'
printf '%s\n' "$live_id" > "$ports/3010"
if BAD_LABEL=yes "$cli" prune --yes > "$sandbox/bad-label.log" 2>&1; then fail 'Ignored label mismatch'; fi
grep -q 'Refusing to prune unowned volume' "$sandbox/bad-label.log" || fail 'Unexpected Docker failure'
[[ -f $live_record && ! -e $SWUBASE_WORKTREE_STATE_ROOT/removed ]] || fail 'Partial unowned cleanup'

# A valid registered legacy record can coexist with an orphan in the same pass.
sed -i '/^SWUBASE_CROSSFIRE_PORT=/d' "$live_record"
mv "$ports/3110" "$sandbox/worker"
printf 'leftover-abcdef01\n' > "$ports/3110"
"$cli" prune --yes
[[ ! -e $live_record && ! -e $ports/5442 && ! -e $ports/3010 && ! -e $ports/3110 && ! -e $ports/5173 ]] \
  || fail 'Stale worktree was not pruned'
[[ $(<"$SWUBASE_WORKTREE_STATE_ROOT/removed") == "$(printf 'rm -f stale-container\nvolume rm swubase-db-data-%s' "$live_id")" ]] \
  || fail 'Expected only the verified stale Docker resources'
[[ ! -e "$SWUBASE_WORKTREE_STATE_ROOT/unexpected" ]] || fail 'Unexpected service call or unlocked scan'
echo 'PASS: isolated port allocation and prune checks'
