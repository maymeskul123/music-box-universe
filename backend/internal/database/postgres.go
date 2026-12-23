package database

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"

	"github.com/maymeskul123/music-box-universe/backend/internal/config"
)

func Connect(cfg config.Config) (*sql.DB, error) {
	var connConfig *pgx.ConnConfig
	var err error

	if cfg.DatabaseURL != "" {
		connConfig, err = pgx.ParseConfig(cfg.DatabaseURL)
	} else {
		connConfig, err = pgx.ParseConfig("sslmode=" + cfg.DBSSLMode)
		if err == nil {
			connConfig.Host = cfg.DBHost
			connConfig.Port = parsePort(cfg.DBPort)
			connConfig.Database = cfg.DBName
			connConfig.User = cfg.DBUser
			connConfig.Password = cfg.DBPassword
		}
	}

	if err != nil {
		return nil, fmt.Errorf("parse database config: %w", err)
	}

	db := stdlib.OpenDB(*connConfig)

	db.SetMaxOpenConns(10)
	db.SetMaxIdleConns(5)
	db.SetConnMaxLifetime(30 * time.Minute)

	return db, nil
}

func Ping(db *sql.DB) error {
	var lastErr error

	for attempt := 1; attempt <= 5; attempt++ {
		ctx, cancel := context.WithTimeout(
			context.Background(),
			15*time.Second,
		)

		err := db.PingContext(ctx)
		cancel()

		if err == nil {
			return nil
		}

		lastErr = err
		fmt.Printf(
			"PostgreSQL connection attempt %d/5 failed: %v\n",
			attempt,
			err,
		)

		if attempt < 5 {
			time.Sleep(5 * time.Second)
		}
	}

	return fmt.Errorf(
		"postgres ping failed after 5 attempts: %w",
		lastErr,
	)
}

func parsePort(port string) uint16 {
	var value uint16
	if _, err := fmt.Sscan(port, &value); err != nil || value == 0 {
		return 5432
	}
	return value
}
