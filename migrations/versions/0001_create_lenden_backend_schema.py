"""Create LenDen backend schema

Revision ID: 0001
"""

from alembic import op
import sqlalchemy as sa


revision = '0001'
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'brands',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('name', sa.String(length=120), nullable=False),
        sa.Column('verified', sa.Boolean(), nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('name'),
    )
    op.create_table(
        'businesses',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('name', sa.String(length=120), nullable=False),
        sa.Column('email', sa.String(length=254), nullable=False),
        sa.Column('password_hash', sa.String(length=255), nullable=False),
        sa.Column('role', sa.String(length=16), nullable=False),
        sa.Column('verified', sa.Boolean(), nullable=False),
        sa.Column('allows_pending_edits', sa.Boolean(), nullable=False),
        sa.Column('allows_pending_cancellations', sa.Boolean(), nullable=False),
        sa.CheckConstraint("role IN ('retailer', 'supplier')", name='business_role'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('email'),
    )
    op.create_table(
        'orders',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('retailer_id', sa.Integer(), nullable=False),
        sa.Column('supplier_id', sa.Integer(), nullable=False),
        sa.Column('request_id', sa.Uuid(), nullable=False),
        sa.Column('request_hash', sa.String(length=64), nullable=False),
        sa.Column('fulfilment_hash', sa.String(length=64), nullable=True),
        sa.Column('status', sa.String(length=24), nullable=False),
        sa.Column('delivery_stage', sa.String(length=24), nullable=False),
        sa.Column('expected_delivery', sa.Date(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['retailer_id'], ['businesses.id']),
        sa.ForeignKeyConstraint(['supplier_id'], ['businesses.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('retailer_id', 'request_id', 'supplier_id'),
    )
    op.create_index(op.f('ix_orders_supplier_id'), 'orders', ['supplier_id'], unique=False)
    op.create_table(
        'products',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('supplier_id', sa.Integer(), nullable=False),
        sa.Column('brand_id', sa.Integer(), nullable=False),
        sa.Column('sku', sa.String(length=64), nullable=False),
        sa.Column('name', sa.String(length=140), nullable=False),
        sa.Column('category', sa.String(length=80), nullable=False),
        sa.Column('pack_label', sa.String(length=80), nullable=False),
        sa.Column('units_per_pack', sa.Integer(), nullable=False),
        sa.Column('price_per_pack', sa.Numeric(precision=16, scale=2), nullable=False),
        sa.Column('available_packs', sa.Integer(), nullable=False),
        sa.Column('minimum_packs', sa.Integer(), nullable=False),
        sa.Column('lead_time_days', sa.Integer(), nullable=False),
        sa.Column('service_area', sa.String(length=140), nullable=False),
        sa.Column('active', sa.Boolean(), nullable=False),
        sa.CheckConstraint('price_per_pack >= 0 AND available_packs >= 0', name='product_nonnegative'),
        sa.CheckConstraint('units_per_pack > 0 AND minimum_packs > 0 AND lead_time_days >= 0', name='product_pack_rules'),
        sa.ForeignKeyConstraint(['brand_id'], ['brands.id']),
        sa.ForeignKeyConstraint(['supplier_id'], ['businesses.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('supplier_id', 'sku'),
    )
    op.create_index(op.f('ix_products_brand_id'), 'products', ['brand_id'], unique=False)
    op.create_index(op.f('ix_products_category'), 'products', ['category'], unique=False)
    op.create_index(op.f('ix_products_supplier_id'), 'products', ['supplier_id'], unique=False)
    op.create_table(
        'offers',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('product_id', sa.Integer(), nullable=False),
        sa.Column('code', sa.String(length=64), nullable=False),
        sa.Column('label', sa.String(length=100), nullable=False),
        sa.Column('percent_off', sa.Numeric(precision=5, scale=2), nullable=False),
        sa.Column('minimum_packs', sa.Integer(), nullable=False),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint('percent_off > 0 AND percent_off <= 100 AND minimum_packs > 0', name='offer_rules'),
        sa.ForeignKeyConstraint(['product_id'], ['products.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('product_id', 'code'),
    )
    op.create_index(op.f('ix_offers_product_id'), 'offers', ['product_id'], unique=False)
    op.create_table(
        'order_history',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('order_id', sa.Integer(), nullable=False),
        sa.Column('actor_id', sa.Integer(), nullable=False),
        sa.Column('event', sa.String(length=64), nullable=False),
        sa.Column('status', sa.String(length=24), nullable=False),
        sa.Column('detail', sa.String(length=400), nullable=True),
        sa.Column('at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['actor_id'], ['businesses.id']),
        sa.ForeignKeyConstraint(['order_id'], ['orders.id']),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(op.f('ix_order_history_order_id'), 'order_history', ['order_id'], unique=False)
    op.create_table(
        'reorder_recommendations',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('retailer_id', sa.Integer(), nullable=False),
        sa.Column('product_id', sa.Integer(), nullable=False),
        sa.Column('suggested_packs', sa.Integer(), nullable=False),
        sa.CheckConstraint('suggested_packs > 0', name='positive_suggestion'),
        sa.ForeignKeyConstraint(['product_id'], ['products.id']),
        sa.ForeignKeyConstraint(['retailer_id'], ['businesses.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('retailer_id', 'product_id'),
    )
    op.create_table(
        'order_items',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('order_id', sa.Integer(), nullable=False),
        sa.Column('product_id', sa.Integer(), nullable=False),
        sa.Column('recommendation_id', sa.Integer(), nullable=True),
        sa.Column('product_name', sa.String(length=140), nullable=False),
        sa.Column('pack_label', sa.String(length=80), nullable=False),
        sa.Column('quantity', sa.Integer(), nullable=False),
        sa.Column('confirmed_packs', sa.Integer(), nullable=False),
        sa.Column('list_price', sa.Numeric(precision=16, scale=2), nullable=False),
        sa.Column('unit_price', sa.Numeric(precision=16, scale=2), nullable=False),
        sa.Column('offer_code', sa.String(length=64), nullable=True),
        sa.Column('offer_label', sa.String(length=100), nullable=True),
        sa.Column('offer_percent', sa.Numeric(precision=5, scale=2), nullable=True),
        sa.CheckConstraint('quantity > 0 AND confirmed_packs >= 0 AND confirmed_packs <= quantity', name='order_item_quantities'),
        sa.ForeignKeyConstraint(['order_id'], ['orders.id']),
        sa.ForeignKeyConstraint(['product_id'], ['products.id']),
        sa.ForeignKeyConstraint(['recommendation_id'], ['reorder_recommendations.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('order_id', 'product_id'),
    )
    op.create_table(
        'replacements',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('item_id', sa.Integer(), nullable=False),
        sa.Column('product_id', sa.Integer(), nullable=False),
        sa.Column('product_name', sa.String(length=140), nullable=False),
        sa.Column('pack_label', sa.String(length=80), nullable=False),
        sa.Column('quantity', sa.Integer(), nullable=False),
        sa.Column('list_price', sa.Numeric(precision=16, scale=2), nullable=False),
        sa.Column('unit_price', sa.Numeric(precision=16, scale=2), nullable=False),
        sa.Column('offer_code', sa.String(length=64), nullable=True),
        sa.Column('offer_label', sa.String(length=100), nullable=True),
        sa.Column('offer_percent', sa.Numeric(precision=5, scale=2), nullable=True),
        sa.Column('status', sa.String(length=16), nullable=False),
        sa.CheckConstraint('quantity > 0', name='positive_replacement_quantity'),
        sa.ForeignKeyConstraint(['item_id'], ['order_items.id']),
        sa.ForeignKeyConstraint(['product_id'], ['products.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('item_id'),
    )
    op.create_table(
        'stock_allocations',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('item_id', sa.Integer(), nullable=False),
        sa.Column('product_id', sa.Integer(), nullable=False),
        sa.Column('packs', sa.Integer(), nullable=False),
        sa.Column('allocated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint('packs > 0', name='positive_allocation'),
        sa.ForeignKeyConstraint(['item_id'], ['order_items.id']),
        sa.ForeignKeyConstraint(['product_id'], ['products.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('item_id', 'product_id'),
    )
    op.create_index(op.f('ix_stock_allocations_product_id'), 'stock_allocations', ['product_id'], unique=False)


def downgrade():
    op.drop_index(op.f('ix_stock_allocations_product_id'), table_name='stock_allocations')
    op.drop_table('stock_allocations')
    op.drop_table('replacements')
    op.drop_table('order_items')
    op.drop_table('reorder_recommendations')
    op.drop_index(op.f('ix_order_history_order_id'), table_name='order_history')
    op.drop_table('order_history')
    op.drop_index(op.f('ix_offers_product_id'), table_name='offers')
    op.drop_table('offers')
    op.drop_index(op.f('ix_products_supplier_id'), table_name='products')
    op.drop_index(op.f('ix_products_category'), table_name='products')
    op.drop_index(op.f('ix_products_brand_id'), table_name='products')
    op.drop_table('products')
    op.drop_index(op.f('ix_orders_supplier_id'), table_name='orders')
    op.drop_table('orders')
    op.drop_table('businesses')
    op.drop_table('brands')
