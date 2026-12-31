// SPDX-License-Identifier: MIT
// Draws in each graphics mode, with the BIOS and straight into the adapter in its four ways of writing, and writes what the adapter then holds to GRAPH.BIN.
#include <conio.h>
#include <dos.h>
#include <i86.h>
#include <stdio.h>
#include <string.h>
static unsigned char line[8000]; static FILE *f; static unsigned long seed = 1;
static unsigned rnd(unsigned n) { seed = seed * 1103515245UL + 12345; return (unsigned)(seed >> 16) % n; }
static void mode(int m) { union REGS r; r.x.ax = m; int86(0x10, &r, &r); }
static void dot(int x, int y, int c) { union REGS r; r.h.ah = 12; r.h.al = c; r.x.bx = 0; r.x.cx = x; r.x.dx = y; int86(0x10, &r, &r); }
static int get(int x, int y) { union REGS r; r.h.ah = 13; r.x.bx = 0; r.x.cx = x; r.x.dx = y; int86(0x10, &r, &r); return r.h.al; }
static void scroll(int up, int n, int a, int y0, int x0, int y1, int x1) { union REGS r; r.h.ah = up ? 6 : 7; r.h.al = n; r.h.bh = a; r.h.ch = y0; r.h.cl = x0; r.h.dh = y1; r.h.dl = x1; int86(0x10, &r, &r); }
static void dump(unsigned seg, unsigned n) { unsigned o; for (o = 0; o < n; o += sizeof line) { unsigned k = n - o < sizeof line ? n - o : sizeof line; _fmemcpy(line, MK_FP(seg, o), k); fwrite(line, 1, k, f); } }
static void gc(int i, int v) { outp(0x3ce, i); outp(0x3cf, v); }
int main(void) {
	static const struct { int m, w, h, c; } t[] = {{4, 320, 200, 4}, {6, 640, 200, 2}, {13, 320, 200, 16}, {14, 640, 200, 16}, {16, 640, 350, 16}, {17, 640, 480, 2}, {18, 640, 480, 16}, {19, 320, 200, 256}}; int i, k, p;
	f = fopen("GRAPH.BIN", "wb");
	for (i = 0; i < 8; i++) {
		unsigned seg = t[i].m < 13 ? 0xb800 : 0xa000, size = t[i].m < 13 ? 16384 : t[i].m == 19 ? 64000U : (unsigned)(t[i].w / 8) * t[i].h; mode(t[i].m);
		for (k = 0; k < 900; k++) dot(rnd(t[i].w), rnd(t[i].h), rnd(t[i].c)); for (k = 0; k < 300; k++) dot(k, k / 2, k % t[i].c); if (t[i].m != 19) for (k = 100; k < 200; k++) dot(k, k / 2, 0x81); 
		for (k = 0; k < 64; k++) line[k] = get(k * 4, k * 2); fwrite(line, 1, 64, f); scroll(1, 2, 0, 3, 4, 12, 30); scroll(0, 1, 1, 14, 0, 20, 20);
		if (t[i].m >= 13 && t[i].m < 19 && t[i].m != 17) {
			unsigned char __far *v = MK_FP(0xa000, 0); volatile unsigned char x; gc(5, 0); gc(0, 5); gc(1, 15); gc(8, 0xf0); for (k = 0; k < 40; k++) { x = v[5000 + k]; v[5000 + k] = 0xff; } gc(1, 3); gc(3, 0x1b); gc(8, 0xff); for (k = 0; k < 40; k++) { x = v[5100 + k]; v[5100 + k] = rnd(256); }
			gc(3, 0); gc(1, 0); gc(5, 2); gc(8, 0x3c); for (k = 0; k < 40; k++) { x = v[5200 + k]; v[5200 + k] = k; } gc(8, 0xff); gc(5, 1); for (k = 0; k < 200; k++) v[6000 + k] = v[5000 + k]; gc(5, 3); gc(0, 9); gc(3, 8); for (k = 0; k < 40; k++) { x = v[5300 + k]; v[5300 + k] = k * 7; }
			gc(3, 0); gc(5, 8); gc(2, 5); gc(7, 13); for (k = 0; k < 400; k++) line[k] = v[5000 + k]; fwrite(line, 1, 400, f); gc(5, 0); gc(7, 15); gc(2, 0); gc(0, 0); outp(0x3c4, 2); outp(0x3c5, 6); for (k = 0; k < 100; k++) v[7000 + k] = 0xaa; outp(0x3c5, 15);
			for (p = 0; p < 4; p++) { gc(4, p); dump(seg, size); } gc(4, 0);
		} else dump(seg, size);
	}
	mode(0x13); outp(0x3c4, 4); outp(0x3c5, 6); outp(0x3d4, 0x14); outp(0x3d5, 0); outp(0x3d4, 0x17); outp(0x3d5, 0xe3); // four planes of 256 colours, as games did
	for (p = 0; p < 4; p++) { outp(0x3c4, 2); outp(0x3c5, 1 << p); for (k = 0; k < 4000; k++) *(unsigned char __far *)MK_FP(0xa000, k * 4 + p) = rnd(256); } for (p = 0; p < 4; p++) { gc(4, p); dump(0xa000, 16000); }
	mode(3); fclose(f); return 0;
}
