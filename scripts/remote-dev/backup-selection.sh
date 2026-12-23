#!/usr/bin/env bash

# Shared by the server-side sanitizer and its offline tests. Read NUL-delimited
# names and return the timestamp and complete path, separated by the first space.
select_backup() {
  local requested=$1 entry timestamp selected='' newest='' ambiguous=false
  # Older dumps have an optional .dmp extension. Coolify 4.7 appends its
  # 24-character execution ID. Keep the ID out of the public manifest.
  local pattern='^pg-dump-postgres-([0-9]{1,18})(\.dmp|-[a-z0-9]{24}\.dmp)?$'

  while IFS= read -r -d '' entry; do
    [[ ${entry##*/} =~ $pattern ]] || continue
    timestamp=${BASH_REMATCH[1]}
    [[ $requested == latest || $timestamp == "$requested" ]] || continue
    if [[ -z $newest ]] || (( 10#$timestamp > 10#$newest )); then
      newest=$timestamp
      selected=$entry
      ambiguous=false
    elif (( 10#$timestamp == 10#$newest )) && [[ $entry != "$selected" ]]; then
      ambiguous=true
    fi
  done

  [[ -n $selected ]] || fail "No matching PostgreSQL backup was found."
  [[ $ambiguous == false ]] || fail "Multiple PostgreSQL backups match timestamp ${newest}."
  printf '%s %s\n' "$newest" "$selected"
}

select_local_backup() {
  local backup_directory=$1 match selected
  [[ -d $backup_directory ]] || fail "Local backup directory does not exist."

  match=$(find "$backup_directory" -maxdepth 1 -type f -printf '%f\0' \
    | select_backup "$backup_timestamp") || fail "Could not select a local backup."
  selected=${match#* }
  source_backup_timestamp=${match%% *}
  [[ -s ${backup_directory}/${selected} ]] || fail "The selected backup is empty or missing."
  cp -- "${backup_directory}/${selected}" "${work_directory}/raw-backup.dmp"
  echo "Using local backup timestamp ${source_backup_timestamp}."
}

select_r2_backup() {
  # Bash scopes these to this function and its r2_aws calls. Publishing uses
  # the original sanitized-output credentials after this function returns.
  local R2_ACCESS_KEY_ID="${REMOTE_DEV_RAW_R2_ACCESS_KEY_ID}"
  local R2_SECRET_ACCESS_KEY="${REMOTE_DEV_RAW_R2_SECRET_ACCESS_KEY}"
  local prefix=${1#/} match selected_key
  prefix=${prefix%/}

  # Even an explicit timestamp can have an unknown execution ID.
  match=$(r2_aws s3api list-objects-v2 \
    --bucket "${REMOTE_DEV_RAW_R2_BUCKET}" \
    --prefix "${prefix}/" \
    --query 'Contents[].Key' \
    --output text \
    | tr '\t\n' '\0' \
    | select_backup "$backup_timestamp") || fail "Could not select an R2 backup."
  selected_key=${match#* }
  source_backup_timestamp=${match%% *}

  r2_aws s3 cp \
    "s3://${REMOTE_DEV_RAW_R2_BUCKET}/${selected_key}" \
    "$(r2_work_file "${work_directory}/raw-backup.dmp")" \
    --only-show-errors
  [[ -s ${work_directory}/raw-backup.dmp ]] || fail "The downloaded backup is empty or missing."
  echo "Using R2 backup timestamp ${source_backup_timestamp}."
}
