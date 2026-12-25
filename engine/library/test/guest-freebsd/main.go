// What the tests need from a program that a shell can't do: a child started as Go, Python and dash start one, with vfork; a crash; a file that stays open
// while it is renamed; a socket address; a race between threads; and calls that take long, for a snapshot in the middle of them.
package main

import (
	"fmt"
	"net"
	"os"
	"os/exec"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

func main() {
	switch os.Args[1] {
	case "unknown": // setfib, which the library has no rule for. (A number that FreeBSD hasn't would end the program with SIGSYS.)
		syscall.Syscall(175, 1<<30, 0, 0)
	case "calls": // what a shell doesn't use, and a full device
		calls()
		os.Exit(200)
	case "spawn":
		if err := exec.Command("/bin/guest", "tick").Run(); err != nil {
			panic(err)
		}
	case "tick":
		for i := 0; ; i++ {
			os.WriteFile("/tmp/tick", []byte(fmt.Sprint(i)), 0o644)
			time.Sleep(2 * time.Millisecond)
		}
	case "crash":
		var p *int
		defer func() { recover(); syscallKill() }()
		*p = 1
	case "rename":
		f, _ := os.Create("/data/new")
		f.WriteString("one\n")
		f.Sync()
		os.Rename("/data/new", "/data/log")
		f.WriteString("two\n")
		if len(os.Args) > 2 {
			f.Sync()
			d, _ := os.Open("/data")
			d.Sync()
		}
	case "nameless": // it waits at a descriptor that no name is known of (posix_openpt), and then looks for a file in it
		fd, _, _ := syscall.Syscall(504, syscall.O_RDWR|syscall.O_NOCTTY, 0, 0)
		var n int32
		syscall.Syscall(syscall.SYS_IOCTL, fd, 0x4004740f, uintptr(unsafe.Pointer(&n))) // TIOCGPTN
		tty, _ := syscall.Open(fmt.Sprintf("/dev/pts/%d", n), syscall.O_RDWR|syscall.O_NOCTTY, 0)
		go func() { time.Sleep(20 * time.Millisecond); syscall.Write(tty, []byte("x")) }()
		b := make([]byte, 128)
		fmt.Println("ready")
		syscall.Read(int(fd), b)
		x := []byte("x\x00")
		syscall.Syscall6(499, fd, uintptr(unsafe.Pointer(&x[0])), 0, 0, 0, 0) // openat
	case "unread": // it writes what isn't in memory yet, and the pipe is full
		var p [2]int
		syscall.Pipe2(p[:], syscall.O_NONBLOCK)
		self, _ := os.Open("/bin/guest")
		m, _ := syscall.Mmap(int(self.Fd()), 0, 65536, syscall.PROT_READ, syscall.MAP_PRIVATE)
		for _, e := syscall.Write(p[1], make([]byte, 4096)); e == nil; _, e = syscall.Write(p[1], make([]byte, 4096)) {
		}
		syscall.SetNonblock(p[0], false)
		syscall.SetNonblock(p[1], false)
		go func() { time.Sleep(20 * time.Millisecond); syscall.Read(p[0], make([]byte, 65536)) }()
		fmt.Println("ready")
		syscall.Write(p[1], m[32768:33768])
	case "share": // a process that shares its descriptors with a child: what the child opens, it has too
		nap, path := syscall.Timespec{Nsec: 20e6}, []byte("/tmp/shared\x00")
		fmt.Println("ready")
		pid, _, _ := syscall.RawSyscall(251, 1<<4, 0, 0) // rfork(RFPROC), without RFFDG
		if pid == 0 {
			syscall.RawSyscall(240, uintptr(unsafe.Pointer(&nap)), 0, 0)
			fd, _, _ := syscall.RawSyscall(5, uintptr(unsafe.Pointer(&path[0])), 0x202, 0o644)
			syscall.RawSyscall(1, fd, 0, 0)
		}
		var st syscall.WaitStatus
		syscall.Wait4(int(pid), &st, 0, nil)
		syscall.Write(st.ExitStatus(), []byte("shared"))
	case "replace": // a thread that isn't the first starts another program, while others wait
		for i := 0; i < 3; i++ {
			go func() { runtime.LockOSThread(); pause() }()
		}
		time.Sleep(time.Millisecond)
		go func() {
			runtime.LockOSThread()
			syscall.Exec("/bin/sleep", []string{"sleep", "5"}, nil)
		}()
		runtime.LockOSThread()
		pause()
	case "dial":
		l, _ := net.Listen("tcp4", "127.0.0.1:7777")
		go func() { c, _ := l.Accept(); c.Write([]byte("hi")); c.Close() }()
		c, err := net.Dial("tcp4", "127.0.0.1:7777")
		if err != nil {
			panic(err)
		}
		b := make([]byte, 2)
		c.Read(b)
		fmt.Println(string(b))
	}
}

func pause() { var none [16]byte; syscall.Syscall(341, uintptr(unsafe.Pointer(&none)), 0, 0) } // sigsuspend

func syscallKill() { p, _ := os.FindProcess(os.Getpid()); p.Signal(os.Kill); time.Sleep(time.Second) }

func calls() {
	f, _ := os.Create("/tmp/calls")
	f.WriteString("read by preadv, sent by sendfile")
	b := make([]byte, 14)
	at := syscall.Iovec{Base: &b[0], Len: 14}
	call := func(n, a, b, c, d, e, f, g uintptr) uintptr {
		r, _, _ := syscall.Syscall9(n, a, b, c, d, e, f, g, 0, 0)
		return r
	}
	call(289, f.Fd(), uintptr(unsafe.Pointer(&at)), 1, 0, 0, 0, 0)
	two, _ := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
	syscall.Sendmsg(two[0], []byte("by recvmsg"), nil, nil, 0)
	syscall.Recvmsg(two[1], b, nil, 0)
	other := call(92, f.Fd(), 0, 20, 0, 0, 0, 0) // fcntl, F_DUPFD
	syscall.Write(int(other), []byte("!"))
	var one [2]int
	syscall.Pipe2(one[:], 0)
	syscall.Write(one[1], []byte("piped"))
	call(393, f.Fd(), uintptr(two[0]), 0, 5, 0, 0, 0) // sendfile
	full, _ := os.OpenFile("/dev/full", os.O_WRONLY, 0)
	full.WriteString("no room")
}
