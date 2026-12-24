package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRequireProxySecret(t *testing.T) {
	const secret = "test-secret"

	handler := requireProxySecret(secret, http.HandlerFunc(
		func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
		},
	))

	tests := []struct {
		name       string
		header     string
		wantStatus int
	}{
		{
			name:       "missing secret",
			header:     "",
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "wrong secret",
			header:     "wrong-secret",
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "valid secret",
			header:     secret,
			wantStatus: http.StatusOK,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/api/health", nil)
			if tt.header != "" {
				req.Header.Set("X-Internal-Proxy-Secret", tt.header)
			}

			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Fatalf("got status %d, want %d", rec.Code, tt.wantStatus)
			}
		})
	}
}
