"""Create accounts and business verification schema

Revision ID: 0001_accounts
"""

from alembic import op
import sqlalchemy as sa


revision = '0001_accounts'
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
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
        sa.Column('owner_name', sa.String(length=120), nullable=True),
        sa.Column('phone', sa.String(length=16), nullable=True),
        sa.Column('address', sa.String(length=255), nullable=True),
        sa.Column('area', sa.String(length=100), nullable=True),
        sa.Column('trade_license_no', sa.String(length=40), nullable=True),
        sa.Column('tin', sa.String(length=20), nullable=True),
        sa.Column('phone_verified', sa.Boolean(), server_default=sa.text('false'), nullable=False),
        sa.Column('verification_status', sa.String(length=16), server_default='pending', nullable=False),
        sa.Column('verification_reason', sa.String(length=400), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("role IN ('retailer', 'supplier', 'admin')", name='business_role'),
        sa.CheckConstraint(
            "verification_status IN ('pending', 'needs_review', 'approved', 'rejected')",
            name='business_verification_status',
        ),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('email'),
        sa.UniqueConstraint('phone', name='businesses_phone_key'),
    )
    op.create_table(
        'verification_documents',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('business_id', sa.Integer(), nullable=False),
        sa.Column('doc_type', sa.String(length=24), nullable=False),
        sa.Column('original_name', sa.String(length=200), nullable=False),
        sa.Column('stored_name', sa.String(length=64), nullable=False),
        sa.Column('content_type', sa.String(length=60), nullable=False),
        sa.Column('size_bytes', sa.Integer(), nullable=False),
        sa.Column('sha256', sa.String(length=64), nullable=False),
        sa.Column('uploaded_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint(
            "doc_type IN ('trade_license', 'tin_certificate', 'nid', 'shop_photo', 'other')",
            name='document_type',
        ),
        sa.CheckConstraint('size_bytes > 0', name='verification_documents_size_bytes_check'),
        sa.ForeignKeyConstraint(['business_id'], ['businesses.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('stored_name'),
    )
    op.create_index(op.f('ix_verification_documents_business_id'), 'verification_documents', ['business_id'], unique=False)
    op.create_table(
        'phone_otps',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('business_id', sa.Integer(), nullable=False),
        sa.Column('code_hash', sa.String(length=64), nullable=False),
        sa.Column('attempts', sa.Integer(), server_default=sa.text('0'), nullable=False),
        sa.Column('consumed', sa.Boolean(), server_default=sa.text('false'), nullable=False),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['business_id'], ['businesses.id']),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(op.f('ix_phone_otps_business_id'), 'phone_otps', ['business_id'], unique=False)
    op.create_table(
        'verification_reviews',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('business_id', sa.Integer(), nullable=False),
        sa.Column('reviewer_id', sa.Integer(), nullable=True),
        sa.Column('decision', sa.String(length=16), nullable=False),
        sa.Column('automatic', sa.Boolean(), nullable=False),
        sa.Column('reason', sa.String(length=400), nullable=True),
        sa.Column('at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint(
            "decision IN ('approved', 'rejected', 'needs_review')",
            name='review_decision',
        ),
        sa.ForeignKeyConstraint(['business_id'], ['businesses.id']),
        sa.ForeignKeyConstraint(['reviewer_id'], ['businesses.id']),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(op.f('ix_verification_reviews_business_id'), 'verification_reviews', ['business_id'], unique=False)


def downgrade():
    op.drop_index(op.f('ix_verification_reviews_business_id'), table_name='verification_reviews')
    op.drop_table('verification_reviews')
    op.drop_index(op.f('ix_phone_otps_business_id'), table_name='phone_otps')
    op.drop_table('phone_otps')
    op.drop_index(op.f('ix_verification_documents_business_id'), table_name='verification_documents')
    op.drop_table('verification_documents')
    op.drop_table('businesses')
