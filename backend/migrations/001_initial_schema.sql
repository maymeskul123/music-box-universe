CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(320) UNIQUE,
    display_name VARCHAR(120),
    avatar_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE oauth_identities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider VARCHAR(50) NOT NULL,
    provider_subject VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (provider, provider_subject)
);

CREATE INDEX idx_oauth_identities_user_id
    ON oauth_identities(user_id);

CREATE TABLE gifts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

    recipient VARCHAR(120) NOT NULL,
    message TEXT NOT NULL,

    mood VARCHAR(30) NOT NULL
        CHECK (mood IN ('love', 'nostalgia', 'dream', 'joy')),

    style VARCHAR(30) NOT NULL
        CHECK (style IN ('classic', 'royal', 'crystal')),

    music_name VARCHAR(255),
    audio_object_key TEXT,

    public_token_hash BYTEA UNIQUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_gifts_user_id
    ON gifts(user_id);

CREATE INDEX idx_gifts_created_at
    ON gifts(created_at DESC);
