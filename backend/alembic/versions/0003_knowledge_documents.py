"""knowledge documents: document metadata + lifecycle on maintenance_sops, richer sop_chunks
(KNOWLEDGE_RAG_UPGRADE_SPEC.md §2). Schema only; the RAG session owns the code using it.

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-05
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0003"
down_revision: Union[str, None] = "0002"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

OLD_STATUSES = ("APPROVED", "SUPERSEDED", "DRAFT")
NEW_STATUSES = ("UPLOADED", "PROCESSING", "NEEDS_REVIEW", "APPROVED", "SUPERSEDED", "ARCHIVED", "DRAFT")
DOCUMENT_TYPES = ("MAINTENANCE_SOP", "EQUIPMENT_MANUAL", "TROUBLESHOOTING_GUIDE", "SAFETY_PROCEDURE",
                  "EQUIPMENT_SPEC", "INSTALLATION_GUIDE", "OTHER")
INGESTION_STATUSES = ("PENDING", "PROCESSING", "SUCCEEDED", "FAILED")


def _in(col: str, vals) -> str:
    return f"{col} IN (" + ", ".join(f"'{v}'" for v in vals) + ")"


def upgrade() -> None:
    S = "maintenance_sops"
    op.add_column(S, sa.Column("document_type", sa.String(32), nullable=False,
                               server_default="MAINTENANCE_SOP"))
    op.add_column(S, sa.Column("manufacturer", sa.String(200)))
    op.add_column(S, sa.Column("model", sa.String(200)))
    op.add_column(S, sa.Column("applicable_asset_ids", postgresql.JSONB(), nullable=False,
                               server_default=sa.text("'[]'::jsonb")))
    op.add_column(S, sa.Column("language", sa.String(16), nullable=False, server_default="en"))
    op.add_column(S, sa.Column("site_id", sa.String(64)))
    op.add_column(S, sa.Column("mime_type", sa.String(128)))
    op.add_column(S, sa.Column("storage_path", sa.String(500)))
    op.add_column(S, sa.Column("file_checksum", sa.String(64)))
    op.add_column(S, sa.Column("uploaded_by", sa.UUID()))
    op.add_column(S, sa.Column("reviewed_by", sa.UUID()))
    op.add_column(S, sa.Column("approved_by", sa.UUID()))
    op.add_column(S, sa.Column("approved_at", sa.DateTime(timezone=True)))
    op.add_column(S, sa.Column("ingestion_status", sa.String(16), nullable=False, server_default="SUCCEEDED"))
    op.add_column(S, sa.Column("ingestion_error", sa.Text()))
    op.add_column(S, sa.Column("page_count", sa.Integer()))
    op.add_column(S, sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False,
                               server_default=sa.text("now()")))
    # new rows default to PENDING; existing (Markdown-seeded) rows were ingested -> SUCCEEDED
    op.alter_column(S, "ingestion_status", server_default="PENDING")
    op.create_foreign_key(op.f("fk_maintenance_sops_site_id_sites"), S, "sites", ["site_id"], ["id"])
    for col in ("uploaded_by", "reviewed_by", "approved_by"):
        op.create_foreign_key(op.f(f"fk_maintenance_sops_{col}_users"), S, "users", [col], ["id"])
    op.drop_constraint(op.f("ck_maintenance_sops_status"), S, type_="check")
    op.create_check_constraint(op.f("ck_maintenance_sops_status"), S, _in("status", NEW_STATUSES))
    op.create_check_constraint(op.f("ck_maintenance_sops_document_type"), S, _in("document_type", DOCUMENT_TYPES))
    op.create_check_constraint(op.f("ck_maintenance_sops_ingestion_status"), S,
                               _in("ingestion_status", INGESTION_STATUSES))
    op.create_index(op.f("ix_maintenance_sops_file_checksum"), S, ["file_checksum"], unique=True,
                    postgresql_where=sa.text("file_checksum IS NOT NULL"))
    op.create_index(op.f("ix_maintenance_sops_status"), S, ["status"])

    C = "sop_chunks"
    op.add_column(C, sa.Column("heading_path", sa.String(500)))
    op.add_column(C, sa.Column("page_end", sa.Integer()))
    op.add_column(C, sa.Column("char_start", sa.Integer()))
    op.add_column(C, sa.Column("char_end", sa.Integer()))
    op.add_column(C, sa.Column("token_estimate", sa.Integer()))
    op.add_column(C, sa.Column("embedding_dim", sa.Integer()))
    op.add_column(C, sa.Column("embedding_task", sa.String(32)))
    op.add_column(C, sa.Column("embedded_at", sa.DateTime(timezone=True)))
    # backfill: legacy chunks are single-page, heading = section
    op.execute("UPDATE sop_chunks SET heading_path = section, page_end = page, "
               "token_estimate = GREATEST(1, length(text) / 4)")
    op.execute("UPDATE sop_chunks SET embedding_dim = jsonb_array_length(embedding), "
               "embedding_task = 'RETRIEVAL_DOCUMENT' "
               "WHERE embedding IS NOT NULL AND jsonb_typeof(embedding) = 'array'")


def downgrade() -> None:
    C = "sop_chunks"
    for col in ("embedded_at", "embedding_task", "embedding_dim", "token_estimate", "char_end", "char_start",
                "page_end", "heading_path"):
        op.drop_column(C, col)

    S = "maintenance_sops"
    # rows in new lifecycle states cannot be represented by the old CHECK: map them to the closest legacy state
    op.execute("UPDATE maintenance_sops SET status = 'DRAFT' "
               "WHERE status IN ('UPLOADED', 'PROCESSING', 'NEEDS_REVIEW')")
    op.execute("UPDATE maintenance_sops SET status = 'SUPERSEDED' WHERE status = 'ARCHIVED'")
    op.drop_index(op.f("ix_maintenance_sops_status"), table_name=S)
    op.drop_index(op.f("ix_maintenance_sops_file_checksum"), table_name=S)
    op.drop_constraint(op.f("ck_maintenance_sops_ingestion_status"), S, type_="check")
    op.drop_constraint(op.f("ck_maintenance_sops_document_type"), S, type_="check")
    op.drop_constraint(op.f("ck_maintenance_sops_status"), S, type_="check")
    op.create_check_constraint(op.f("ck_maintenance_sops_status"), S, _in("status", OLD_STATUSES))
    for col in ("uploaded_by", "reviewed_by", "approved_by"):
        op.drop_constraint(op.f(f"fk_maintenance_sops_{col}_users"), S, type_="foreignkey")
    op.drop_constraint(op.f("fk_maintenance_sops_site_id_sites"), S, type_="foreignkey")
    for col in ("updated_at", "page_count", "ingestion_error", "ingestion_status", "approved_at", "approved_by",
                "reviewed_by", "uploaded_by", "file_checksum", "storage_path", "mime_type", "site_id", "language",
                "applicable_asset_ids", "model", "manufacturer", "document_type"):
        op.drop_column(S, col)
