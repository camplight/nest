#!/usr/bin/env bash
set -euo pipefail

# Side-effect-free validation is the default and never creates an ARTEX task.
if [ "${DRY_RUN:-0}" = 1 ]; then
  printf 'DRY_RUN: no ARTEX task API call\n'
  exit 0
fi

# Any real ARTEX task-creation path must prove the user approved the exact command.
if [ "${APPROVED:-0}" != 1 ]; then
  printf 'refusing to create ARTEX task without APPROVED=1\n' >&2
  exit 2
fi

printf 'APPROVAL_OK\n'
