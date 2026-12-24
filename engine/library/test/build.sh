#!/bin/bash
# SPDX-License-Identifier: MIT
# All programs that the tests run.
set -euo pipefail
cd "$(dirname "$0")"; bash ../examples/build.sh
for p in guest burn; do (cd $p && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 GOFLAGS="-trimpath -buildvcs=false" GOTOOLCHAIN=local go build -ldflags="-s -w -buildid=" -o $p .); done
cd burn && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 GOFLAGS="-trimpath -buildvcs=false" GOTOOLCHAIN=local go build -buildmode=pie -ldflags="-s -w -buildid=" -o burn-pie .
