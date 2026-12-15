"""Per-user activity, administrative controls and immutable events."""
from alembic import op

revision = "activity_0019"
down_revision = "campaigns_0018"
branch_labels = depends_on = None


def upgrade():
    for table in ("businesses", "fleet_drivers"):
        op.execute(f"ALTER TABLE {table} ADD COLUMN suspended boolean NOT NULL DEFAULT false, ADD COLUMN session_version integer NOT NULL DEFAULT 0")
    op.execute("ALTER TABLE businesses ADD COLUMN permissions jsonb NOT NULL DEFAULT '{}', ADD COLUMN preferences jsonb NOT NULL DEFAULT '{}'")
    op.execute("""CREATE TABLE audit_events (
        id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), actor text NOT NULL,
        actor_name text NOT NULL, action text NOT NULL, subject text NOT NULL, changes jsonb NOT NULL,
        flag text)""")
    op.execute("""CREATE FUNCTION immutable_activity() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Activity history is append only'; END; $$""")
    op.execute("CREATE TRIGGER protect_history BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION immutable_activity()")
    op.execute("""CREATE TABLE activity_reviews (event_id bigint PRIMARY KEY REFERENCES audit_events,
        reviewer integer NOT NULL REFERENCES businesses, reason text NOT NULL, at timestamptz NOT NULL DEFAULT now())""")
    op.execute("""CREATE TABLE notices (id bigserial PRIMARY KEY, recipient integer NOT NULL REFERENCES businesses ON DELETE CASCADE,
        at timestamptz NOT NULL DEFAULT now(), category text NOT NULL, page text NOT NULL, title text NOT NULL,
        detail text NOT NULL, level text NOT NULL, order_id integer, ref text, seen boolean NOT NULL DEFAULT false,
        dedup text, UNIQUE(recipient,dedup))""")
    op.execute("CREATE INDEX notices_inbox ON notices(recipient,id DESC)")
    op.execute("CREATE INDEX audit_subject ON audit_events(subject,at)")


def downgrade():
    for name in ("notices", "activity_reviews", "audit_events"):
        op.drop_table(name)
    op.execute("DROP FUNCTION immutable_activity()")
    op.execute("ALTER TABLE businesses DROP COLUMN permissions, DROP COLUMN preferences")
    for table in ("businesses", "fleet_drivers"):
        op.execute(f"ALTER TABLE {table} DROP COLUMN suspended, DROP COLUMN session_version")
