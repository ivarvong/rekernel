// A small key-value server with a log. PUT /key stores the body, GET /key answers it.
//
// It has a bug, on purpose. To be fast, it flushes the log every 5 ms and not for every write, but it confirms a write at once.
// So a power cut can lose writes that a client was told are safe. With SAFE=1 it waits for the flush.
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"sync"
	"time"
)

type entry struct{ K, V string }

var (
	mu      sync.Mutex
	flushed = sync.NewCond(&mu)
	data    = map[string]string{}
	written int // writes in the log
	safe    int // of which so many are flushed
)

func main() {
	file, err := os.OpenFile(os.Args[1], os.O_CREATE|os.O_RDWR|os.O_APPEND, 0o644)
	if err != nil {
		log.Fatal(err)
	}
	for lines := bufio.NewScanner(file); lines.Scan(); {
		var e entry
		if json.Unmarshal(lines.Bytes(), &e) == nil {
			data[e.K] = e.V
		}
	}
	go func() {
		for range time.Tick(5 * time.Millisecond) {
			mu.Lock()
			n := written
			mu.Unlock()
			if n > safe {
				if err := file.Sync(); err != nil {
					log.Fatal(err)
				}
				mu.Lock()
				safe = n
				flushed.Broadcast()
				mu.Unlock()
			}
		}
	}()
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		defer mu.Unlock()
		if r.Method == "GET" {
			io.WriteString(w, data[r.URL.Path])
			return
		}
		data[r.URL.Path] = string(body)
		json.NewEncoder(file).Encode(entry{r.URL.Path, string(body)})
		written++
		for n := written; os.Getenv("SAFE") != "" && safe < n; {
			flushed.Wait()
		}
		io.WriteString(w, "ok\n")
	})
	fmt.Println("ready with", len(data), "keys")
	log.Fatal(http.ListenAndServe(":8080", nil))
}
