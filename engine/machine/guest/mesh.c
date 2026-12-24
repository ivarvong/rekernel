// SPDX-License-Identifier: MIT
// A guest that does everything a deterministic machine finds hard, at once: threads that race on purpose, timers, entropy,
// TCP between machines, and a file that is appended to and fsynced. What it prints depends on all of it.
//   mesh <me> <nodes> <messages> <dir>      node i is 10.0.0.(i+1), port 7000; nodes=1 talks to itself over loopback
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/tcp.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/random.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>

static int me, nodes, total, logfd;
static volatile long racy;               // read, think, write: loses updates when preempted in between
static long safe, got, sent, resent;
static unsigned long order = 14695981039346656037UL; // of (peer, seq) as they arrive: the schedule in one number
static pthread_mutex_t mu = PTHREAD_MUTEX_INITIALIZER;
static unsigned char seen[16][65536];

struct msg { unsigned magic, from, seq, len; unsigned long nonce; };

static unsigned long now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1000000000UL + t.tv_nsec; }
static void mix(unsigned long x) { for (int i = 0; i < 8; i++, x >>= 8) order = (order ^ (x & 255)) * 1099511628211UL; }
static int all(int fd, void *p, size_t n, int wr) {
	for (size_t o = 0; o < n;) {
		ssize_t r = wr ? send(fd, (char *)p + o, n - o, MSG_NOSIGNAL) : recv(fd, (char *)p + o, n - o, 0);
		if (r <= 0) return -1;
		o += r;
	}
	return 0;
}
static void *spin(void *a) {
	for (int i = 0; i < 200000; i++) {
		long v = racy;
		for (volatile int k = 0; k < (i & 7); k++);
		racy = v + 1;
		if (!(i & 1023)) { pthread_mutex_lock(&mu); safe++; pthread_mutex_unlock(&mu); }
	}
	return a;
}
static void *serve(void *a) {
	int fd = (long)a;
	struct msg m;
	static __thread char buf[70000];
	while (!all(fd, &m, sizeof m, 0) && m.magic == 0x4d455348 && m.len <= sizeof buf && !all(fd, buf, m.len, 0)) {
		pthread_mutex_lock(&mu);
		if (!seen[m.from][m.seq]) {
			seen[m.from][m.seq] = 1;
			got++;
			mix(m.from); mix(m.seq); mix(m.nonce);
			write(logfd, &m, sizeof m); write(logfd, buf, m.len);
			if (got % 8 == 0) fsync(logfd);
		} else resent++;
		pthread_mutex_unlock(&mu);
		if (all(fd, &m.nonce, 8, 1)) break;
	}
	close(fd);
	return 0;
}
static void *listener(void *a) {
	int s = socket(AF_INET, SOCK_STREAM, 0), on = 1;
	struct sockaddr_in at = { .sin_family = AF_INET, .sin_port = htons(7000) };
	setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
	if (bind(s, (void *)&at, sizeof at) || listen(s, 16)) { perror("listen"); exit(1); }
	for (;;) {
		int c = accept(s, 0, 0);
		if (c < 0) continue;
		setsockopt(c, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on);
		pthread_t t;
		pthread_create(&t, 0, serve, (void *)(long)c);
		pthread_detach(t);
	}
	return a;
}
static void *client(void *a) {
	int peer = (long)a, s = -1, on = 1;
	struct sockaddr_in to = { .sin_family = AF_INET, .sin_port = htons(7000) };
	char ip[32];
	snprintf(ip, sizeof ip, nodes == 1 ? "127.0.0.1" : "10.0.0.%d", peer + 1);
	inet_pton(AF_INET, ip, &to.sin_addr);
	static __thread char buf[70000];
	for (int i = 0; i < total; i++) {
		struct msg m = { 0x4d455348, me, i, 0, 0 };
		getrandom(&m.nonce, 8, 0);
		m.len = m.nonce % (i % 16 ? 700 : 20000);
		getrandom(buf, m.len > 256 ? 256 : m.len, 0);
		for (;;) {
			unsigned long ack;
			if (s < 0) {
				struct timeval tv = { 0, 400000 };
				s = socket(AF_INET, SOCK_STREAM, 0);
				setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
				setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
				setsockopt(s, IPPROTO_TCP, TCP_NODELAY, &on, sizeof on);
				if (connect(s, (void *)&to, sizeof to)) { close(s); s = -1; usleep(20000 + m.nonce % 30000); continue; }
			}
			if (!all(s, &m, sizeof m, 1) && !all(s, buf, m.len, 1) && !all(s, &ack, 8, 0) && ack == m.nonce) break;
			close(s); s = -1;
		}
		__atomic_add_fetch(&sent, 1, __ATOMIC_RELAXED);
		if (!(i & 7)) usleep(m.nonce >> 50);
	}
	close(s);
	return 0;
}
int main(int c, char **v) {
	if (c < 5) return 2;
	me = atoi(v[1]); nodes = atoi(v[2]); total = atoi(v[3]);
	signal(SIGPIPE, SIG_IGN);
	char path[256];
	snprintf(path, sizeof path, "%s/log%d", v[4], me);
	logfd = open(path, O_CREAT | O_RDWR | O_APPEND, 0644);
	if (logfd < 0) { perror(path); return 1; }
	printf("mesh %d: %ld bytes in the log\n", me, (long)lseek(logfd, 0, SEEK_END));
	pthread_t l, t[4], p[16];
	int peers = 0;
	pthread_create(&l, 0, listener, 0);
	for (int i = 0; i < 4; i++) pthread_create(&t[i], 0, spin, 0);
	for (int i = 0; i < nodes; i++) if (i != me || nodes == 1) pthread_create(&p[peers++], 0, client, (void *)(long)i);
	for (int i = 0; i < 4; i++) pthread_join(t[i], 0);
	printf("mesh %d: racy %ld of 800000, safe %ld\n", me, racy, safe);
	fflush(stdout);
	for (int i = 0; i < peers; i++) pthread_join(p[i], 0);
	for (long want = (long)peers * total;;) {
		pthread_mutex_lock(&mu);
		long g = got;
		pthread_mutex_unlock(&mu);
		if (g >= want) break;
		usleep(5000);
	}
	pthread_mutex_lock(&mu);
	fsync(logfd);
	printf("mesh %d: done sent %ld got %ld again %ld order %016lx log %ld at %lu us\n", me, sent, got, resent, order, (long)lseek(logfd, 0, SEEK_END), now() / 1000);
	fflush(stdout);
	pthread_mutex_unlock(&mu);
	for (;;) pause(); // peers may still need our acks
}
