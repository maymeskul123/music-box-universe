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
	connConfig, err := pgx.ParseConfig("")
	if err != nil {
		return nil, fmt.Errorf("parse database config: %w", err)
	}

	connConfig.Host = cfg.DBHost
	connConfig.Port = parsePort(cfg.DBPort)
	connConfig.Database = cfg.DBName
	connConfig.User = cfg.DBUser
	connConfig.Password = cfg.DBPassword
	connConfig.TLSConfig = nil

	db := stdlib.OpenDB(*connConfig)

	db.SetMaxOpenConns(10)
	db.SetMaxIdleConns(5)
	db.SetConnMaxLifetime(30 * time.Minute)

	return db, nil
}

func Ping(db *sql.DB) error {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	if err := db.PingContext(ctx); err != nil {
		return fmt.Errorf("postgres ping failed: %w", err)
	}

	return nil
}

func parsePort(port string) uint16 {
	var value uint16
	if _, err := fmt.Sscan(port, &value); err != nil || value == 0 {
		return 5432
	}
	return value
}
