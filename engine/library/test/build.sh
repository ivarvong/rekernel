#!/bin/bash
# SPDX-License-Identifier: MIT
# All programs that the tests run.
set -euo pipefail
cd "$(dirname "$0")"; bash ../examples/build.sh
for p in guest burn draw; do (cd $p && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 GOFLAGS="-trimpath -buildvcs=false" GOTOOLCHAIN=local go build -ldflags="-s -w -buildid=" -o $p .); done
(cd burn && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 GOFLAGS="-trimpath -buildvcs=false" GOTOOLCHAIN=local go build -buildmode=pie -ldflags="-s -w -buildid=" -o burn-pie .)
# For test/on.ts and test/kernels.test.ts on FreeBSD. guest-freebsd does what guest does, with FreeBSD's calls. Go makes no position-independent programs for this system without C.
export CGO_ENABLED=0 GOOS=freebsd GOARCH=arm64 GOFLAGS="-trimpath -buildvcs=false" GOTOOLCHAIN=local
(cd burn && go build -ldflags="-s -w -buildid=" -o burn-freebsd . && cp burn-freebsd burn-pie-freebsd)
(cd draw && go build -ldflags="-s -w -buildid=" -o draw-freebsd .)
(cd guest-freebsd && go build -ldflags="-s -w -buildid=" -o ../guest/guest-freebsd .)
