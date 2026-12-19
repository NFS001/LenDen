"""Temporary, assignment-bound delivery conversations."""
from alembic import op

revision = "delivery_chat_0026"
down_revision = "reconciliation_0025"
DDL = """CREATE TABLE delivery_messages (
 id bigserial PRIMARY KEY, order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
 sender text NOT NULL, body varchar(600) NOT NULL, event text,
 request_id uuid, sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(order_id,sender,request_id), UNIQUE(order_id,event)
);
CREATE INDEX delivery_messages_thread ON delivery_messages(order_id,id);
CREATE TABLE delivery_message_reads (
 order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE, participant text NOT NULL,
 last_id bigint NOT NULL DEFAULT 0, seen timestamptz NOT NULL DEFAULT now(), typing_until timestamptz,
 PRIMARY KEY(order_id,participant)
);
CREATE VIEW delivery_conversations AS
 SELECT o.id AS order_id,o.retailer_id,o.supplier_id,coalesce(p.driver_id,p.completed_driver_id) AS driver_id,
 p.id AS plan_id, s.latitude,s.longitude,o.delivery_stage AS stage,p.driver_position,
 r.name AS retailer,b.name AS supplier,p.driver_reference AS driver
 FROM orders o JOIN delivery_plan_stops s ON s.order_id=o.id
 JOIN delivery_plans p ON p.id=s.plan_id AND p.supplier_id=o.supplier_id
 JOIN businesses r ON r.id=o.retailer_id JOIN businesses b ON b.id=o.supplier_id
 LEFT JOIN invoices i ON i.supplier_order_id=o.id
 WHERE o.status NOT IN ('cancelled','rejected') AND coalesce(p.driver_id,p.completed_driver_id) IS NOT NULL
 AND (o.delivery_stage<>'delivered_in_inspection' OR i.id IS NULL OR
 (o.payment_method IN ('cod','advance_cod') AND coalesce(o.cash->>'settled','false')<>'true'
 AND (i.net_total>i.paid_amount OR o.cash->>'driver' IS NOT NULL OR o.cash->>'retailer' IS NOT NULL)));
CREATE FUNCTION prune_delivery_chat() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE oid integer;
BEGIN
 IF TG_TABLE_NAME='delivery_plans' THEN
   IF coalesce(OLD.driver_id,OLD.completed_driver_id) IS DISTINCT FROM coalesce(NEW.driver_id,NEW.completed_driver_id) THEN
     DELETE FROM delivery_messages WHERE order_id IN (SELECT order_id FROM delivery_plan_stops WHERE plan_id=NEW.id);
     DELETE FROM delivery_message_reads WHERE order_id IN (SELECT order_id FROM delivery_plan_stops WHERE plan_id=NEW.id);
   END IF;
   RETURN NULL;
 ELSIF TG_TABLE_NAME='orders' THEN oid:=NEW.id;
 ELSIF TG_TABLE_NAME='delivery_plan_stops' THEN oid:=OLD.order_id;
 ELSE oid:=NEW.supplier_order_id; END IF;
 IF TG_TABLE_NAME='delivery_plan_stops' OR NOT EXISTS(SELECT 1 FROM delivery_conversations WHERE order_id=oid) THEN
   DELETE FROM delivery_messages WHERE order_id=oid;
   DELETE FROM delivery_message_reads WHERE order_id=oid;
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER chat_assignment AFTER UPDATE OF driver_id,completed_driver_id ON delivery_plans FOR EACH ROW EXECUTE FUNCTION prune_delivery_chat();
CREATE TRIGGER chat_removed AFTER DELETE ON delivery_plan_stops FOR EACH ROW EXECUTE FUNCTION prune_delivery_chat();
CREATE CONSTRAINT TRIGGER chat_order AFTER UPDATE ON orders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION prune_delivery_chat();
CREATE CONSTRAINT TRIGGER chat_invoice AFTER INSERT OR UPDATE ON invoices DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION prune_delivery_chat();"""


def upgrade():
    op.execute(DDL)


def downgrade():
    op.execute("""DROP FUNCTION prune_delivery_chat() CASCADE;
    DROP VIEW delivery_conversations;
    DROP TABLE delivery_messages,delivery_message_reads;""")
