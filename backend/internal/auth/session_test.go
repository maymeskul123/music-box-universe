package auth

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func loginRequest(m *Manager, ip, password string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(
		http.MethodPost,
		"/api/auth/login",
		strings.NewReader(`{"password":"`+password+`"}`),
	)
	req.Header.Set("CF-Connecting-IP", ip)

	rec := httptest.NewRecorder()
	m.login(rec, req)
	return rec
}

func TestLoginRateLimitBlocksSixthAttempt(t *testing.T) {
	m := NewManager("correct-password", "test-secret", true)

	for i := 1; i <= loginMaxAttempts; i++ {
		rec := loginRequest(m, "203.0.113.10", "wrong-password")
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: expected 401, got %d", i, rec.Code)
		}
	}

	rec := loginRequest(m, "203.0.113.10", "wrong-password")
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("sixth attempt: expected 429, got %d", rec.Code)
	}

	if rec.Header().Get("Retry-After") == "" {
		t.Fatal("expected Retry-After header")
	}
}

func TestLoginRateLimitIsPerIP(t *testing.T) {
	m := NewManager("correct-password", "test-secret", true)

	for i := 0; i < loginMaxAttempts; i++ {
		loginRequest(m, "203.0.113.10", "wrong-password")
	}

	rec := loginRequest(m, "203.0.113.11", "wrong-password")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("different IP: expected 401, got %d", rec.Code)
	}
}

func TestSuccessfulLoginClearsAttempts(t *testing.T) {
	m := NewManager("correct-password", "test-secret", true)

	rec := loginRequest(m, "203.0.113.10", "wrong-password")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("wrong password: expected 401, got %d", rec.Code)
	}

	rec = loginRequest(m, "203.0.113.10", "correct-password")
	if rec.Code != http.StatusOK {
		t.Fatalf("correct password: expected 200, got %d", rec.Code)
	}

	for i := 1; i <= loginMaxAttempts; i++ {
		rec = loginRequest(m, "203.0.113.10", "wrong-password")
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d after successful login: expected 401, got %d", i, rec.Code)
		}
	}

	rec = loginRequest(m, "203.0.113.10", "wrong-password")
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("sixth attempt after reset: expected 429, got %d", rec.Code)
	}
}

func TestExpiredWindowAllowsLoginAttempt(t *testing.T) {
	m := NewManager("correct-password", "test-secret", true)

	m.loginAttempts["203.0.113.10"] = loginAttempt{
		count:       loginMaxAttempts,
		windowStart: time.Now().Add(-loginWindow),
	}

	rec := loginRequest(m, "203.0.113.10", "wrong-password")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expired window: expected 401, got %d", rec.Code)
	}
}
