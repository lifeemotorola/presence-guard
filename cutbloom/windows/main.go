// CutBloom Windows launcher. AGPL-3.0-only; see LICENSE.md in the package.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const liveEditor = "https://lifeemotorola.github.io/presence-guard/cutbloom-live/"
const liveMarker = liveEditor + "version.json"

const contentSecurityPolicy = "default-src 'self'; " +
	"script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; " +
	"style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; " +
	"font-src 'self' data:; connect-src 'self' blob:; worker-src 'self' blob:; " +
	"object-src 'none'; base-uri 'none'; frame-ancestors 'none'"

// All files in the portable bundle have simple ASCII names. Restricting path
// components as well as using os.Root prevents access outside the app folder.
func safeAssetName(requestPath string) (string, bool) {
	if requestPath == "/" {
		return "index.html", true
	}
	if !strings.HasPrefix(requestPath, "/") || strings.Contains(requestPath, `\`) {
		return "", false
	}
	parts := strings.Split(strings.TrimPrefix(requestPath, "/"), "/")
	for _, part := range parts {
		if part == "" || strings.HasPrefix(part, ".") {
			return "", false
		}
		for _, char := range part {
			if !((char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') ||
				(char >= '0' && char <= '9') || char == '-' || char == '_' || char == '.') {
				return "", false
			}
		}
	}
	return filepath.FromSlash(strings.Join(parts, "/")), true
}

func contentType(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".html":
		return "text/html; charset=utf-8"
	case ".js":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".json":
		return "application/json; charset=utf-8"
	case ".png":
		return "image/png"
	case ".woff2":
		return "font/woff2"
	case ".zip":
		return "application/zip"
	case ".txt", ".md":
		return "text/plain; charset=utf-8"
	default:
		return "application/octet-stream"
	}
}

func assetHandler(root *os.Root, expectedHost string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Security-Policy", contentSecurityPolicy)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		if r.Host != expectedHost {
			http.Error(w, "Invalid host", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		name, ok := safeAssetName(r.URL.Path)
		if !ok {
			http.NotFound(w, r)
			return
		}
		file, err := root.Open(name)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer file.Close()
		info, err := file.Stat()
		if err != nil || !info.Mode().IsRegular() {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", contentType(name))
		http.ServeContent(w, r, info.Name(), info.ModTime(), file)
	})
}

func openBrowser(address string) error {
	if runtime.GOOS != "windows" {
		return errors.New("automatic browser launch is available on Windows")
	}
	root := os.Getenv("SystemRoot")
	if root == "" {
		return errors.New("Windows system directory is unavailable")
	}
	return exec.Command(filepath.Join(root, "System32", "rundll32.exe"), "url.dll,FileProtocolHandler", address).Start()
}

// The online URL is fixed in the executable; a response cannot redirect the
// launcher or select another site. An unavailable or malformed marker simply
// leaves the user on their included offline copy.
func liveSiteAvailable(marker string, client *http.Client) bool {
	copyClient := *client
	copyClient.Timeout = 6 * time.Second
	copyClient.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	request, err := http.NewRequest(http.MethodGet, marker+"?check="+strconv.FormatInt(time.Now().UnixMilli(), 10), nil)
	if err != nil {
		return false
	}
	request.Header.Set("Cache-Control", "no-cache")
	request.Header.Set("Accept", "application/json")
	response, err := copyClient.Do(request)
	if err != nil {
		return false
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return false
	}
	var result struct {
		App     string `json:"app"`
		Version string `json:"version"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 4096)).Decode(&result); err != nil || result.App != "cutbloom" || len(result.Version) != 24 {
		return false
	}
	for _, char := range result.Version {
		if !((char >= '0' && char <= '9') || (char >= 'a' && char <= 'f')) {
			return false
		}
	}
	return true
}

func liveEditorURL(now time.Time) string {
	return liveEditor + "?updated=" + strconv.FormatInt(now.UnixMilli(), 10)
}

func run(noBrowser, offline bool) error {
	executable, err := os.Executable()
	if err != nil {
		return err
	}
	appDir := filepath.Join(filepath.Dir(executable), "app")
	root, err := os.OpenRoot(appDir)
	if err != nil {
		return fmt.Errorf("app files were not found. Extract the whole ZIP before running CutBloom: %w", err)
	}
	defer root.Close()
	for _, name := range []string{"index.html", "sample-photo.png", "ai-assets/resources.json"} {
		info, err := root.Stat(filepath.FromSlash(name))
		if err != nil || !info.Mode().IsRegular() {
			return fmt.Errorf("app files are incomplete (%s). Extract the whole ZIP and try again", name)
		}
	}
	if !noBrowser && !offline {
		fmt.Println("Checking for the latest CutBloom editor online...")
		if liveSiteAvailable(liveMarker, http.DefaultClient) {
			if err := openBrowser(liveEditorURL(time.Now())); err == nil {
				fmt.Println("Opened the latest online editor. Your images stay on your computer.")
				return nil
			}
			fmt.Println("Could not open the online editor. Starting the included copy instead.")
		} else {
			fmt.Println("The online editor is unavailable. Starting the included copy instead.")
		}
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return fmt.Errorf("could not start the local workspace: %w", err)
	}
	address := "http://" + listener.Addr().String() + "/"
	server := &http.Server{
		Handler:           assetHandler(root, listener.Addr().String()),
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    16 * 1024,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
	}()
	fmt.Println("CutBloom is ready:", address)
	fmt.Println("Keep this window open while editing. Close it to stop CutBloom.")
	if !noBrowser {
		if err := openBrowser(address); err != nil {
			fmt.Println("Could not open your browser automatically. Copy the address above into Chrome or Edge.")
		}
	}
	err = server.Serve(listener)
	if err != nil && !errors.Is(err, http.ErrServerClosed) && !errors.Is(err, fs.ErrClosed) {
		return err
	}
	return nil
}

func main() {
	noBrowser := flag.Bool("no-browser", false, "start without opening a browser")
	offline := flag.Bool("offline", false, "use the included offline copy")
	flag.Parse()
	if err := run(*noBrowser, *offline); err != nil {
		fmt.Fprintln(os.Stderr, "CutBloom could not start:", err)
		if !*noBrowser {
			fmt.Fprintln(os.Stderr, "Press Enter to close this window.")
			_, _ = fmt.Scanln()
		}
		os.Exit(1)
	}
}
