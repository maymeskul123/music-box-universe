package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	cookieName = "owner_session"
	sessionTTL = 30 * 24 * time.Hour
)

const (
	loginMaxAttempts = 5
	loginWindow      = 15 * time.Minute
)

type loginAttempt struct {
	count       int
	windowStart time.Time
}

type Manager struct {
	password     string
	secret       []byte
	secureCookie bool

	loginMu       sync.Mutex
	loginAttempts map[string]loginAttempt
}

func NewManager(password, secret string, secureCookie bool) *Manager {
	return &Manager{
		password:      password,
		secret:        []byte(secret),
		secureCookie:  secureCookie,
		loginAttempts: make(map[string]loginAttempt),
	}
}

func (m *Manager) signature(payload string) string {
	mac := hmac.New(sha256.New, m.secret)
	mac.Write([]byte(payload))
	return hex.EncodeToString(mac.Sum(nil))
}

func (m *Manager) createToken() string {
	expires := strconv.FormatInt(time.Now().Add(sessionTTL).Unix(), 10)
	return expires + "." + m.signature(expires)
}

func (m *Manager) validToken(token string) bool {
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return false
	}

	expires, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || time.Now().Unix() >= expires {
		return false
	}

	expected := m.signature(parts[0])
	return subtle.ConstantTimeCompare(
		[]byte(parts[1]),
		[]byte(expected),
	) == 1
}

func (m *Manager) IsAuthenticated(r *http.Request) bool {
	cookie, err := r.Cookie(cookieName)
	if err != nil {
		return false
	}
	return m.validToken(cookie.Value)
}

func (m *Manager) setCookie(w http.ResponseWriter, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    value,
		Path:     "/",
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   m.secureCookie,
		SameSite: http.SameSiteLaxMode,
	})
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func (m *Manager) Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/auth/login", m.login)
	mux.HandleFunc("POST /api/auth/logout", m.logout)
	mux.HandleFunc("GET /api/auth/session", m.session)
}

// clientIP uses Cloudflare's client IP header when the request
// comes through the Pages proxy. RemoteAddr is the fallback.
func clientIP(r *http.Request) string {
	if ip := strings.TrimSpace(r.Header.Get("CF-Connecting-IP")); ip != "" {
		return ip
	}

	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil {
		return host
	}

	return r.RemoteAddr
}

func (m *Manager) allowLoginAttempt(ip string) (bool, int) {
	m.loginMu.Lock()
	defer m.loginMu.Unlock()

	now := time.Now()

	// Remove expired entries to prevent unbounded growth.
	for key, attempt := range m.loginAttempts {
		if now.Sub(attempt.windowStart) >= loginWindow {
			delete(m.loginAttempts, key)
		}
	}

	attempt, exists := m.loginAttempts[ip]
	if !exists || now.Sub(attempt.windowStart) >= loginWindow {
		attempt = loginAttempt{windowStart: now}
	}

	if attempt.count >= loginMaxAttempts {
		retryAfter := int(time.Until(attempt.windowStart.Add(loginWindow)).Seconds())
		if retryAfter < 1 {
			retryAfter = 1
		}
		return false, retryAfter
	}

	// Check and increment atomically to prevent concurrent bypasses.
	attempt.count++
	m.loginAttempts[ip] = attempt

	return true, 0
}

func (m *Manager) clearLoginAttempts(ip string) {
	m.loginMu.Lock()
	defer m.loginMu.Unlock()

	delete(m.loginAttempts, ip)
}

func (m *Manager) login(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r)

	if allowed, retryAfter := m.allowLoginAttempt(ip); !allowed {
		w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
		writeJSON(w, http.StatusTooManyRequests, map[string]string{
			"error": "Too many login attempts. Try again later.",
		})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 4096)

	var request struct {
		Password string `json:"password"`
	}

	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error": "Invalid request",
		})
		return
	}

	if subtle.ConstantTimeCompare(
		[]byte(request.Password),
		[]byte(m.password),
	) != 1 {
		writeJSON(w, http.StatusUnauthorized, map[string]string{
			"error": "Invalid password",
		})
		return
	}

	m.clearLoginAttempts(ip)
	m.setCookie(w, m.createToken(), int(sessionTTL.Seconds()))

	writeJSON(w, http.StatusOK, map[string]bool{
		"authenticated": true,
	})
}

func (m *Manager) logout(w http.ResponseWriter, r *http.Request) {
	m.setCookie(w, "", -1)

	writeJSON(w, http.StatusOK, map[string]bool{
		"authenticated": false,
	})
}

func (m *Manager) session(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{
		"authenticated": m.IsAuthenticated(r),
	})
}

func (m *Manager) Require(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !m.IsAuthenticated(r) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{
				"error": "Authentication required",
			})
			return
		}

		next.ServeHTTP(w, r)
	})
}
