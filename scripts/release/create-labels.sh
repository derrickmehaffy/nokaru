#!/usr/bin/env bash
# One-off: creates (or updates) the labels the release notes read (docs/release-github.md).
# Run once by the PM with a gh login that can manage labels:  scripts/release/create-labels.sh
# Safe to run again: --force updates a label that already exists.
set -euo pipefail

repo="${1:-derrickmehaffy/nokaru}"

label() { gh label create "$1" --repo "$repo" --color "$2" --description "$3" --force; }

label 'semver:major' 'b60205' 'Release bump: a breaking change to user data, sync or the API contract'
label 'semver:minor' '0e8a16' 'Release bump: a new user-visible feature'
label 'semver:patch' 'c2e0c6' 'Release bump: a fix, performance or security fix, or copy'
label 'changelog:skip' 'ededed' 'Left out of the release notes and the version bump'
label 'changelog:breaking' 'f9d0c4' 'Release notes section: Breaking'
label 'changelog:added' 'f9d0c4' 'Release notes section: Added'
label 'changelog:changed' 'f9d0c4' 'Release notes section: Changed'
label 'changelog:fixed' 'f9d0c4' 'Release notes section: Fixed'
label 'changelog:security' 'f9d0c4' 'Release notes section: Security (the entry says only "Security hardening")'
label 'changelog:removed' 'f9d0c4' 'Release notes section: Removed'
