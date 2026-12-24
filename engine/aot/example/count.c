// Counts the words of its input, and puts the number on the disk before it says so.
#include <ctype.h>
#include <fcntl.h>
#include <stdio.h>
#include <unistd.h>

int main(int argc, char **argv) {
	long words = 0;
	for (int c, in = 0; (c = getchar()) != EOF; in = !isspace(c)) words += !in && !isspace(c);
	int f = open(argv[1], O_WRONLY | O_CREAT | O_TRUNC, 0644);
	if (argc != 2 || f < 0 || dprintf(f, "%ld\n", words) < 0 || fsync(f)) { perror("count"); return 1; }
	printf("%ld words\n", words);
	return 0;
}
