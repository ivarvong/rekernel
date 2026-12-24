// A test that fails now and then. The bug is in Config: two threads can both find that nothing is loaded.
package flaky

import (
	"os"
	"sync"
	"testing"
)

var (
	config string
	loaded int
	mu     sync.Mutex
)

func Config() string {
	if os.Getenv("FIXED") != "" {
		mu.Lock()
		defer mu.Unlock()
	}
	if config == "" {
		b, err := os.ReadFile("/etc/app.conf")
		if err != nil {
			panic(err)
		}
		loaded++
		config = string(b)
	}
	return config
}

func TestConfigIsLoadedOnce(t *testing.T) {
	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() { defer wg.Done(); Config() }()
	}
	wg.Wait()
	if loaded != 1 {
		t.Fatalf("loaded %d times", loaded)
	}
}
