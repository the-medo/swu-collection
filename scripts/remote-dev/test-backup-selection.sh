#!/usr/bin/env bash
# Synthetic files and a fake AWS client only. Never load a server .env.
set -Eeuo pipefail

fail() { echo "$*" >&2; exit 1; }
source "$(dirname -- "${BASH_SOURCE[0]}")/backup-selection.sh"

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
work_directory="$tmp/destination"
local_dir="$tmp/backup directory"
mkdir -p "$local_dir" "$work_directory"
REMOTE_DEV_R2_BUCKET=output-bucket
R2_ACCESS_KEY_ID=output-key
R2_SECRET_ACCESS_KEY=output-secret
REMOTE_DEV_RAW_R2_BUCKET=test-bucket
REMOTE_DEV_RAW_R2_ACCESS_KEY_ID=read-key
REMOTE_DEV_RAW_R2_SECRET_ACCESS_KEY=read-secret
id=a1b2c3d4e5f6g7h8i9j0k1l2
current="pg-dump-postgres-100-$id.dmp"
for name in pg-dump-postgres-8 pg-dump-postgres-99.dmp "$current" \
    "pg-dump-postgres-101-$id.dmp.partial" pg-dump-postgres-102-invalid.dmp \
    "pg-dump-other-103-$id.dmp" pg-dump-postgres-104.dmp.gz; do
  printf '%s' "$name" >"$local_dir/$name"
done

check_result() {
  [[ $source_backup_timestamp == "$1" && $(<"$work_directory/raw-backup.dmp") == "$2" ]] \
    || fail "Incorrect timestamp or selected backup for $backup_timestamp"
}

expect_failure() {
  if ( "$@" ) >/dev/null 2>&1; then fail "Expected failure from $1"; fi
}

backup_timestamp=latest
select_local_backup "$local_dir"
check_result 100 "$current"
for backup_timestamp in 8 99 100; do
  select_local_backup "$local_dir"
  case $backup_timestamp in
    8) check_result 8 pg-dump-postgres-8 ;;
    99) check_result 99 pg-dump-postgres-99.dmp ;;
    100) check_result 100 "$current" ;;
  esac
done
backup_timestamp=999
expect_failure select_local_backup "$local_dir"
backup_timestamp=latest
printf 'duplicate' >"$local_dir/pg-dump-postgres-100.dmp"
expect_failure select_local_backup "$local_dir"
: >"$local_dir/pg-dump-postgres-101.dmp"
expect_failure select_local_backup "$local_dir"
printf 'newer' >"$local_dir/pg-dump-postgres-101.dmp"
select_local_backup "$local_dir"
check_result 101 newer

r2_work_file() { printf '%s' "$1"; }
r2_aws() {
  [[ $R2_ACCESS_KEY_ID == read-key && $R2_SECRET_ACCESS_KEY == read-secret ]] || fail "Wrong input credentials"
  case "$1 $2" in
    's3api list-objects-v2')
      [[ $4 == test-bucket && $6 == 'raw prefix/' ]] || fail "Incorrect R2 listing scope"
      printf '%s' "$listing"
      return "${list_status:-0}" ;;
    's3 cp')
      [[ $3 == s3://test-bucket/'raw prefix/'* ]] || fail "Unexpected R2 copy"
      printf '%s' "$3" >"$4" ;;
    *) fail "Unexpected R2 request" ;;
  esac
}

listing=$'raw prefix/pg-dump-postgres-8\traw prefix/nested/'"$current"$'\nraw prefix/pg-dump-postgres-99.dmp\n'
select_r2_backup '/raw prefix/'
check_result 100 "s3://test-bucket/raw prefix/nested/$current"
backup_timestamp=100
select_r2_backup 'raw prefix'
check_result 100 "s3://test-bucket/raw prefix/nested/$current"
backup_timestamp=99
select_r2_backup 'raw prefix'
check_result 99 's3://test-bucket/raw prefix/pg-dump-postgres-99.dmp'
list_status=1
expect_failure select_r2_backup 'raw prefix'
list_status=0
listing+=$'raw prefix/pg-dump-postgres-99\n'
expect_failure select_r2_backup 'raw prefix'
listing=$'None\n'
expect_failure select_r2_backup 'raw prefix'
[[ $R2_ACCESS_KEY_ID == output-key && $R2_SECRET_ACCESS_KEY == output-secret ]] || fail "Output credentials changed"
echo "Backup selection tests passed."
