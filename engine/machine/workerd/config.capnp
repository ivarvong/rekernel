# SPDX-License-Identifier: MIT
# The machine in a Durable Object, on the raw workerd binary. build.ts copies this next to the files it embeds and adds
# the other modules where marked. No nodejs_compat and no experimental flag: JSPI is on in V8 by default.
using Workerd = import "/workerd/workerd.capnp";

const config :Workerd.Config = (
  services = [
    (name = "main", worker = .main),
    (name = "storage", disk = (writable = true)),
    # No network in either direction but the one listening socket.
    (name = "nowhere", network = (allow = [])),
  ],
  # The port is chosen with --socket-addr (compare.ts asks for a free one).
  sockets = [(name = "http", address = "127.0.0.1:0", http = (), service = "main")],
);

const main :Workerd.Worker = (
  compatibilityDate = "2026-12-23",
  modules = [
    (name = "worker.js", esModule = embed "worker.js"),
    (name = "data.js", esModule = embed "data.js"),
    # Compiled by workerd before any request; the only way in, since a Worker can't compile wasm at run time.
    (name = "unkernel.wasm", wasm = embed "unkernel.wasm"),
    (name = "hash.wasm", wasm = embed "hash.wasm"),
    # @modules
  ],
  durableObjectNamespaces = [
    (className = "MachineDO", uniqueKey = "rekernel-machine", enableSql = true),
    (className = "MemberDO", uniqueKey = "rekernel-member", enableSql = true),
    (className = "WorldDO", uniqueKey = "rekernel-world", enableSql = true),
  ],
  durableObjectStorage = (localDisk = "storage"), # SQLite, for snapshots: --directory-path storage=<empty folder>
  bindings = [
    (name = "MACHINE", durableObjectNamespace = "MachineDO"),
    (name = "MEMBER", durableObjectNamespace = "MemberDO"),
    (name = "WORLD", durableObjectNamespace = "WorldDO"),
  ],
  globalOutbound = "nowhere",
);
