;; SPDX-License-Identifier: MIT
;; The sampler: stands between the emulator and the recorder, and tells the host where a program is, once in every stretch of so many instructions.
;;
;; Stretch k is the instructions from k * every up to (k + 1) * every, by the machine's own count. Which one of them is the sample follows from k alone, by a
;; hash, so that a loop as long as a stretch doesn't hide the rest. So a sample doesn't depend on when the watching began, and a machine that goes on from a
;; snapshot gives the samples that the original gives. Nothing here touches the guest's memory.
;;
;; Built by: wasm-as sampler.wat -o sampler.wasm (Binaryen).
(module
	(import "next" "enter" (func $enter (param i64 i64 i64) (result i32)))
	(import "next" "insn" (func $insn (param i64 i32)))
	(import "next" "leave" (func $leave (param i64 i32)))
	(import "host" "sample" (func $sample (param f64 i32 i32)))	;; pc, &regs.x[0], cpu: the instruction there is about to run
	(import "host" "undo" (func $undo))				;; it didn't: it faulted, and will be seen again
	(global $on (mut i32) (i32.const 0))
	(global $pass (mut i32) (i32.const 0))	;; the recorder wants the instructions, too
	(global $every (mut i64) (i64.const 1))
	(global $n (mut i64) (i64.const 0))	;; instructions retired before the next one
	(global $at (mut i64) (i64.const 0))	;; the sample to come
	(global $last (mut i64) (i64.const -1))
	(global $x (mut i32) (i32.const 0))
	(global $cpu (mut i32) (i32.const 0))
	(func $place (param $k i64) (result i64)
		(local $h i64)
		(local.set $h (i64.mul (i64.add (local.get $k) (i64.const 1)) (i64.const 0x9e3779b97f4a7c15)))
		(local.set $h (i64.mul (i64.xor (local.get $h) (i64.shr_u (local.get $h) (i64.const 30))) (i64.const 0xbf58476d1ce4e5b9)))
		(local.set $h (i64.xor (local.get $h) (i64.shr_u (local.get $h) (i64.const 31))))
		(i64.add (i64.mul (local.get $k) (global.get $every)) (i64.rem_u (local.get $h) (global.get $every))))
	;; The first sample at instruction n or after it.
	(func $seek (param $n i64)
		(local $k i64)
		(local.set $k (i64.div_u (local.get $n) (global.get $every)))
		(global.set $at (call $place (local.get $k)))
		(if (i64.lt_u (global.get $at) (local.get $n)) (then (global.set $at (call $place (i64.add (local.get $k) (i64.const 1)))))))
	(func (export "every") (param $every f64) (global.set $every (i64.trunc_f64_u (local.get $every))) (call $seek (i64.const 0)))
	(func (export "task") (param $on i32) (global.set $on (local.get $on)))
	(func (export "enter") (param $x i64) (param $cpu i64) (param $icount i64) (result i32)
		(local $mode i32)
		(local.set $mode (call $enter (local.get $x) (local.get $cpu) (local.get $icount)))
		(if (i32.eqz (global.get $on)) (then (return (local.get $mode))))
		(global.set $pass (i32.and (local.get $mode) (i32.const 1)))
		(global.set $x (i32.wrap_i64 (local.get $x)))
		(global.set $cpu (i32.wrap_i64 (local.get $cpu)))
		(global.set $n (local.get $icount))
		(if (i64.lt_u (global.get $at) (local.get $icount)) (then (call $seek (local.get $icount))))
		(i32.or (local.get $mode) (i32.const 1)))
	(func (export "insn") (param $pc i64) (param $word i32)
		(if (global.get $pass) (then (call $insn (local.get $pc) (local.get $word))))
		(if (i32.eqz (global.get $on)) (then (return)))
		(if (i64.eq (global.get $n) (global.get $at)) (then
			(call $sample (f64.convert_i64_u (local.get $pc)) (global.get $x) (global.get $cpu))
			(global.set $last (global.get $n))
			(call $seek (i64.add (global.get $n) (i64.const 1)))))
		(global.set $n (i64.add (global.get $n) (i64.const 1))))
	(func (export "leave") (param $icount i64) (param $event i32)
		(if (global.get $on) (then
			(if (i32.and (i64.lt_u (local.get $icount) (global.get $n)) (i64.eq (global.get $last) (local.get $icount))) (then
				(call $undo)
				(global.set $last (i64.const -1))
				(global.set $at (local.get $icount))))))
		(call $leave (local.get $icount) (local.get $event))))
