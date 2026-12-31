// SPDX-License-Identifier: MIT
// Floating point as a program of the time uses it: every double is written with all its bits, so any difference shows.
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <signal.h>
#include <float.h>
static FILE *f; static volatile int trapped;
static void show(const char *n, double x) { unsigned long *p = (unsigned long *)&x; fprintf(f, "%-10s %08lx%08lx %.17g\n", n, p[1], p[0], x); }
int main(void) {
	int i, j; double a[12][12], s = 0, x, y; long n = 0; float g = 1; long double l = 1; f = fopen("FPMATH.TXT", "w");
	for (i = 0; i < 60; i++) { x = (i - 30) * 0.37 + i * i * 0.01; show("x", x); show("sin", sin(x)); show("cos", cos(x)); show("tan", tan(x)); show("atan", atan(x)); show("exp", exp(x)); show("log", log(fabs(x) + 0.001)); show("sqrt", sqrt(fabs(x))); show("pow", pow(fabs(x) + 0.5, 1.7)); show("floor", floor(x)); show("fmod", fmod(x * 100, 7.3)); show("sinh", sinh(x)); show("asin", asin(x / 40)); }
	for (i = 0; i < 12; i++) for (j = 0; j < 12; j++) a[i][j] = 1.0 / (i + j + 1); // the determinant of a Hilbert matrix loses nearly every digit
	for (i = 0; i < 12; i++) for (j = i + 1; j < 12; j++) { int k; x = a[j][i] / a[i][i]; for (k = i; k < 12; k++) a[j][k] -= x * a[i][k]; }
	for (x = 1, i = 0; i < 12; i++) x *= a[i][i]; show("hilbert", x);
	for (i = 1; i < 3000; i++) { s += 1.0 / i; g += 1.0f / i; l *= 1.0L + 1.0L / (i * (long)i); } show("harmonic", s); show("float", g); show("long", (double)l);
	for (x = 0.1, i = 0; i < 1000; i++) x = 3.9 * x * (1 - x); show("chaos", x); // the last bit of every step matters
	y = 1; do { y /= 2; n++; } while (1 + y != 1); fprintf(f, "epsilon after %ld halvings\n", n); for (i = 0; i < 40; i++) fprintf(f, "%g %e %f\n", pow(10, i - 20) * 1.23456789, atof("3.14159265358979") * i, i / 7.0);
	fprintf(f, "%ld %ld %d\n", (long)123456.789, (long)-0.999, (int)rint(2.5)); fclose(f); return 0;
}
