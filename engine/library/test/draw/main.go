// SPDX-License-Identifier: MIT
// What a program draws from its kernel: bytes as Go's crypto/rand gets them (on Linux without a system call, vDSO), a port, and the address of its stack.
package main

import (
	"crypto/rand"
	"fmt"
	"net"
	"os"
	"time"
	"unsafe"
)

func main() {
	b := make([]byte, 8)
	rand.Read(b)
	for i := 0; ; i++ {
		l, err := net.Listen("tcp4", ":0")
		if err != nil {
			panic(err)
		}
		fmt.Printf("%x %d %x\n", b, l.Addr().(*net.TCPAddr).Port, uintptr(unsafe.Pointer(unsafe.StringData(os.Args[0]))))
		l.Close()
		if len(os.Args) > 1 {
			return
		}
		time.Sleep(5 * time.Millisecond)
		rand.Read(b)
	}
}
