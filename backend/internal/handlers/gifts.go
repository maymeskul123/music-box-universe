package handlers

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"
)

type GiftHandler struct {
	db         *sql.DB
	userID     string
	audioStore AudioStore
}

func NewGiftHandler(db *sql.DB, userID string, audioStore AudioStore) *GiftHandler {
	return &GiftHandler{
		db:         db,
		userID:     userID,
		audioStore: audioStore,
	}
}

type CreateGiftRequest struct {
	Recipient string `json:"recipient"`
	Message   string `json:"message"`
	Mood      string `json:"mood"`
	Style     string `json:"style"`
	MusicName string `json:"musicName"`
}

type GiftResponse struct {
	ID        string    `json:"id"`
	Recipient string    `json:"recipient"`
	Message   string    `json:"message"`
	Mood      string    `json:"mood"`
	Style     string    `json:"style"`
	MusicName string    `json:"musicName,omitempty"`
	AudioURL  string    `json:"audioUrl,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
}

type CreateGiftResponse struct {
	Gift      GiftResponse `json:"gift"`
	Token     string       `json:"token"`
	PublicURL string       `json:"publicUrl"`
}

func (h *GiftHandler) Register(
	mux *http.ServeMux,
	protect func(http.Handler) http.Handler,
) {
	// Owner-only routes.
	mux.Handle("POST /api/gifts", protect(http.HandlerFunc(h.Create)))
	mux.Handle("GET /api/my/gifts", protect(http.HandlerFunc(h.ListMine)))
	mux.Handle("GET /api/my/gifts/{id}/audio", protect(http.HandlerFunc(h.GetMyAudio)))
	mux.Handle("POST /api/gifts/{id}/audio", protect(http.HandlerFunc(h.UploadAudio)))

	// Public gift links remain accessible without authentication.
	mux.HandleFunc("GET /api/gifts/{token}", h.GetPublic)
	mux.HandleFunc("GET /api/gifts/{token}/audio", h.GetPublicAudio)
}

// ListMine returns gifts belonging to the current development user.
func (h *GiftHandler) ListMine(w http.ResponseWriter, r *http.Request) {
	rows, err := h.db.QueryContext(
		r.Context(),
		`SELECT id, recipient, message, mood, style,
		        COALESCE(music_name, ''), created_at,
		        COALESCE(audio_object_key, '')
		 FROM gifts
		 WHERE user_id = $1
		 ORDER BY created_at DESC`,
		h.userID,
	)
	if err != nil {
		log.Printf("Gift list retrieval error: %v", err)
		writeError(w, http.StatusInternalServerError, "could not retrieve gifts")
		return
	}
	defer rows.Close()

	gifts := make([]GiftResponse, 0)

	for rows.Next() {
		var gift GiftResponse
		var audioKey string

		if err := rows.Scan(
			&gift.ID,
			&gift.Recipient,
			&gift.Message,
			&gift.Mood,
			&gift.Style,
			&gift.MusicName,
			&gift.CreatedAt,
			&audioKey,
		); err != nil {
			log.Printf("Gift list scan error: %v", err)
			writeError(w, http.StatusInternalServerError, "could not retrieve gifts")
			return
		}

		if audioKey != "" {
			gift.AudioURL = "/api/my/gifts/" + gift.ID + "/audio"
		}

		gifts = append(gifts, gift)
	}

	if err := rows.Err(); err != nil {
		log.Printf("Gift list iteration error: %v", err)
		writeError(w, http.StatusInternalServerError, "could not retrieve gifts")
		return
	}

	writeJSON(w, http.StatusOK, gifts)
}

func (h *GiftHandler) Create(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 64*1024)

	var req CreateGiftRequest

	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()

	if err := decoder.Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON request")
		return
	}

	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		writeError(w, http.StatusBadRequest, "request must contain one JSON object")
		return
	}

	req.Recipient = strings.TrimSpace(req.Recipient)
	req.Message = strings.TrimSpace(req.Message)
	req.Mood = strings.TrimSpace(req.Mood)
	req.Style = strings.TrimSpace(req.Style)
	req.MusicName = strings.TrimSpace(req.MusicName)

	if req.Recipient == "" || len([]rune(req.Recipient)) > 120 {
		writeError(w, http.StatusBadRequest, "recipient must contain 1-120 characters")
		return
	}

	if req.Message == "" || len([]rune(req.Message)) > 10000 {
		writeError(w, http.StatusBadRequest, "message must contain 1-10000 characters")
		return
	}

	if !validMood(req.Mood) {
		writeError(w, http.StatusBadRequest, "invalid mood")
		return
	}

	if !validStyle(req.Style) {
		writeError(w, http.StatusBadRequest, "invalid style")
		return
	}

	if len([]rune(req.MusicName)) > 255 {
		writeError(w, http.StatusBadRequest, "musicName is too long")
		return
	}

	token, tokenHash, err := generateToken()
	if err != nil {
		log.Printf("Token generation error: %v", err)
		writeError(w, http.StatusInternalServerError, "could not create gift")
		return
	}

	var gift GiftResponse

	err = h.db.QueryRowContext(
		r.Context(),
		`INSERT INTO gifts (
			user_id, recipient, message, mood, style,
			music_name, public_token_hash
		)
		VALUES ($1, $2, $3, $4, $5, NULLIF($6, ''), $7)
		RETURNING id, recipient, message, mood, style,
		          COALESCE(music_name, ''), created_at`,
		h.userID,
		req.Recipient,
		req.Message,
		req.Mood,
		req.Style,
		req.MusicName,
		tokenHash,
	).Scan(
		&gift.ID,
		&gift.Recipient,
		&gift.Message,
		&gift.Mood,
		&gift.Style,
		&gift.MusicName,
		&gift.CreatedAt,
	)

	if err != nil {
		log.Printf("Gift creation error: %v", err)
		writeError(w, http.StatusInternalServerError, "could not create gift")
		return
	}

	writeJSON(w, http.StatusCreated, CreateGiftResponse{
		Gift:      gift,
		Token:     token,
		PublicURL: "/api/gifts/" + token,
	})
}

func (h *GiftHandler) GetPublic(w http.ResponseWriter, r *http.Request) {
	token := r.PathValue("token")

	if len(token) < 20 || len(token) > 100 {
		writeError(w, http.StatusNotFound, "gift not found")
		return
	}

	hash := sha256.Sum256([]byte(token))

	var gift GiftResponse
	var audioKey string

	err := h.db.QueryRowContext(
		r.Context(),
		`SELECT id, recipient, message, mood, style,
		        COALESCE(music_name, ''), created_at,
		        COALESCE(audio_object_key, '')
		 FROM gifts
		 WHERE public_token_hash = $1`,
		hash[:],
	).Scan(
		&gift.ID,
		&gift.Recipient,
		&gift.Message,
		&gift.Mood,
		&gift.Style,
		&gift.MusicName,
		&gift.CreatedAt,
		&audioKey,
	)

	if audioKey != "" {
		gift.AudioURL = "/api/gifts/" + token + "/audio"
	}

	if errors.Is(err, sql.ErrNoRows) {
		writeError(w, http.StatusNotFound, "gift not found")
		return
	}

	if err != nil {
		log.Printf("Gift retrieval error: %v", err)
		writeError(w, http.StatusInternalServerError, "could not retrieve gift")
		return
	}

	writeJSON(w, http.StatusOK, gift)
}

func generateToken() (string, []byte, error) {
	randomBytes := make([]byte, 32)

	if _, err := rand.Read(randomBytes); err != nil {
		return "", nil, fmt.Errorf("generate random token: %w", err)
	}

	token := base64.RawURLEncoding.EncodeToString(randomBytes)
	hash := sha256.Sum256([]byte(token))

	return token, hash[:], nil
}

func validMood(mood string) bool {
	switch mood {
	case "love", "nostalgia", "dream", "joy":
		return true
	default:
		return false
	}
}

func validStyle(style string) bool {
	switch style {
	case "classic", "royal", "crystal":
		return true
	default:
		return false
	}
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)

	if err := json.NewEncoder(w).Encode(data); err != nil {
		log.Printf("JSON response error: %v", err)
	}
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{
		"error": message,
	})
}
