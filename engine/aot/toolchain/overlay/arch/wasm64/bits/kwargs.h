/*
 * An argument of a variadic function takes a whole register on arm64 and
 * x86-64, so an int does where the function reads a long. In wasm's list it
 * takes 4 bytes. So the macros in unistd.h, fcntl.h, sys/ioctl.h and others
 * make each int a long. A program that declares such a function itself, or
 * has another one of the same name, writes #undef before that.
 */
#ifndef _BITS_KWARGS_H
#define _BITS_KWARGS_H
#define __kw_long(x) ((__typeof__(_Generic((x), _Bool: 0L, char: 0L, signed char: 0L, unsigned char: 0L, short: 0L, unsigned short: 0L, int: 0L, unsigned: 0UL, default: (0, (x)))))(x))
#define __kw_parens ()
#define __kw_4(...) __VA_ARGS__
#define __kw_3(...) __kw_4(__kw_4(__kw_4(__kw_4(__VA_ARGS__))))
#define __kw_2(...) __kw_3(__kw_3(__kw_3(__kw_3(__VA_ARGS__))))
#define __kw_1(...) __kw_2(__kw_2(__kw_2(__kw_2(__VA_ARGS__))))
#define __kw_step(x, ...) __kw_long(x) __VA_OPT__(, __kw_again __kw_parens (__VA_ARGS__))
#define __kw_again() __kw_step
/* Up to 64 of them: more don't compile. */
#define __kw_each(...) __kw_1(__kw_step(__VA_ARGS__))
/* The first, the process, is read as an int. */
#define __kw_ptrace(pid, ...) pid __VA_OPT__(, __kw_each(__VA_ARGS__))
#endif
