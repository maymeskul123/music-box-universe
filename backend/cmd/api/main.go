package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/maymeskul123/music-box-universe/backend/internal/auth"
	"github.com/maymeskul123/music-box-universe/backend/internal/config"
	"github.com/maymeskul123/music-box-universe/backend/internal/database"
	"github.com/maymeskul123/music-box-universe/backend/internal/handlers"
	"github.com/maymeskul123/music-box-universe/backend/internal/storage"
)

type HealthResponse struct {
	Status   string `json:"status"`
	Service  string `json:"service"`
	Database string `json:"database"`
}

func main() {
	proxySecret := os.Getenv("INTERNAL_PROXY_SECRET")
	if proxySecret == "" {
		log.Fatal("INTERNAL_PROXY_SECRET is required")
	}

	cfg, err := config.Load()
	if err != nil {
		log.Fatal(err)
	}

	db, err := database.Connect(cfg)
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()

	if err := database.Ping(db); err != nil {
		log.Fatal(err)
	}

	b2Store, err := storage.New(
		cfg.B2Endpoint,
		cfg.B2Region,
		cfg.B2Bucket,
		cfg.B2KeyID,
		cfg.B2ApplicationKey,
	)
	if err != nil {
		log.Fatalf("B2 initialization failed: %v", err)
	}
	_ = b2Store

	log.Println("Backblaze B2 storage client initialized")

	mux := http.NewServeMux()

	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
		defer cancel()

		response := HealthResponse{
			Status:   "ok",
			Service:  "music-box-api",
			Database: "connected",
		}

		if err := db.PingContext(ctx); err != nil {
			response.Status = "error"
			response.Database = "disconnected"
			writeHealth(w, http.StatusServiceUnavailable, response)
			return
		}

		writeHealth(w, http.StatusOK, response)
	})

	ownerAuth := auth.NewManager(
		cfg.OwnerPassword,
		cfg.OwnerSessionSecret,
		os.Getenv("COOKIE_SECURE") != "false",
	)
	ownerAuth.Register(mux)

	giftHandler := handlers.NewGiftHandler(db, cfg.DevUserID, b2Store)
	giftHandler.Register(mux, ownerAuth.Require)

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	addr := "0.0.0.0:" + port

	server := &http.Server{
		Addr:              addr,
		Handler:           requireProxySecret(proxySecret, corsMiddleware(mux)),
		ReadHeaderTimeout: 5 * time.Second,
	}

	log.Printf("Music Box API starting on %s", addr)

	if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}

func writeHealth(w http.ResponseWriter, status int, response HealthResponse) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)

	if err := json.NewEncoder(w).Encode(response); err != nil {
		log.Printf("Health response error: %v", err)
	}
}

func corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")

		if origin == "https://music-box-universe.pages.dev" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		}

		if r.Method == http.MethodOptions {
			if origin != "https://music-box-universe.pages.dev" {
				http.Error(w, "Origin not allowed", http.StatusForbidden)
				return
			}

			w.WriteHeader(http.StatusNoContent)
			return
		}

		next.ServeHTTP(w, r)
	})
}

func requireProxySecret(secret string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		provided := r.Header.Get("X-Internal-Proxy-Secret")

		if subtle.ConstantTimeCompare(
			[]byte(provided),
			[]byte(secret),
		) != 1 {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}

		next.ServeHTTP(w, r)
	})
}
