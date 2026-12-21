package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestAssetHandlerRestrictsFilesAndMethods(t *testing.T) {
	directory := t.TempDir()
	if err := os.WriteFile(filepath.Join(directory, "index.html"), []byte("hello"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(directory, "assets"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, "assets", "app.js"), []byte("export {}"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, ".private"), []byte("secret"), 0600); err != nil {
		t.Fatal(err)
	}
	root, err := os.OpenRoot(directory)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	const host = "127.0.0.1:12345"
	handler := assetHandler(root, host)
	tests := []struct {
		name, method, target, host string
		status                     int
		body                       string
	}{
		{"index", "GET", "/", host, 200, "hello"},
		{"script", "GET", "/assets/app.js", host, 200, "export {}"},
		{"head", "HEAD", "/index.html", host, 200, ""},
		{"query", "GET", "/index.html?v=1", host, 200, "hello"},
		{"missing", "GET", "/missing", host, 404, ""},
		{"directory", "GET", "/assets", host, 404, ""},
		{"hidden", "GET", "/.private", host, 404, ""},
		{"traversal", "GET", "/%2e%2e/secret.txt", host, 404, ""},
		{"encoded slash", "GET", "/assets%2f..%2fsecret.txt", host, 404, ""},
		{"backslash", "GET", "/assets%5capp.js", host, 404, ""},
		{"wrong host", "GET", "/", "example.com", 403, ""},
		{"post", "POST", "/", host, 405, ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, "http://"+host+tc.target, nil)
			req.Host = tc.host
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, req)
			if response.Code != tc.status {
				t.Fatalf("got status %d, want %d", response.Code, tc.status)
			}
			if tc.body != "" && response.Body.String() != tc.body {
				t.Fatalf("got body %q, want %q", response.Body.String(), tc.body)
			}
			if tc.method == "HEAD" && response.Body.Len() != 0 {
				t.Fatal("HEAD returned a body")
			}
			if !strings.Contains(response.Header().Get("Content-Security-Policy"), "connect-src 'self' blob:") {
				t.Fatal("missing restrictive content security policy")
			}
		})
	}
	request := httptest.NewRequest("GET", "http://"+host+"/assets/app.js", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if got := response.Header().Get("Content-Type"); got != "text/javascript; charset=utf-8" {
		t.Fatalf("wrong script content type: %s", got)
	}
}

func TestSafeAssetNames(t *testing.T) {
	for _, name := range []string{"/", "/ai-assets/resources.json", "/assets/index-Ab_12.js", "/licenses/NOTICE.txt"} {
		if _, ok := safeAssetName(name); !ok {
			t.Errorf("expected valid asset %q", name)
		}
	}
	for _, name := range []string{"../secret", "/../secret", "/.hidden", "/a//b", "/a/./b", `/a\b`, "/C:/secret"} {
		if _, ok := safeAssetName(name); ok {
			t.Errorf("expected rejected asset %q", name)
		}
	}
}

func TestLiveSiteAvailable(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Query().Get("check") == "" {
			t.Error("version check must be a cache-busting GET")
		}
		switch r.URL.Path {
		case "/valid":
			_, _ = w.Write([]byte(`{"app":"cutbloom","version":"0123456789abcdef01234567"}`))
		case "/wrong-app":
			_, _ = w.Write([]byte(`{"app":"other","version":"0123456789abcdef01234567"}`))
		case "/bad-version":
			_, _ = w.Write([]byte(`{"app":"cutbloom","version":"NOT-A-VALID-VERSION-0000"}`))
		case "/redirect":
			http.Redirect(w, r, "/valid", http.StatusFound)
		case "/large":
			_, _ = w.Write([]byte(strings.Repeat(" ", 4096) + `{"app":"cutbloom","version":"0123456789abcdef01234567"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	for _, tc := range []struct {
		path string
		want bool
	}{
		{"/valid", true}, {"/wrong-app", false}, {"/bad-version", false},
		{"/redirect", false}, {"/large", false}, {"/missing", false},
	} {
		t.Run(tc.path, func(t *testing.T) {
			if got := liveSiteAvailable(server.URL+tc.path, server.Client()); got != tc.want {
				t.Fatalf("got %v, want %v", got, tc.want)
			}
		})
	}
}

func TestLiveEditorURL(t *testing.T) {
	const want = "https://lifeemotorola.github.io/presence-guard/cutbloom-live/?updated=123"
	if got := liveEditorURL(time.UnixMilli(123)); got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}
