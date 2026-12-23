package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"time"

	"github.com/maymeskul123/music-box-universe/backend/internal/config"
	"github.com/maymeskul123/music-box-universe/backend/internal/database"
	"github.com/maymeskul123/music-box-universe/backend/internal/handlers"
)

type HealthResponse struct {
	Status   string `json:"status"`
	Service  string `json:"service"`
	Database string `json:"database"`
}

func main() {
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

	giftHandler := handlers.NewGiftHandler(db, cfg.DevUserID)
	giftHandler.Register(mux)

	server := &http.Server{
		Addr:              "127.0.0.1:8080",
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}

	log.Println("Music Box API starting on http://127.0.0.1:8080")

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
