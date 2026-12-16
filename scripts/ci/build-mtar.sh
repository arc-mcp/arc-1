#!/usr/bin/env bash
# Build the same base archive for PR validation and release upload.
set -euo pipefail

# The descriptor runs npm ci, removing node_modules/.bin/mbt during the build.
# Give Make the stable path of the verified binary in RUNNER_TEMP.
"$(realpath node_modules/.bin/mbt)" build
python3 scripts/ci/check-mtar.py "$1"
