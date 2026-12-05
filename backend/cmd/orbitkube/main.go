// Command orbitkube runs the OrbitKube ground control plane (digital-twin
// mode) and serves the mission console API on :8080.
package main

import (
	"flag"
	"io/fs"
	"log"
	"net/http"
	"os"

	"orbitkube/internal/server"
)

func main() {
	addr := flag.String("addr", ":8080", "listen address")
	ui := flag.String("ui", "", "directory with built web UI to serve (optional)")
	flag.Parse()
	srv := &server.Server{S: server.NewSession()}
	if *ui != "" {
		srv.UI = os.DirFS(*ui)
		if _, err := fs.Stat(srv.UI, "index.html"); err != nil {
			log.Fatalf("ui dir %s has no index.html", *ui)
		}
	}
	log.Printf("OrbitKube control plane listening on %s", *addr)
	log.Fatal(http.ListenAndServe(*addr, srv.Handler()))
}
