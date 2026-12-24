// Computes on goroutines, which have stacks of their own. One function does three times as much as the other.
package main

func main() {
	done := make(chan uint32)
	for i := 0; i < 4; i++ {
		go func() { done <- light() + heavy() }()
		<-done
	}
}

//go:noinline
func leaf(n uint32) (a uint32) {
	for i := uint32(0); i < n; i++ {
		a = a*31 + i
	}
	return
}

//go:noinline
func light() uint32 { return leaf(100_000) + 1 }

//go:noinline
func heavy() uint32 { return leaf(300_000) + 2 }
