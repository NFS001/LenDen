-- Run as the owner in the dedicated lenden_web database only.
-- Requires the application migrations and a separate lenden_runtime role.
BEGIN;
CREATE TABLE IF NOT EXISTS web_documents (
    key text PRIMARY KEY,
    payload bytea NOT NULL
);
CREATE TABLE IF NOT EXISTS web_maintenance (
    id integer PRIMARY KEY,
    updated timestamptz NOT NULL
);
GRANT USAGE ON SCHEMA public TO lenden_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO lenden_runtime;
REVOKE UPDATE, DELETE ON audit_events, activity_reviews FROM lenden_runtime;
REVOKE INSERT, UPDATE, DELETE ON alembic_version FROM lenden_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO lenden_runtime;
COMMIT;
