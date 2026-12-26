#!/usr/bin/env bash
set -euo pipefail

# Pin the validator and checksum; never pipe a mutable remote script into a shell.
lint_dir="${RUNNER_TEMP:-/tmp}/liteasy-actionlint-1.7.12"
mkdir -p "$lint_dir"
archive="$lint_dir/actionlint.tar.gz"
checksum=8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8
verify_actionlint_archive() {
  printf '%s  %s\n' "$checksum" "$1" | sha256sum --check --status
}

if [[ -f "$archive" ]] && ! verify_actionlint_archive "$archive"; then
  echo "actionlint cache checksum mismatch, removing $archive and downloading again" >&2
  rm -f -- "$archive"
fi
if [[ ! -f "$archive" ]]; then
  download="$(mktemp "$lint_dir/actionlint.XXXXXXXX")"
  trap 'rm -f -- "$download"' EXIT
  if ! curl --fail --silent --show-error --location --retry 3 --retry-all-errors --connect-timeout 15 --max-time 120 \
    https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz \
    --output "$download"; then
    echo "actionlint download failed" >&2
    exit 1
  fi
  if ! verify_actionlint_archive "$download"; then
    echo "actionlint download checksum mismatch" >&2
    exit 1
  fi
  mv -f -- "$download" "$archive"
fi
tar -xzf "$archive" -C "$lint_dir" actionlint
"$lint_dir/actionlint" -color
