// SPDX-License-Identifier: MIT
// What Alpine's sqlite3 needs of libreadline.so.8, without readline itself: a line from the terminal, with no history. So the page has to hand out neither readline, which is GPL-3.0, nor ncurses.
typedef unsigned long size_t;
extern long read(int, void *, size_t), write(int, const void *, size_t);
extern void *malloc(size_t), *realloc(void *, size_t);
extern size_t strlen(const char *);
char *rl_readline_name = "", *rl_line_buffer = "";
void *rl_attempted_completion_function, *rl_completion_entry_function, *rl_completer_word_break_characters, *rl_basic_word_break_characters;
int rl_completion_append_character, rl_attempted_completion_over;
char *readline(const char *prompt) {
	size_t n = 0, room = 256;
	char *line = malloc(room), c;
	if (prompt) write(1, prompt, strlen(prompt));
	for (;;) {
		if (read(0, &c, 1) != 1) { if (!n) return 0; break; }
		if (c == '\n') break;
		if (n + 2 > room) line = realloc(line, room *= 2);
		line[n++] = c;
	}
	line[n] = 0;
	return line;
}
void add_history(const char *s) { (void)s; }
int read_history(const char *f) { (void)f; return 0; }
int write_history(const char *f) { (void)f; return 0; }
void stifle_history(int n) { (void)n; }
char **rl_completion_matches(const char *s, void *f) { (void)s; (void)f; return 0; }
