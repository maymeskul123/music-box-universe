package config

import (
	"fmt"
	"os"
)

type Config struct {
	DatabaseURL        string
	DBHost             string
	DBPort             string
	DBName             string
	DBUser             string
	DBPassword         string
	DevUserID          string
	OwnerPassword      string
	OwnerSessionSecret string
	B2Endpoint         string
	B2Region           string
	B2Bucket           string
	B2KeyID            string
	B2ApplicationKey   string
	DBSSLMode          string
}

func Load() (Config, error) {
	cfg := Config{
		DatabaseURL:        os.Getenv("DATABASE_URL"),
		DBHost:             getEnv("DB_HOST", "localhost"),
		DBPort:             getEnv("DB_PORT", "5432"),
		DBName:             os.Getenv("POSTGRES_DB"),
		DBUser:             os.Getenv("POSTGRES_USER"),
		DBPassword:         os.Getenv("POSTGRES_PASSWORD"),
		DevUserID:          os.Getenv("DEV_USER_ID"),
		OwnerPassword:      os.Getenv("OWNER_PASSWORD"),
		OwnerSessionSecret: os.Getenv("OWNER_SESSION_SECRET"),
		B2Endpoint:         os.Getenv("B2_ENDPOINT"),
		B2Region:           os.Getenv("B2_REGION"),
		B2Bucket:           os.Getenv("B2_BUCKET"),
		B2KeyID:            os.Getenv("B2_KEY_ID"),
		B2ApplicationKey:   os.Getenv("B2_APPLICATION_KEY"),
		DBSSLMode:          getEnv("DB_SSLMODE", "disable"),
	}

	if cfg.DatabaseURL == "" && (cfg.DBName == "" || cfg.DBUser == "" || cfg.DBPassword == "") {
		return Config{}, fmt.Errorf("database environment variables are required")
	}

	if cfg.DevUserID == "" {
		return Config{}, fmt.Errorf("DEV_USER_ID is required for local development")
	}

	if cfg.OwnerPassword == "" {
		return Config{}, fmt.Errorf("OWNER_PASSWORD is required")
	}

	if len(cfg.OwnerSessionSecret) < 32 {
		return Config{}, fmt.Errorf("OWNER_SESSION_SECRET must be at least 32 characters")
	}

	if cfg.B2Endpoint == "" || cfg.B2Region == "" ||
		cfg.B2Bucket == "" || cfg.B2KeyID == "" ||
		cfg.B2ApplicationKey == "" {
		return Config{}, fmt.Errorf("Backblaze B2 environment variables are required")
	}

	return cfg, nil
}

func getEnv(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
