// SPDX-License-Identifier: MIT
// Bare drivers that keep to the letter of Virtio and still ask for what no kernel does: more than the host's memory, and to be left alone with a read under way. attack.ts looks at what
// the host does meanwhile. The disk is slot 0, the card slot 1. attack.sh compiles it with the entry code of engine/multi-os/machine/attack.
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned u32; typedef unsigned long u64;
#define UART (*(volatile u32*)0x09000000)
#define R(k, o) (*(volatile u32*)(0x0a001000ul + 0x200 * (k) + (o)))
extern volatile u64 select; u64 C[64];
static void puts_(const char *s) { while (*s) UART = *s++; }
static void dec(u64 v) { char b[24]; int i = 0; do b[i++] = '0' + v % 10; while (v /= 10); while (i) UART = b[--i]; }
static u32 held, wrong; static void is(const char *what, u64 got, u64 want) { if (got == want) { held++; return; } wrong++; puts_("WRONG "); puts_(what); puts_(": "); dec(got); puts_(", not "); dec(want); puts_("\n"); }
struct desc { u64 at; u32 n; u16 flags, next; };
static struct desc D[2][256] __attribute__((aligned(4096)));
static volatile struct { u16 flags, idx, ring[256]; } A[2] __attribute__((aligned(4096)));
static volatile struct { u16 flags, idx; struct { u32 id, len; } ring[256]; } U[2] __attribute__((aligned(4096)));
static struct { u32 kind, zero; u64 sector; } H[64]; static volatile u8 S[64];
static u64 now(void) { u64 v; asm volatile("isb; mrs %0, cntvct_el0" : "=r"(v)); return v; }
static void nap(u64 us) { u64 f; asm volatile("mrs %0, cntfrq_el0" : "=r"(f)); u64 end = now() + f * us / 1000000; while (now() < end); }
static void sync(void) { asm volatile("dsb sy" ::: "memory"); }
static void queue(int k, int q) { R(k, 0x30) = q; R(k, 0x38) = 256; u64 a[3] = { (u64)D[q], (u64)&A[q], (u64)&U[q] }; for (int i = 0; i < 3; i++) { R(k, 0x80 + 16 * i) = a[i]; R(k, 0x84 + 16 * i) = a[i] >> 32; } R(k, 0x44) = 1; }
static void up(int k) { R(k, 0x70) = 0; R(k, 0x70) = 3; R(k, 0x24) = 1; R(k, 0x20) = 1; R(k, 0x24) = 0; R(k, 0x20) = 0; R(k, 0x70) = 11; }
static void offer(int k, int q, int head) { A[q].ring[A[q].idx & 255] = head; sync(); A[q].idx++; sync(); R(k, 0x50) = q; }
static void request(int i, u32 kind, u64 sector, u8 *at, u32 n) { int d = 3 * i; H[i].kind = kind; H[i].sector = sector; S[i] = 0xee;
    D[0][d] = (struct desc){ (u64)&H[i], 16, 1, d + 1 }; D[0][d + 1] = (struct desc){ (u64)at, n, kind ? 1 : 3, d + 2 }; D[0][d + 2] = (struct desc){ (u64)&S[i], 1, 2, 0 }; }
int main(void) {
    u64 part = select; u8 *big = (u8 *)0x48000000ul; const u32 MB = 1 << 20;
    if (part == 200) { // 64 writes at once, all of the same 64 MiB. Those that together are more than the memory of this machine, 512 MiB, fail
        up(0); queue(0, 0); for (int i = 0; i < 64; i++) request(i, 1, 0, big, 64 * MB); for (int i = 0; i < 64; i++) offer(0, 0, 3 * i);
        nap(1000); int ok = 0, failed = 0; for (int i = 0; i < 64; i++) { ok += S[i] == 0; failed += S[i] == 1; } is("writes that worked", ok, 8); is("writes that failed", failed, 56);
        request(0, 1, 0, big, 64 * MB); offer(0, 0, 0); nap(1000); is("once they are done, there is room again", S[0], 0);
    }
    if (part == 201) { // the same frame 102,400 times, 6 GB in all
        up(1); queue(1, 1); for (int i = 0; i < 6; i++) big[12 + i] = 0xff; D[1][0] = (struct desc){ (u64)big, 12 + 60000, 0, 0 };
        for (int r = 0; r < 400; r++) { A[1].idx += 256; sync(); R(1, 0x50) = 1; } is("the card took them all", U[1].idx, (u16)(400 * 256));
        nap(2000); D[1][0].n = 12 + 100; offer(1, 1, 0); is("and one more, later", U[1].idx, (u16)(400 * 256 + 1));
    }
    if (part == 202) { // how long a frame may be
        up(1); queue(1, 1); static const u32 n[] = { 0, 1, 13, 14, 60, 65549, 65550, 1 << 28 }; for (int i = 0; i < 8; i++) { D[1][0] = (struct desc){ (u64)big, 12 + n[i], 0, 0 }; offer(1, 1, 0); } is("the card took them all", U[1].idx, 8);
    }
    if (part == 203) { // the disk is reset with a read under way, and the memory that it was for is used for something else
        for (int again = 0; again < 2; again++) { // and once without a reset, to see that the read does arrive
            for (int q = 0; q < 1; q++) { A[q].idx = 0; U[q].idx = 0; } up(0); queue(0, 0); for (u32 i = 0; i < 4 * MB; i++) big[i] = 7; request(0, 0, 0, big, MB); offer(0, 0, 0);
            if (!again) { R(0, 0x70) = 0; for (u32 i = 0; i < MB; i++) big[i] = 9; S[0] = 9; }
            nap(3000); u32 mine = 0, disk = 0; for (u32 i = 0; i < MB; i++) { mine += big[i] == 9; disk += big[i] == 0x5a; }
            is(again ? "bytes of the disk" : "bytes left alone", again ? disk : mine, MB); is(again ? "the status is written" : "the status is left alone", S[0], again ? 0 : 9); is("what is behind it", big[MB], 7);
        }
    }
    puts_("total: "); dec(held); puts_(" held, "); dec(wrong); puts_(" wrong\n"); return 0;
}
