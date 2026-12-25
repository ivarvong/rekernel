#!/bin/bash
# SPDX-License-Identifier: MIT
# The two Go programs of the examples, for arm64 Linux.
set -euo pipefail
cd "$(dirname "$0")"; export CGO_ENABLED=0 GOOS=linux GOARCH=arm64 GOFLAGS="-trimpath -buildvcs=false" GOTOOLCHAIN=local
(cd kv && go build -ldflags="-s -w -buildid=" -o kv .)
(cd flaky && go test -c -ldflags="-s -w -buildid=" -o flaky.test .)
# And for a machine that runs FreeBSD (kernels/README.md).
export GOOS=freebsd
(cd kv && go build -ldflags="-s -w -buildid=" -o kv-freebsd .)
(cd flaky && go test -c -ldflags="-s -w -buildid=" -o flaky.test-freebsd .)
