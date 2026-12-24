package handlers

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
)

const maxAudioSize = 40 << 20

func parseByteRange(value string, size int64) (int64, int64, error) {
	if size <= 0 || !strings.HasPrefix(value, "bytes=") {
		return 0, 0, fmt.Errorf("invalid range")
	}

	spec := strings.TrimPrefix(value, "bytes=")

	if strings.Contains(spec, ",") {
		return 0, 0, fmt.Errorf("multiple ranges are unsupported")
	}

	parts := strings.SplitN(spec, "-", 2)
	if len(parts) != 2 {
		return 0, 0, fmt.Errorf("invalid range")
	}

	if parts[0] == "" {
		suffix, err := strconv.ParseInt(parts[1], 10, 64)
		if err != nil || suffix <= 0 {
			return 0, 0, fmt.Errorf("invalid suffix range")
		}
		if suffix > size {
			suffix = size
		}
		return size - suffix, size - 1, nil
	}

	start, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || start < 0 || start >= size {
		return 0, 0, fmt.Errorf("range not satisfiable")
	}

	end := size - 1
	if parts[1] != "" {
		end, err = strconv.ParseInt(parts[1], 10, 64)
		if err != nil || end < start {
			return 0, 0, fmt.Errorf("invalid range")
		}
		if end >= size {
			end = size - 1
		}
	}

	return start, end, nil
}

type AudioStore interface {
	Put(context.Context, string, io.Reader, int64, string) error
	Get(context.Context, string) (io.ReadCloser, string, error)
	GetRange(context.Context, string, string) (io.ReadCloser, string, error)
	Head(context.Context, string) (int64, string, error)
	Delete(context.Context, string) error
}

func (h *GiftHandler) UploadAudio(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")

	r.Body = http.MaxBytesReader(w, r.Body, maxAudioSize+(2<<20))

	if err := r.ParseMultipartForm(1 << 20); err != nil {
		writeError(w, http.StatusBadRequest, "invalid or oversized audio upload")
		return
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}

	file, header, err := r.FormFile("audio")
	if err != nil {
		writeError(w, http.StatusBadRequest, "audio file is required")
		return
	}
	defer file.Close()

	if header.Size <= 0 || header.Size > maxAudioSize {
		writeError(w, http.StatusBadRequest, "audio file must be between 1 byte and 40 MiB")
		return
	}

	signature := make([]byte, 512)
	n, readErr := io.ReadFull(file, signature)
	if readErr != nil && readErr != io.EOF && readErr != io.ErrUnexpectedEOF {
		writeError(w, http.StatusBadRequest, "could not read audio file")
		return
	}
	signature = signature[:n]

	ext, contentType, ok := detectAudioFormat(signature)
	if !ok {
		writeError(w, http.StatusBadRequest, "unsupported audio format")
		return
	}

	if _, err := file.Seek(0, io.SeekStart); err != nil {
		writeError(w, http.StatusInternalServerError, "could not process audio")
		return
	}

	var giftID string
	err = h.db.QueryRowContext(
		r.Context(),
		`SELECT id FROM gifts WHERE id = $1 AND user_id = $2`,
		id,
		h.userID,
	).Scan(&giftID)

	if errors.Is(err, sql.ErrNoRows) {
		writeError(w, http.StatusNotFound, "gift not found")
		return
	}
	if err != nil {
		log.Printf("Audio gift lookup error: %v", err)
		writeError(w, http.StatusInternalServerError, "could not verify gift")
		return
	}

	key := fmt.Sprintf("gifts/%s/audio.%s", giftID, ext)

	if err := h.audioStore.Put(
		r.Context(), key, file, header.Size, contentType,
	); err != nil {
		log.Printf("Audio upload error: %v", err)
		writeError(w, http.StatusBadGateway, "could not upload audio")
		return
	}

	_, err = h.db.ExecContext(
		r.Context(),
		`UPDATE gifts SET audio_object_key = $1, updated_at = NOW()
		 WHERE id = $2 AND user_id = $3`,
		key,
		giftID,
		h.userID,
	)
	if err != nil {
		log.Printf("Audio database update error: %v", err)
		if deleteErr := h.audioStore.Delete(r.Context(), key); deleteErr != nil {
			log.Printf("Audio cleanup error: %v", deleteErr)
		}
		writeError(w, http.StatusInternalServerError, "could not save audio reference")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"status": "ok",
		"size":   header.Size,
	})
}

