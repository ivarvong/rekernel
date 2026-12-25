;; SPDX-License-Identifier: MIT
;; The lens: stands between the emulator and the observer that was there before, and tells the host of three things in a running program:
;;   where it is, once in every so many instructions (the same instructions that ../../trace/wasm/sampler.wat picks);
;;   that it has come to one of some addresses (the entry of malloc, say, and the place that it returns to);
;;   that an instruction has written into one of a few words that matter: the lists that Blood's allocator keeps, and its counters.
;; It only looks. The guest's memory is $guest, and there is no store in this file, into that or any other memory, nor memory.fill or the like: build.sh
;; checks the finished module for it. $own holds two tables that the host fills in.
;;
;; A write is told when the instruction is over, so before the next one: the host reads what is there then, and compares. So a write that faults,
;; or one that this file takes for one by mistake, tells nothing. What it must not do is to miss one: test/lens.test.ts holds it against a look at all the
;; words after every single instruction.
(module
	(import "env" "memory" (memory $guest 1))
	(import "next" "enter" (func $enter (param i64 i64 i64) (result i32)))
	(import "next" "insn" (func $insn (param i64 i32)))
	(import "next" "leave" (func $leave (param i64 i32)))
	(import "host" "enter" (func $entered (param i32 i32 f64)))		;; &regs.x[0], cpu, instructions retired
	(import "host" "left" (func $left (param f64 i32)))			;; instructions retired, why
	(import "host" "sample" (func $sample (param f64 i32 i32 f64)))		;; pc, &regs.x[0], cpu, instructions retired before it
	(import "host" "undo" (func $undo))					;; it didn't run after all, and will be seen again
	(import "host" "edge" (func $edged (param f64 f64)))			;; the instruction that edge() named is next: a part begins or ends
	(import "host" "at" (func $at_ (param f64 f64)))			;; pc, instructions retired
	(import "host" "wrote" (func $wrote (param i32 f64 i32 f64 f64)))	;; which area, address, bytes, pc, instructions retired
	;; From 16: one byte for each word of the thread block, is it watched. TABLE: one bit for each instruction address, by its low bits.
	(memory $own (export "own") 3)
	(global $TABLE i32 (i32.const 65536))
	(global $on (mut i32) (i32.const 0))
	(global $pass (mut i32) (i32.const 0))		;; the observer behind wants the instructions, too
	(global $sampling (mut i32) (i32.const 0))
	(global $stops (mut i32) (i32.const 0))
	(global $writes (mut i32) (i32.const 0))	;; 2: tell of every instruction, for the test
	(global $x (mut i32) (i32.const 0))
	(global $cpu (mut i32) (i32.const 0))
	(global $n (mut i64) (i64.const 0))		;; instructions retired before the next one
	(global $every (mut i64) (i64.const 1))
	(global $next (mut i64) (i64.const 0))		;; the sample to come
	(global $last (mut i64) (i64.const -1))
	(global $edge (mut i64) (i64.const -1))		;; instructions retired before the one to say $edged at, -1 for none
	;; What is watched: [from, from + size), as the program's addresses.
	(global $tls (mut i64) (i64.const 0)) (global $tls_size (mut i64) (i64.const 0))
	(global $ext (mut i64) (i64.const 0)) (global $ext_size (mut i64) (i64.const 0))
	(global $slab (mut i64) (i64.const 0)) (global $slab_size (mut i64) (i64.const 0))
	(global $root (mut i64) (i64.const 0)) (global $root_size (mut i64) (i64.const 0))
	;; The write that is under way: which area, 0 for none.
	(global $area (mut i32) (i32.const 0))
	(global $ea (mut i64) (i64.const 0))
	(global $size (mut i64) (i64.const 0))
	(global $pc (mut i64) (i64.const 0))

	(func $place (param $k i64) (result i64)
		(local $h i64)
		(local.set $h (i64.mul (i64.add (local.get $k) (i64.const 1)) (i64.const 0x9e3779b97f4a7c15)))
		(local.set $h (i64.mul (i64.xor (local.get $h) (i64.shr_u (local.get $h) (i64.const 30))) (i64.const 0xbf58476d1ce4e5b9)))
		(local.set $h (i64.xor (local.get $h) (i64.shr_u (local.get $h) (i64.const 31))))
		(i64.add (i64.mul (local.get $k) (global.get $every)) (i64.rem_u (local.get $h) (global.get $every))))
	(func $seek (param $n i64)
		(local $k i64)
		(local.set $k (i64.div_u (local.get $n) (global.get $every)))
		(global.set $next (call $place (local.get $k)))
		(if (i64.lt_u (global.get $next) (local.get $n)) (then (global.set $next (call $place (i64.add (local.get $k) (i64.const 1)))))))

	;; What to look for. Called while the machine stands still, or from inside a call of the host's.
	(func (export "looks") (param $every f64) (param $stops i32) (param $writes i32)
		(global.set $sampling (f64.gt (local.get $every) (f64.const 0)))
		(if (global.get $sampling) (then
			(if (i64.ne (global.get $every) (i64.trunc_f64_u (local.get $every))) (then
				(global.set $every (i64.trunc_f64_u (local.get $every)))
				(call $seek (global.get $n))))))
		(global.set $stops (local.get $stops))
		(global.set $writes (local.get $writes)))
	(func (export "edge") (param f64) (global.set $edge (i64.trunc_f64_s (local.get 0))))
	(func (export "task") (param $on i32) (global.set $on (local.get $on)))
	(func (export "tls") (param f64 f64) (global.set $tls (i64.trunc_f64_u (local.get 0))) (global.set $tls_size (i64.trunc_f64_u (local.get 1))))
	(func (export "ext") (param f64 f64) (global.set $ext (i64.trunc_f64_u (local.get 0))) (global.set $ext_size (i64.trunc_f64_u (local.get 1))))
	(func (export "slabs") (param f64 f64) (global.set $slab (i64.trunc_f64_u (local.get 0))) (global.set $slab_size (i64.trunc_f64_u (local.get 1))))
	(func (export "root") (param f64 f64) (global.set $root (i64.trunc_f64_u (local.get 0))) (global.set $root_size (i64.trunc_f64_u (local.get 1))))

	;; Register n as the base of an address: 31 is the stack pointer.
	(func $base (param $r i32) (result i64) (i64.load $guest (i32.add (global.get $x) (i32.shl (local.get $r) (i32.const 3)))))
	(func $reg (param $r i32) (result i64) (if (result i64) (i32.eq (local.get $r) (i32.const 31)) (then (i64.const 0)) (else (call $base (local.get $r)))))
	(func $simm9 (param $w i32) (result i64) (i64.extend_i32_s (i32.shr_s (i32.shl (local.get $w) (i32.const 11)) (i32.const 23))))

	;; Does this instruction of the class "loads and stores" write to memory, and where? Leaves $ea and $size.
	(func $store (param $w i32) (result i32)
		(local $rn i64) (local $scale i32) (local $v i32) (local $opc i32) (local $m i64) (local $opt i32)
		(local.set $rn (call $base (i32.and (i32.shr_u (local.get $w) (i32.const 5)) (i32.const 31))))
		(local.set $v (i32.and (i32.shr_u (local.get $w) (i32.const 26)) (i32.const 1)))
		(global.set $ea (local.get $rn))
		(global.set $size (i64.const 16))
		;; Pairs: x x 1 0 1 V 0
		(if (i32.eq (i32.and (local.get $w) (i32.const 0x3a000000)) (i32.const 0x28000000)) (then
			(if (i32.and (local.get $w) (i32.const 0x400000)) (then (return (i32.const 0))))
			(local.set $opc (i32.shr_u (local.get $w) (i32.const 30)))
			(local.set $scale (if (result i32) (local.get $v) (then (i32.add (i32.const 2) (local.get $opc))) (else (i32.add (i32.const 2) (i32.shr_u (local.get $opc) (i32.const 1))))))
			;; STGP writes a tag as well, of 16 bytes: its scale is 4
			(if (i32.and (i32.eqz (local.get $v)) (i32.eq (local.get $opc) (i32.const 1))) (then (local.set $scale (i32.const 4))))
			(global.set $size (i64.shl (i64.const 2) (i64.extend_i32_u (local.get $scale))))
			(if (i32.ne (i32.and (local.get $w) (i32.const 0x1800000)) (i32.const 0x800000)) (then ;; not post-indexed
				(global.set $ea (i64.add (local.get $rn) (i64.shl (i64.extend_i32_s (i32.shr_s (i32.shl (local.get $w) (i32.const 10)) (i32.const 25))) (i64.extend_i32_u (local.get $scale)))))))
			(return (i32.const 1))))
		;; One register: x x 1 1 1 V 0
		(if (i32.eq (i32.and (local.get $w) (i32.const 0x3a000000)) (i32.const 0x38000000)) (then
			(local.set $opc (i32.and (i32.shr_u (local.get $w) (i32.const 22)) (i32.const 3)))
			(local.set $scale (i32.or (i32.shr_u (local.get $w) (i32.const 30)) (i32.shl (i32.and (local.get $v) (i32.shr_u (local.get $opc) (i32.const 1))) (i32.const 2))))
			(global.set $size (i64.shl (i64.const 1) (i64.extend_i32_u (local.get $scale))))
			(if (i32.and (local.get $w) (i32.const 0x1000000)) (then ;; a 12-bit offset
				(if (i32.and (local.get $opc) (if (result i32) (local.get $v) (then (i32.const 1)) (else (i32.const 3)))) (then (return (i32.const 0))))
				(global.set $ea (i64.add (local.get $rn) (i64.shl (i64.extend_i32_u (i32.and (i32.shr_u (local.get $w) (i32.const 10)) (i32.const 0xfff))) (i64.extend_i32_u (local.get $scale)))))
				(return (i32.const 1))))
			(local.set $opt (i32.and (i32.shr_u (local.get $w) (i32.const 10)) (i32.const 3)))
			(if (i32.eqz (i32.and (local.get $w) (i32.const 0x200000))) (then ;; a 9-bit offset
				(if (i32.and (local.get $opc) (if (result i32) (local.get $v) (then (i32.const 1)) (else (i32.const 3)))) (then (return (i32.const 0))))
				(if (i32.ne (local.get $opt) (i32.const 1)) (then (global.set $ea (i64.add (local.get $rn) (call $simm9 (local.get $w))))))
				(return (i32.const 1))))
			(if (i32.eq (local.get $opt) (i32.const 2)) (then ;; a register as the offset
				(if (i32.and (local.get $opc) (if (result i32) (local.get $v) (then (i32.const 1)) (else (i32.const 3)))) (then (return (i32.const 0))))
				(local.set $m (call $reg (i32.and (i32.shr_u (local.get $w) (i32.const 16)) (i32.const 31))))
				(local.set $opt (i32.and (i32.shr_u (local.get $w) (i32.const 13)) (i32.const 7)))
				(if (i32.eq (local.get $opt) (i32.const 2)) (then (local.set $m (i64.and (local.get $m) (i64.const 0xffffffff)))))
				(if (i32.eq (local.get $opt) (i32.const 6)) (then (local.set $m (i64.extend32_s (local.get $m)))))
				(if (i32.and (local.get $w) (i32.const 0x1000)) (then (local.set $m (i64.shl (local.get $m) (i64.extend_i32_u (local.get $scale))))))
				(global.set $ea (i64.add (local.get $rn) (local.get $m)))
				(return (i32.const 1))))
			;; LDADD, SWP and their like. (LDAPR is among them, which only loads, and loads with a signed pointer: they tell of a write that wasn't one)
			(return (i32.eqz (local.get $opt)))))
		;; Exclusive, ordered, compare and swap: x x 0 0 1 0 0 0. All but the plain loads of them: STXR, STLR, CAS, CASP
		(if (i32.eq (i32.and (local.get $w) (i32.const 0x3f000000)) (i32.const 0x08000000)) (then
			(return (i32.or (i32.eqz (i32.and (local.get $w) (i32.const 0x400000))) (i32.eq (i32.and (local.get $w) (i32.const 0x200000)) (i32.const 0x200000))))))
		;; STLUR: x x 0 1 1 0 0 1 0 0 0
		(if (i32.eq (i32.and (local.get $w) (i32.const 0x3f200c00)) (i32.const 0x19000000)) (then
			(global.set $ea (i64.add (local.get $rn) (call $simm9 (local.get $w))))
			(return (i32.eqz (i32.and (local.get $w) (i32.const 0xc00000))))))
		;; ST1 to ST4, of whole registers and of one lane: 0 Q 0 0 1 1 0 x
		(if (i32.eq (i32.and (local.get $w) (i32.const 0xbe000000)) (i32.const 0x0c000000)) (then
			(global.set $size (i64.const 64))
			(return (i32.eqz (i32.and (local.get $w) (i32.const 0x400000))))))
		(i32.const 0))

	;; Does [ea, ea + size) touch [from, from + of)?
	(func $touches (param $from i64) (param $of i64) (result i32)
		(i64.lt_u (i64.sub (i64.add (global.get $ea) (i64.sub (global.get $size) (i64.const 1))) (local.get $from)) (i64.add (local.get $of) (i64.sub (global.get $size) (i64.const 1)))))
	(func $which (result i32)
		(local $o i32) (local $end i32)
		(if (call $touches (global.get $tls) (global.get $tls_size)) (then
			(if (i64.gt_u (global.get $size) (i64.const 16)) (then (return (i32.const 1))))
			;; Of at most 16 bytes: the words that it is in. The table begins 16 bytes in, for a write that begins before the block.
			(local.set $o (i32.add (i32.const 16) (i32.wrap_i64 (i64.shr_s (i64.sub (global.get $ea) (global.get $tls)) (i64.const 3)))))
			(local.set $end (i32.add (i32.and (i32.wrap_i64 (i64.sub (global.get $ea) (global.get $tls))) (i32.const 7)) (i32.wrap_i64 (global.get $size))))
			(if (i32.load8_u $own (local.get $o)) (then (return (i32.const 1))))
			(if (i32.gt_u (local.get $end) (i32.const 8)) (then (if (i32.load8_u $own offset=1 (local.get $o)) (then (return (i32.const 1))))))
			(if (i32.gt_u (local.get $end) (i32.const 16)) (then (if (i32.load8_u $own offset=2 (local.get $o)) (then (return (i32.const 1))))))
			(return (i32.const 0))))
		(if (call $touches (global.get $ext) (global.get $ext_size)) (then (return (i32.const 2))))
		(if (call $touches (global.get $slab) (global.get $slab_size)) (then
			;; Of a slab of 16 KiB, its first 384 bytes, but not the three words that change with every block and say nothing more
			(local.set $o (i32.and (i32.wrap_i64 (global.get $ea)) (i32.const 0x3fff)))
			(if (i32.or (i32.lt_u (local.get $o) (i32.const 384)) (i32.gt_u (i32.add (local.get $o) (i32.wrap_i64 (global.get $size))) (i32.const 16384))) (then
				(if (i32.or (i32.ge_u (local.get $o) (i32.const 384)) (i32.gt_u (i32.add (local.get $o) (i32.wrap_i64 (global.get $size))) (i32.const 24))) (then (return (i32.const 3))))))))
		(if (call $touches (global.get $root) (global.get $root_size)) (then (return (i32.const 4))))
		(i32.const 0))
	(func $tell
		(local $a i32)
		(local.set $a (global.get $area))
		(global.set $area (i32.const 0))
		(call $wrote (local.get $a) (f64.convert_i64_u (global.get $ea)) (i32.wrap_i64 (global.get $size)) (f64.convert_i64_u (global.get $pc)) (f64.convert_i64_u (global.get $n))))

	(func (export "enter") (param $x i64) (param $cpu i64) (param $icount i64) (result i32)
		(local $mode i32)
		(local.set $mode (call $enter (local.get $x) (local.get $cpu) (local.get $icount)))
		(global.set $pass (i32.and (local.get $mode) (i32.const 1)))
		(global.set $n (local.get $icount))
		(if (i32.eqz (global.get $on)) (then (return (local.get $mode))))
		(global.set $x (i32.wrap_i64 (local.get $x)))
		(global.set $cpu (i32.wrap_i64 (local.get $cpu)))
		(call $entered (global.get $x) (global.get $cpu) (f64.convert_i64_u (local.get $icount)))
		(if (global.get $sampling) (then (if (i64.lt_u (global.get $next) (local.get $icount)) (then (call $seek (local.get $icount))))))
		;; Bit 1: say when it leaves, also if no instruction is asked for
		(i32.or (local.get $mode) (i32.or (i32.const 2) (i32.or (global.get $sampling) (i32.or (i32.ne (global.get $stops) (i32.const 0)) (i32.or (i64.ge_s (global.get $edge) (i64.const 0)) (i32.ne (global.get $writes) (i32.const 0))))))))
	(func (export "insn") (param $pc i64) (param $w i32)
		(local $i i32)
		(if (global.get $area) (then (call $tell)))
		(if (global.get $pass) (then (call $insn (local.get $pc) (local.get $w))))
		(if (i32.eqz (global.get $on)) (then (return)))
		(if (i64.eq (global.get $n) (global.get $edge)) (then
			(global.set $edge (i64.const -1))
			(call $edged (f64.convert_i64_u (local.get $pc)) (f64.convert_i64_u (global.get $n)))
			(if (i32.eqz (global.get $on)) (then (return)))
			(if (i64.lt_u (global.get $next) (global.get $n)) (then (call $seek (global.get $n))))))
		(if (global.get $sampling) (then
			(if (i64.eq (global.get $n) (global.get $next)) (then
				(call $sample (f64.convert_i64_u (local.get $pc)) (global.get $x) (global.get $cpu) (f64.convert_i64_u (global.get $n)))
				(global.set $last (global.get $n))
				(call $seek (i64.add (global.get $n) (i64.const 1)))))))
		(if (global.get $stops) (then
			(local.set $i (i32.and (i32.wrap_i64 (i64.shr_u (local.get $pc) (i64.const 2))) (i32.const 0xfffff)))
			(if (i32.and (i32.shr_u (i32.load8_u $own (i32.add (global.get $TABLE) (i32.shr_u (local.get $i) (i32.const 3)))) (i32.and (local.get $i) (i32.const 7))) (i32.const 1)) (then
				(call $at_ (f64.convert_i64_u (local.get $pc)) (f64.convert_i64_u (global.get $n)))))))
		(global.set $n (i64.add (global.get $n) (i64.const 1)))
		(if (global.get $writes) (then
			(if (i32.eq (i32.and (local.get $w) (i32.const 0x0a000000)) (i32.const 0x08000000)) (then
				(if (call $store (local.get $w)) (then (global.set $area (call $which)))))
			(else (if (i32.eq (i32.and (local.get $w) (i32.const 0xffffffe0)) (i32.const 0xd50b7420)) (then ;; DC ZVA
				(global.set $ea (i64.and (call $reg (i32.and (local.get $w) (i32.const 31))) (i64.const -64)))
				(global.set $size (i64.const 64))
				(global.set $area (call $which)))
			(else (if (i32.eq (i32.and (local.get $w) (i32.const 0xffffffe0)) (i32.const 0xd51bd040)) (then ;; MSR TPIDR_EL0: another thread block
				(global.set $area (i32.const 5))))))))
			(if (i32.and (i32.eq (global.get $writes) (i32.const 2)) (i32.eqz (global.get $area))) (then (global.set $area (i32.const 6)) (global.set $ea (i64.const 0))))
			(global.set $pc (local.get $pc)))))
	(func (export "leave") (param $icount i64) (param $event i32)
		(if (global.get $on) (then
			(if (global.get $area) (then (call $tell)))
			;; The last instruction didn't retire
			(if (i64.lt_u (local.get $icount) (global.get $n)) (then
				(if (i64.eq (global.get $last) (local.get $icount)) (then
					(call $undo)
					(global.set $last (i64.const -1))
					(global.set $next (local.get $icount))))
				(global.set $n (local.get $icount))))
			(call $left (f64.convert_i64_u (local.get $icount)) (local.get $event))))
		(call $leave (local.get $icount) (local.get $event)))
)
