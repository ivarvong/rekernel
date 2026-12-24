;; SPDX-License-Identifier: MIT
;; The recorder's only way to the guest: two loads from its memory.
(module
  (import "env" "memory" (memory 1))
  (func (export "u32") (param i32) (result i32) (i32.load align=4 (local.get 0)))
  (func (export "u64") (param i32) (result i64) (i64.load align=8 (local.get 0))))