func (h *GiftHandler) GetMyAudio(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")

	var key string
	err := h.db.QueryRowContext(
		r.Context(),
		`SELECT COALESCE(audio_object_key, '')
		 FROM gifts
		 WHERE id = $1 AND user_id = $2`,
		id,
		h.userID,
	).Scan(&key)

	if errors.Is(err, sql.ErrNoRows) || (err == nil && key == "") {
		writeError(w, http.StatusNotFound, "audio not found")
		return
	}
	if err != nil {
		log.Printf("Owner audio lookup error: %v", err)
		writeError(w, http.StatusInternalServerError, "could not retrieve audio")
		return
	}

	size, contentType, err := h.audioStore.Head(r.Context(), key)
	if err != nil {
		log.Printf("Owner audio metadata error: %v", err)
		writeError(w, http.StatusBadGateway, "could not retrieve audio")
		return
	}

	if size <= 0 {
		writeError(w, http.StatusNotFound, "audio not found")
		return
	}

	w.Header().Set("Content-Type", contentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.Header().Set("Accept-Ranges", "bytes")

	rangeHeader := r.Header.Get("Range")

	if rangeHeader == "" {
		body, _, err := h.audioStore.Get(r.Context(), key)
		if err != nil {
			log.Printf("Owner audio download error: %v", err)
			writeError(w, http.StatusBadGateway, "could not retrieve audio")
			return
		}
		defer body.Close()

		w.Header().Set("Content-Length", fmt.Sprintf("%d", size))
		w.WriteHeader(http.StatusOK)

		if _, err := io.Copy(w, body); err != nil {
			log.Printf("Owner audio stream error: %v", err)
		}
		return
	}

	start, end, err := parseByteRange(rangeHeader, size)
	if err != nil {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", size))
		writeError(w, http.StatusRequestedRangeNotSatisfiable, "requested range is not satisfiable")
		return
	}

	byteRange := fmt.Sprintf("bytes=%d-%d", start, end)

	body, _, err := h.audioStore.GetRange(r.Context(), key, byteRange)
	if err != nil {
		log.Printf("Owner audio range download error: %v", err)
		writeError(w, http.StatusBadGateway, "could not retrieve audio range")
		return
	}
	defer body.Close()

	length := end - start + 1

	w.Header().Set("Content-Length", fmt.Sprintf("%d", length))
	w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, size))
	w.WriteHeader(http.StatusPartialContent)

	if _, err := io.CopyN(w, body, length); err != nil {
		log.Printf("Owner audio range stream error: %v", err)
	}
}

func (h *GiftHandler) GetPublicAudio(w http.ResponseWriter, r *http.Request) {
	token := r.PathValue("token")

	if len(token) < 20 || len(token) > 100 {
		writeError(w, http.StatusNotFound, "audio not found")
		return
	}

	hash := sha256.Sum256([]byte(token))

	var key string
	err := h.db.QueryRowContext(
		r.Context(),
		`SELECT COALESCE(audio_object_key, '')
		 FROM gifts WHERE public_token_hash = $1`,
		hash[:],
	).Scan(&key)

	if errors.Is(err, sql.ErrNoRows) || (err == nil && key == "") {
		writeError(w, http.StatusNotFound, "audio not found")
		return
	}
	if err != nil {
		log.Printf("Public audio lookup error: %v", err)
		writeError(w, http.StatusInternalServerError, "could not retrieve audio")
		return
	}

	size, contentType, err := h.audioStore.Head(r.Context(), key)
	if err != nil {
		log.Printf("Public audio metadata error: %v", err)
		writeError(w, http.StatusBadGateway, "could not retrieve audio")
		return
	}

	if size <= 0 {
		writeError(w, http.StatusNotFound, "audio not found")
		return
	}

	w.Header().Set("Content-Type", contentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.Header().Set("Accept-Ranges", "bytes")

	rangeHeader := r.Header.Get("Range")

	if rangeHeader == "" {
		body, _, err := h.audioStore.Get(r.Context(), key)
		if err != nil {
			log.Printf("Public audio download error: %v", err)
			writeError(w, http.StatusBadGateway, "could not retrieve audio")
			return
		}
		defer body.Close()

		w.Header().Set("Content-Length", fmt.Sprintf("%d", size))
		w.WriteHeader(http.StatusOK)

		if _, err := io.Copy(w, body); err != nil {
			log.Printf("Public audio stream error: %v", err)
		}
		return
	}

	start, end, err := parseByteRange(rangeHeader, size)
	if err != nil {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", size))
		writeError(w, http.StatusRequestedRangeNotSatisfiable, "requested range is not satisfiable")
		return
	}

	byteRange := fmt.Sprintf("bytes=%d-%d", start, end)

	body, _, err := h.audioStore.GetRange(r.Context(), key, byteRange)
	if err != nil {
		log.Printf("Public audio range download error: %v", err)
		writeError(w, http.StatusBadGateway, "could not retrieve audio range")
		return
	}
	defer body.Close()

	length := end - start + 1

	w.Header().Set("Content-Length", fmt.Sprintf("%d", length))
	w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, size))
	w.WriteHeader(http.StatusPartialContent)

	if _, err := io.CopyN(w, body, length); err != nil {
		log.Printf("Public audio range stream error: %v", err)
	}
}

func detectAudioFormat(data []byte) (string, string, bool) {
	if len(data) >= 12 && string(data[:4]) == "RIFF" &&
		string(data[8:12]) == "WAVE" {
		return "wav", "audio/wav", true
	}

	if len(data) >= 4 && string(data[:4]) == "OggS" {
		return "ogg", "audio/ogg", true
	}

	if len(data) >= 4 && string(data[:4]) == "fLaC" {
		return "flac", "audio/flac", true
	}

	if len(data) >= 8 && string(data[4:8]) == "ftyp" {
		return "m4a", "audio/mp4", true
	}

	if len(data) >= 4 && data[0] == 0x1A &&
		data[1] == 0x45 && data[2] == 0xDF && data[3] == 0xA3 {
		return "webm", "audio/webm", true
	}

	if len(data) >= 3 && string(data[:3]) == "ID3" {
		return "mp3", "audio/mpeg", true
	}

	if len(data) >= 2 && data[0] == 0xFF && data[1]&0xE0 == 0xE0 {
		return "mp3", "audio/mpeg", true
	}

	if len(data) >= 2 && data[0] == 0xFF &&
		(data[1]&0xF6) == 0xF0 {
		return "aac", "audio/aac", true
	}

	_ = strings.TrimSpace
	return "", "", false
}
