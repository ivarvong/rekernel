#!/bin/bash
# SPDX-License-Identifier: MIT
# guest/build/apps.img: etcd 3.4.30, Redis 7.0.15 and SQLite 3.45.1 for arm64, unmodified, from Ubuntu 24.04's signed archive, on a read-only ext4.
# Nothing is installed on this machine. Needs apt, dpkg-deb and mkfs.ext4.
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p build/apt; B=$PWD/build R=$PWD/build/apt
mkdir -p $R/etc/apt/{preferences.d,apt.conf.d,trusted.gpg.d} $R/var/lib/{apt/lists/partial,dpkg} $R/var/cache/apt/archives/partial $R/debs/partial
: > $R/var/lib/dpkg/status
echo "deb [arch=arm64 signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] http://ports.ubuntu.com/ubuntu-ports noble main universe" > $R/etc/apt/sources.list
cat > $R/apt.conf <<X
Dir "$R"; Dir::State::status "$R/var/lib/dpkg/status"; Dir::Cache::archives "$R/debs"; APT::Architecture "arm64"; APT::Architectures { "arm64"; }; APT::Sandbox::User "root"; APT::Install-Recommends "false";
X
export APT_CONFIG=$R/apt.conf
apt-get -qq update
apt-get -qq install -y --download-only etcd-server=3.4.30-1build1 etcd-client=3.4.30-1build1 redis-server=5:7.0.15-1build2 sqlite3=3.45.1-1ubuntu2
rm -rf $B/apps; mkdir -p $B/apps
(cd $R/debs && sha256sum *.deb) > $B/apps.sha256
for d in $R/debs/*.deb; do dpkg-deb -x "$d" $B/apps; done
rm -rf $B/apps/usr/share/{doc,man,locale,info,lintian} $B/apps/usr/lib/aarch64-linux-gnu/{gconv,perl-base}
for l in bin sbin lib; do [ -e $B/apps/$l ] || ln -s usr/$l $B/apps/$l; done
mkdir -p $B/apps/{proc,sys,dev,data,tmp,run,etc}; echo "root:x:0:0:root:/root:/bin/sh" > $B/apps/etc/passwd
find $B/apps -exec touch -h -d @1800000000 {} +
rm -f $B/apps.img; truncate -s 160M $B/apps.img
E2FSPROGS_FAKE_TIME=1800000000 mkfs.ext4 -q -b 4096 -O ^has_journal -U 00000000-0000-4000-8000-000000000003 -E hash_seed=00000000-0000-4000-8000-000000000004,lazy_itable_init=0,root_owner=0:0 -d $B/apps $B/apps.img
du -sh $B/apps; sha256sum $B/apps.img
