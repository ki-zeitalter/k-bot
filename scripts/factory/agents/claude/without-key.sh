#!/usr/bin/env bash
# Claude Code runs every shell command through this (CLAUDE_CODE_SHELL_PREFIX in adapter.ts), so
# that tests, npm and other programs do not get the model key. It keeps the key out of accidental
# output; a command that looks for the key can still find it in /proc.
unset ANTHROPIC_API_KEY
exec bash -c "$1"
