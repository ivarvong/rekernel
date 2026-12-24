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
	case "unknown": // sendmmsg, which the library has no rule for
		syscall.Syscall6(269, ^uintptr(0), 0, 0, 0, 0, 0)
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
	case "nameless": // it waits at a descriptor that no name is known of, and then looks for a file in it
		runtime.LockOSThread()
		mask := uint64(1) << (syscall.SIGWINCH - 1)
		syscall.RawSyscall6(135, 0, uintptr(unsafe.Pointer(&mask)), 0, 8, 0, 0)                   // rt_sigprocmask
		fd, _, _ := syscall.Syscall6(74, ^uintptr(0), uintptr(unsafe.Pointer(&mask)), 8, 0, 0, 0) // signalfd4
		go func() { time.Sleep(20 * time.Millisecond); syscall.Tgkill(os.Getpid(), os.Getpid(), syscall.SIGWINCH) }()
		b := make([]byte, 128)
		fmt.Println("ready")
		syscall.Read(int(fd), b)
		syscall.Openat(int(fd), "x", 0, 0)
	case "unread": // it writes what isn't in memory yet, and the pipe is full
		var p [2]int
		syscall.Pipe2(p[:], 0)
		self, _ := os.Open("/bin/guest")
		m, _ := syscall.Mmap(int(self.Fd()), 4096, 4096, syscall.PROT_READ, syscall.MAP_PRIVATE)
		syscall.Write(p[1], make([]byte, 65536))
		go func() { time.Sleep(20 * time.Millisecond); syscall.Read(p[0], make([]byte, 65536)) }()
		fmt.Println("ready")
		syscall.Write(p[1], m[:1000])
	case "share": // a process that shares its descriptors with a child: what the child opens, it has too
		nap, path := syscall.Timespec{Nsec: 20e6}, []byte("/tmp/shared\x00")
		fmt.Println("ready")
		pid, _, _ := syscall.RawSyscall6(220, 0x400|uintptr(syscall.SIGCHLD), 0, 0, 0, 0, 0) // clone with CLONE_FILES
		if pid == 0 {
			syscall.RawSyscall(101, uintptr(unsafe.Pointer(&nap)), 0, 0)
			fd, _, _ := syscall.RawSyscall6(56, ^uintptr(99), uintptr(unsafe.Pointer(&path[0])), 0o102, 0o644, 0, 0)
			syscall.RawSyscall(94, fd, 0, 0)
		}
		var st syscall.WaitStatus
		syscall.Wait4(int(pid), &st, 0, nil)
		syscall.Write(st.ExitStatus(), []byte("shared"))
	case "replace": // a thread that isn't the first starts another program, while others wait
		for i := 0; i < 3; i++ {
			go func() { runtime.LockOSThread(); syscall.Pause() }()
		}
		time.Sleep(time.Millisecond)
		go func() {
			runtime.LockOSThread()
			syscall.Exec("/bin/busybox", []string{"sleep", "5"}, nil)
		}()
		runtime.LockOSThread()
		syscall.Pause()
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

func syscallKill() { p, _ := os.FindProcess(os.Getpid()); p.Signal(os.Kill); time.Sleep(time.Second) }

func calls() {
	f, _ := os.Create("/tmp/calls")
	f.WriteString("read by preadv2, sent by splice")
	b := make([]byte, 15)
	at := syscall.Iovec{Base: &b[0], Len: 15}
	call := func(n, a, b, c, d, e, f uintptr) uintptr { r, _, _ := syscall.Syscall6(n, a, b, c, d, e, f); return r }
	call(286, f.Fd(), uintptr(unsafe.Pointer(&at)), 1, 0, 0, 0)
	two, _ := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
	syscall.Sendmsg(two[0], []byte("by recvmsg"), nil, nil, 0)
	syscall.Recvmsg(two[1], b, nil, 0)
	other := call(25, f.Fd(), 0, 20, 0, 0, 0) // fcntl, F_DUPFD
	syscall.Write(int(other), []byte("!"))
	var one, copy [2]int
	syscall.Pipe2(one[:], 0)
	syscall.Pipe2(copy[:], 0)
	syscall.Write(one[1], []byte("piped"))
	call(77, uintptr(one[0]), uintptr(copy[1]), 5, 0, 0, 0) // tee
	call(76, uintptr(one[0]), 0, uintptr(two[0]), 0, 5, 0)  // splice
	call(71, uintptr(two[0]), f.Fd(), 0, 5, 0, 0)           // sendfile
	full, _ := os.OpenFile("/dev/full", os.O_WRONLY, 0)
	full.WriteString("no room")
}
