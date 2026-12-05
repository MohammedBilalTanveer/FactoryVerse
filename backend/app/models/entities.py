"""SQLAlchemy 2 typed models (docs/DATABASE_SCHEMA.md)."""
from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Computed,
    DateTime,
    Float,
    ForeignKey,
    Identity,
    Index,
    Integer,
    Numeric,
    PrimaryKeyConstraint,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core import enums
from app.models.base import Base, TimestampMixin, in_check

__all__ = [
    "Site", "Building", "Zone", "ProductionLine", "NavNode", "NavEdge", "User", "Asset", "AssetAlias",
    "AssetSopLink", "TelemetryDefinition", "AssetTelemetry", "MaintenanceRecord", "MaintenanceSop", "SopChunk",
    "SparePart", "InventoryTransaction", "FaultReport", "WorkOrder", "SupervisorApproval",
    "ConversationSession", "AuditLog", "DomainEventRow", "IdempotencyKey", "OPEN_WO_PREDICATE",
    "Floor", "Space", "Wall", "StructuralElement", "FactoryLayoutRevision", "EquipmentType",
]

TS = DateTime(timezone=True)


def _uuid() -> uuid.UUID:
    return uuid.uuid4()


# ───────────── plant structure ─────────────
class Site(Base):
    __tablename__ = "sites"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    code: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(200))
    timezone: Mapped[str] = mapped_column(String(64))
    description: Mapped[str | None] = mapped_column(Text)
    # {defaultStartNodeId, cameraPresets, order: {zones, navNodes, walls}} (layout settings, 0002)
    settings: Mapped[dict] = mapped_column(JSONB, default=dict, server_default=text("'{}'::jsonb"))


class Building(Base):
    __tablename__ = "buildings"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    name: Mapped[str] = mapped_column(String(200))
    footprint: Mapped[list] = mapped_column(JSONB)
    eave_height: Mapped[float] = mapped_column(Float)
    # DEPRECATED mirrors of the ground floor (read-only; kept for old clients)
    floor_id: Mapped[str] = mapped_column(String(64))
    floor_name: Mapped[str] = mapped_column(String(200))
    floor_level: Mapped[int] = mapped_column(Integer, default=0)
    origin_x: Mapped[float | None] = mapped_column(Float)
    origin_z: Mapped[float | None] = mapped_column(Float)
    rotation_deg: Mapped[float] = mapped_column(Float, default=0, server_default=text("0"))
    default_floor_height_m: Mapped[float | None] = mapped_column(Float)
    ridge_height: Mapped[float | None] = mapped_column(Float)
    structural_grid: Mapped[dict | None] = mapped_column(JSONB)
    metadata_: Mapped[dict] = mapped_column("metadata", JSONB, default=dict, server_default=text("'{}'::jsonb"))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


class Floor(TimestampMixin, Base):
    __tablename__ = "floors"
    __table_args__ = (
        UniqueConstraint("building_id", "floor_number", name="uq_floors_building_number"),
        CheckConstraint("floor_to_ceiling_height_m > 0", name="height_positive"),
    )
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    building_id: Mapped[str] = mapped_column(ForeignKey("buildings.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    floor_number: Mapped[int] = mapped_column(Integer)
    elevation_m: Mapped[float] = mapped_column(Float)
    floor_to_ceiling_height_m: Mapped[float] = mapped_column(Float)
    footprint: Mapped[dict] = mapped_column(JSONB)
    display_order: Mapped[int] = mapped_column(Integer, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


class Zone(Base):
    __tablename__ = "zones"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    building_id: Mapped[str] = mapped_column(ForeignKey("buildings.id"))
    name: Mapped[str] = mapped_column(String(200))
    zone_type: Mapped[str] = mapped_column(String(32))
    bounds: Mapped[list] = mapped_column(JSONB)
    floor_finish: Mapped[str | None] = mapped_column(String(64))
    description: Mapped[str | None] = mapped_column(Text)
    production_lines: Mapped[list[ProductionLine]] = relationship(order_by="ProductionLine.id")
    building: Mapped[Building] = relationship()


class Space(TimestampMixin, Base):
    __tablename__ = "spaces"
    __table_args__ = (
        UniqueConstraint("floor_id", "code", name="uq_spaces_floor_code"),
        CheckConstraint(in_check("space_type", enums.SPACE_TYPES), name="space_type"),
    )
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    floor_id: Mapped[str] = mapped_column(ForeignKey("floors.id"), index=True)
    zone_id: Mapped[str | None] = mapped_column(ForeignKey("zones.id"))
    name: Mapped[str] = mapped_column(String(200))
    code: Mapped[str] = mapped_column(String(32))
    space_type: Mapped[str] = mapped_column(String(16))
    geometry: Mapped[dict] = mapped_column(JSONB)
    area_sq_m: Mapped[float] = mapped_column(Float)
    ceiling_height_m: Mapped[float | None] = mapped_column(Float)
    floor_material: Mapped[str | None] = mapped_column(String(64))
    allow_overlap: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


class Wall(TimestampMixin, Base):
    __tablename__ = "walls"
    __table_args__ = (
        CheckConstraint(in_check("kind", enums.WALL_KINDS), name="kind"),
        CheckConstraint("(x0 <> x1) OR (z0 <> z1)", name="length_positive"),
    )
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    floor_id: Mapped[str] = mapped_column(ForeignKey("floors.id"), index=True)
    kind: Mapped[str] = mapped_column(String(16))
    x0: Mapped[float] = mapped_column(Float)
    z0: Mapped[float] = mapped_column(Float)
    x1: Mapped[float] = mapped_column(Float)
    z1: Mapped[float] = mapped_column(Float)
    height_m: Mapped[float] = mapped_column(Float)
    thickness_m: Mapped[float] = mapped_column(Float)
    material: Mapped[str | None] = mapped_column(String(64))
    openings: Mapped[list] = mapped_column(JSONB, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


class StructuralElement(TimestampMixin, Base):
    __tablename__ = "structural_elements"
    __table_args__ = (
        CheckConstraint(in_check("kind", enums.STRUCTURAL_KINDS), name="kind"),
        CheckConstraint("kind NOT IN ('STAIRS', 'ELEVATOR') OR jsonb_array_length(serves_floor_ids) >= 2",
                        name="vertical_floors"),
    )
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    building_id: Mapped[str] = mapped_column(ForeignKey("buildings.id"))
    kind: Mapped[str] = mapped_column(String(16))
    name: Mapped[str] = mapped_column(String(200))
    base_floor_id: Mapped[str] = mapped_column(ForeignKey("floors.id"))
    serves_floor_ids: Mapped[list] = mapped_column(JSONB, default=list)
    geometry: Mapped[dict] = mapped_column(JSONB)
    properties: Mapped[dict] = mapped_column(JSONB, default=dict)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


class FactoryLayoutRevision(Base):
    __tablename__ = "factory_layout_revisions"
    __table_args__ = (
        CheckConstraint(in_check("status", enums.REVISION_STATUSES), name="status"),
        UniqueConstraint("site_id", "revision_number", name="uq_factory_layout_revisions_site_number"),
        Index("uq_factory_layout_revisions_one_draft", "site_id", unique=True,
              postgresql_where=text("status = 'DRAFT'")),
        Index("uq_factory_layout_revisions_one_current", "site_id", unique=True,
              postgresql_where=text("is_current AND status = 'PUBLISHED'")),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    site_id: Mapped[str] = mapped_column(ForeignKey("sites.id"))
    revision_number: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16))
    is_current: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    layout_snapshot: Mapped[dict] = mapped_column(JSONB)
    draft_version: Mapped[int] = mapped_column(Integer, default=1, server_default=text("1"))
    based_on_revision_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    change_summary: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    published_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())
    published_at: Mapped[datetime | None] = mapped_column(TS)


class EquipmentType(Base):
    __tablename__ = "equipment_types"
    code: Mapped[str] = mapped_column(String(32), primary_key=True)
    label: Mapped[str] = mapped_column(String(200))
    default_model_key: Mapped[str] = mapped_column(String(64))
    default_footprint: Mapped[dict] = mapped_column(JSONB)
    telemetry_profile: Mapped[str | None] = mapped_column(String(32))


class ProductionLine(Base):
    __tablename__ = "production_lines"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    zone_id: Mapped[str] = mapped_column(ForeignKey("zones.id"))
    name: Mapped[str] = mapped_column(String(200))


class NavNode(Base):
    __tablename__ = "nav_nodes"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    x: Mapped[float] = mapped_column(Float)
    y: Mapped[float] = mapped_column(Float)
    z: Mapped[float] = mapped_column(Float)
    zone_id: Mapped[str | None] = mapped_column(ForeignKey("zones.id"))
    kind: Mapped[str] = mapped_column(String(32))
    label: Mapped[str] = mapped_column(String(200))
    floor_id: Mapped[str | None] = mapped_column(ForeignKey("floors.id"))  # null = outdoor / site ground
    space_id: Mapped[str | None] = mapped_column(ForeignKey("spaces.id"))
    asset_id: Mapped[str | None] = mapped_column(String(32))  # approach node of this asset (no FK: assets ref nodes)


class NavEdge(Base):
    __tablename__ = "nav_edges"
    __table_args__ = (UniqueConstraint("from_node_id", "to_node_id", name="uq_nav_edges_from_to"),)
    id: Mapped[int] = mapped_column(Integer, Identity(), primary_key=True)
    from_node_id: Mapped[str] = mapped_column(ForeignKey("nav_nodes.id"))
    to_node_id: Mapped[str] = mapped_column(ForeignKey("nav_nodes.id"))
    bidirectional: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    restricted: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    edge_type: Mapped[str] = mapped_column(String(24), default="WALK", server_default=text("'WALK'"))
    cost_m: Mapped[float | None] = mapped_column(Float)
    structural_element_id: Mapped[str | None] = mapped_column(ForeignKey("structural_elements.id"))
    required_permission: Mapped[str | None] = mapped_column(String(64))
    metadata_: Mapped[dict] = mapped_column("metadata", JSONB, default=dict, server_default=text("'{}'::jsonb"))


# ───────────── identity ─────────────
class User(TimestampMixin, Base):
    __tablename__ = "users"
    __table_args__ = (CheckConstraint(in_check("role", enums.ROLES), name="role"),)
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    username: Mapped[str] = mapped_column(String(64), unique=True)
    display_name: Mapped[str] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(String(16))
    password_hash: Mapped[str] = mapped_column(String(255))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


# ───────────── assets & telemetry ─────────────
class Asset(TimestampMixin, Base):
    __tablename__ = "assets"
    __table_args__ = (
        CheckConstraint(in_check("status", enums.ASSET_STATUSES), name="status"),
        CheckConstraint(in_check("lifecycle_status", enums.LIFECYCLE_STATUSES), name="lifecycle_status"),
    )
    asset_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    display_name: Mapped[str] = mapped_column(String(200))
    equipment_type: Mapped[str] = mapped_column(ForeignKey("equipment_types.code"))
    zone_id: Mapped[str] = mapped_column(ForeignKey("zones.id"))
    production_line_id: Mapped[str | None] = mapped_column(ForeignKey("production_lines.id"))
    description: Mapped[str | None] = mapped_column(Text)
    make_model: Mapped[str | None] = mapped_column(String(200))
    pos_x: Mapped[float] = mapped_column(Float)
    pos_y: Mapped[float] = mapped_column(Float)
    pos_z: Mapped[float] = mapped_column(Float)
    rot_x: Mapped[float] = mapped_column(Float, default=0)
    rot_y: Mapped[float] = mapped_column(Float, default=0)
    rot_z: Mapped[float] = mapped_column(Float, default=0)
    footprint: Mapped[dict] = mapped_column(JSONB)
    model_key: Mapped[str] = mapped_column(String(64))
    interaction_radius: Mapped[float] = mapped_column(Float)
    nav_node_id: Mapped[str] = mapped_column(ForeignKey("nav_nodes.id"))
    view_x: Mapped[float] = mapped_column(Float)
    view_y: Mapped[float] = mapped_column(Float)
    view_z: Mapped[float] = mapped_column(Float)
    status: Mapped[str] = mapped_column(String(32), default="OPERATIONAL")
    status_reason: Mapped[str | None] = mapped_column(Text)
    floor_id: Mapped[str | None] = mapped_column(ForeignKey("floors.id"))
    space_id: Mapped[str | None] = mapped_column(ForeignKey("spaces.id"))
    lifecycle_status: Mapped[str] = mapped_column(String(16), default="ACTIVE", server_default=text("'ACTIVE'"))
    retired_at: Mapped[datetime | None] = mapped_column(TS)
    retired_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    # [session C] persisted machine overlap policy (migration 0004)
    allow_overlap: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))

    zone: Mapped[Zone] = relationship()
    floor: Mapped[Floor | None] = relationship()
    space: Mapped[Space | None] = relationship()
    production_line: Mapped[ProductionLine | None] = relationship()
    aliases: Mapped[list[AssetAlias]] = relationship(order_by="AssetAlias.id", cascade="all, delete-orphan")
    sop_links: Mapped[list[AssetSopLink]] = relationship(order_by="AssetSopLink.sop_code", cascade="all, delete-orphan")


class AssetAlias(Base):
    __tablename__ = "asset_aliases"
    __table_args__ = (Index("ix_asset_aliases_alias_norm", "alias_norm"),)
    id: Mapped[int] = mapped_column(Integer, Identity(), primary_key=True)
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.asset_id", ondelete="CASCADE"))
    alias: Mapped[str] = mapped_column(String(200))
    alias_norm: Mapped[str] = mapped_column(String(200))
    language_code: Mapped[str | None] = mapped_column(String(16))
    alias_type: Mapped[str] = mapped_column(String(32))


class AssetSopLink(Base):
    __tablename__ = "asset_sop_links"
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.asset_id", ondelete="CASCADE"), primary_key=True)
    sop_code: Mapped[str] = mapped_column(String(32), primary_key=True)


class TelemetryDefinition(Base):
    __tablename__ = "telemetry_definitions"
    __table_args__ = (PrimaryKeyConstraint("equipment_type", "metric_key"),)
    equipment_type: Mapped[str] = mapped_column(String(32))
    metric_key: Mapped[str] = mapped_column(String(64))
    label: Mapped[str] = mapped_column(String(200))
    unit: Mapped[str] = mapped_column(String(32))
    direction: Mapped[str] = mapped_column(String(8))
    warn: Mapped[float | None] = mapped_column(Float)
    crit: Mapped[float | None] = mapped_column(Float)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class AssetTelemetry(Base):
    __tablename__ = "asset_telemetry"
    __table_args__ = (
        CheckConstraint(in_check("status", enums.METRIC_STATUSES), name="status"),
        Index("ix_asset_telemetry_asset_metric_time", "asset_id", "metric_key", text("recorded_at DESC")),
        Index("ix_asset_telemetry_recorded_at", "recorded_at"),
    )
    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.asset_id", ondelete="CASCADE"))
    metric_key: Mapped[str] = mapped_column(String(64))
    value: Mapped[float] = mapped_column(Float)
    unit: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(16))
    recorded_at: Mapped[datetime] = mapped_column(TS)
    source: Mapped[str] = mapped_column(String(16), default="SIMULATED", server_default=text("'SIMULATED'"))
    scenario: Mapped[str | None] = mapped_column(String(64))


# ───────────── knowledge ─────────────
class MaintenanceRecord(Base):
    __tablename__ = "maintenance_records"
    __table_args__ = (CheckConstraint(in_check("fault_category", enums.FAULT_CATEGORIES), name="fault_category"),)
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    record_number: Mapped[str] = mapped_column(String(32), unique=True)
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.asset_id"), index=True)
    fault_category: Mapped[str] = mapped_column(String(32))
    symptom: Mapped[str] = mapped_column(Text)
    action_taken: Mapped[str] = mapped_column(Text)
    resolution_notes: Mapped[str] = mapped_column(Text)
    technician_name: Mapped[str] = mapped_column(String(200))
    work_order_number: Mapped[str | None] = mapped_column(String(32))
    occurred_at: Mapped[datetime] = mapped_column(TS)
    closed_at: Mapped[datetime | None] = mapped_column(TS)
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())


class MaintenanceSop(Base):
    __tablename__ = "maintenance_sops"
    __table_args__ = (
        UniqueConstraint("sop_code", "version", name="uq_maintenance_sops_code_version"),
        CheckConstraint(in_check("status", enums.SOP_STATUSES), name="status"),
        CheckConstraint(in_check("document_type", enums.DOCUMENT_TYPES), name="document_type"),
        CheckConstraint(in_check("ingestion_status", enums.INGESTION_STATUSES), name="ingestion_status"),
        Index("ix_maintenance_sops_file_checksum", "file_checksum", unique=True,
              postgresql_where=text("file_checksum IS NOT NULL")),
        Index("ix_maintenance_sops_status", "status"),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    sop_code: Mapped[str] = mapped_column(String(32), index=True)
    title: Mapped[str] = mapped_column(String(300))
    version: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16))
    effective_date: Mapped[str] = mapped_column(String(10))
    equipment_types: Mapped[list] = mapped_column(JSONB)
    fault_categories: Mapped[list] = mapped_column(JSONB)
    source_path: Mapped[str] = mapped_column(String(500))
    content_hash: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())
    # 0003_knowledge_documents
    document_type: Mapped[str] = mapped_column(String(32), default="MAINTENANCE_SOP",
                                               server_default=text("'MAINTENANCE_SOP'"))
    manufacturer: Mapped[str | None] = mapped_column(String(200))
    model: Mapped[str | None] = mapped_column(String(200))
    applicable_asset_ids: Mapped[list] = mapped_column(JSONB, default=list, server_default=text("'[]'::jsonb"))
    language: Mapped[str] = mapped_column(String(16), default="en", server_default=text("'en'"))
    site_id: Mapped[str | None] = mapped_column(ForeignKey("sites.id"))
    mime_type: Mapped[str | None] = mapped_column(String(128))
    storage_path: Mapped[str | None] = mapped_column(String(500))
    file_checksum: Mapped[str | None] = mapped_column(String(64))
    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    approved_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    approved_at: Mapped[datetime | None] = mapped_column(TS)
    ingestion_status: Mapped[str] = mapped_column(String(16), default="PENDING", server_default=text("'PENDING'"))
    ingestion_error: Mapped[str | None] = mapped_column(Text)
    page_count: Mapped[int | None] = mapped_column(Integer)
    updated_at: Mapped[datetime] = mapped_column(TS, server_default=func.now(), onupdate=func.now())
    chunks: Mapped[list[SopChunk]] = relationship(
        order_by="SopChunk.chunk_index", cascade="all, delete-orphan", back_populates="sop"
    )


class SopChunk(Base):
    __tablename__ = "sop_chunks"
    __table_args__ = (Index("ix_sop_chunks_tsv", "tsv", postgresql_using="gin"),)
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    sop_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("maintenance_sops.id", ondelete="CASCADE"), index=True)
    chunk_index: Mapped[int] = mapped_column(Integer)
    section: Mapped[str] = mapped_column(String(300))
    page: Mapped[int | None] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)
    tsv = mapped_column(
        TSVECTOR,
        Computed("to_tsvector('english', coalesce(section, '') || ' ' || text)", persisted=True),
    )
    embedding: Mapped[list | None] = mapped_column(JSONB)
    embedding_model: Mapped[str | None] = mapped_column(String(128))
    # 0003_knowledge_documents
    heading_path: Mapped[str | None] = mapped_column(String(500))
    page_end: Mapped[int | None] = mapped_column(Integer)
    char_start: Mapped[int | None] = mapped_column(Integer)
    char_end: Mapped[int | None] = mapped_column(Integer)
    token_estimate: Mapped[int | None] = mapped_column(Integer)
    embedding_dim: Mapped[int | None] = mapped_column(Integer)
    embedding_task: Mapped[str | None] = mapped_column(String(32))
    embedded_at: Mapped[datetime | None] = mapped_column(TS)
    sop: Mapped[MaintenanceSop] = relationship(back_populates="chunks")


# ───────────── inventory ─────────────
class SparePart(Base):
    __tablename__ = "spare_parts"
    __table_args__ = (
        CheckConstraint("quantity_on_hand >= 0", name="on_hand_nonneg"),
        CheckConstraint("quantity_reserved >= 0", name="reserved_nonneg"),
        CheckConstraint("quantity_reserved <= quantity_on_hand", name="reserved_le_on_hand"),
    )
    part_number: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    quantity_on_hand: Mapped[int] = mapped_column(Integer)
    quantity_reserved: Mapped[int] = mapped_column(Integer, default=0)
    unit: Mapped[str] = mapped_column(String(16))
    unit_cost: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    warehouse: Mapped[str] = mapped_column(String(64))
    rack: Mapped[str] = mapped_column(String(16))
    shelf: Mapped[str] = mapped_column(String(16))
    bin: Mapped[str] = mapped_column(String(16))
    compatible_equipment_types: Mapped[list] = mapped_column(JSONB)
    compatible_asset_ids: Mapped[list] = mapped_column(JSONB)
    fault_categories: Mapped[list] = mapped_column(JSONB)
    recommended_quantity: Mapped[int] = mapped_column(Integer, default=1)
    approved_alternatives: Mapped[list] = mapped_column(JSONB)
    reorder_level: Mapped[int] = mapped_column(Integer, default=1)


class InventoryTransaction(Base):
    __tablename__ = "inventory_transactions"
    __table_args__ = (CheckConstraint(in_check("kind", enums.INVENTORY_TX_KINDS), name="kind"),)
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    part_number: Mapped[str] = mapped_column(ForeignKey("spare_parts.part_number"), index=True)
    work_order_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("work_orders.id"), index=True)
    kind: Mapped[str] = mapped_column(String(16))
    quantity: Mapped[int] = mapped_column(Integer)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())


# ───────────── workflow ─────────────
class FaultReport(TimestampMixin, Base):
    __tablename__ = "fault_reports"
    __table_args__ = (
        CheckConstraint(in_check("status", enums.FAULT_REPORT_STATUSES), name="status"),
        CheckConstraint(in_check("fault_category", enums.FAULT_CATEGORIES), name="fault_category"),
        CheckConstraint(in_check("channel", enums.CHANNELS), name="channel"),
        Index("ix_fault_reports_asset_category", "asset_id", "fault_category"),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    report_number: Mapped[str] = mapped_column(String(32), unique=True)
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.asset_id"))
    reported_by_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    symptom: Mapped[str] = mapped_column(Text)
    fault_category: Mapped[str] = mapped_column(String(32))
    severity_hint: Mapped[str | None] = mapped_column(String(32))
    source_language: Mapped[str | None] = mapped_column(String(16))
    channel: Mapped[str] = mapped_column(String(16))
    session_id: Mapped[str | None] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16), default="OPEN")
    duplicate_of_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fault_reports.id"))

    asset: Mapped[Asset] = relationship()
    reported_by: Mapped[User] = relationship()


OPEN_WO_PREDICATE = "status NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED', 'SUPERSEDED')"


class WorkOrder(TimestampMixin, Base):
    __tablename__ = "work_orders"
    __table_args__ = (
        CheckConstraint(in_check("status", enums.WORK_ORDER_STATUSES), name="status"),
        CheckConstraint(in_check("fault_category", enums.FAULT_CATEGORIES), name="fault_category"),
        CheckConstraint(in_check("action_type", enums.ACTION_TYPES), name="action_type"),
        CheckConstraint(in_check("priority", enums.PRIORITIES), name="priority"),
        Index(
            "uq_work_orders_open_asset_category",
            "asset_id",
            "fault_category",
            unique=True,
            postgresql_where=text(OPEN_WO_PREDICATE),
        ),
        Index("ix_work_orders_status", "status"),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    request_number: Mapped[str] = mapped_column(String(32), unique=True)
    work_order_number: Mapped[str | None] = mapped_column(String(32), unique=True)
    status: Mapped[str] = mapped_column(String(32))
    asset_id: Mapped[str] = mapped_column(ForeignKey("assets.asset_id"), index=True)
    fault_report_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fault_reports.id"))
    fault_category: Mapped[str] = mapped_column(String(32))
    symptom: Mapped[str] = mapped_column(Text)
    diagnosis_note: Mapped[str] = mapped_column(Text)
    proposed_action: Mapped[str] = mapped_column(Text)
    action_type: Mapped[str] = mapped_column(String(32))
    priority: Mapped[str] = mapped_column(String(16))
    priority_reasons: Mapped[list] = mapped_column(JSONB, default=list)
    requires_supervisor_approval: Mapped[bool] = mapped_column(Boolean, default=False)
    approval_reasons: Mapped[list] = mapped_column(JSONB, default=list)
    sop_references: Mapped[list] = mapped_column(JSONB, default=list)
    required_parts: Mapped[list] = mapped_column(JSONB, default=list)
    evidence: Mapped[dict] = mapped_column(JSONB, default=dict)
    assigned_team: Mapped[str | None] = mapped_column(String(100))
    source_language: Mapped[str | None] = mapped_column(String(16))
    session_id: Mapped[str | None] = mapped_column(String(64))
    created_by_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    confirmed_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    confirmed_at: Mapped[datetime | None] = mapped_column(TS)
    confirmation_method: Mapped[str | None] = mapped_column(String(16))
    confirmation_token_hash: Mapped[str | None] = mapped_column(String(64))
    confirmation_expires_at: Mapped[datetime | None] = mapped_column(TS)
    approved_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    approved_at: Mapped[datetime | None] = mapped_column(TS)
    rejected_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    rejection_reason: Mapped[str | None] = mapped_column(Text)
    cancelled_reason: Mapped[str | None] = mapped_column(Text)
    supersedes_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("work_orders.id"))
    superseded_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("work_orders.id"))
    committed_at: Mapped[datetime | None] = mapped_column(TS)
    version: Mapped[int] = mapped_column(Integer, default=1)

    asset: Mapped[Asset] = relationship()
    created_by: Mapped[User] = relationship(foreign_keys=[created_by_id])
    confirmed_by: Mapped[User | None] = relationship(foreign_keys=[confirmed_by_id])
    approved_by: Mapped[User | None] = relationship(foreign_keys=[approved_by_id])
    rejected_by: Mapped[User | None] = relationship(foreign_keys=[rejected_by_id])


class SupervisorApproval(Base):
    __tablename__ = "supervisor_approvals"
    __table_args__ = (
        UniqueConstraint("work_order_id", name="uq_supervisor_approvals_work_order_id"),
        CheckConstraint(in_check("decision", enums.APPROVAL_DECISIONS), name="decision"),
    )
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    work_order_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_orders.id"))
    approver_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    decision: Mapped[str] = mapped_column(String(16))
    reason: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())
    approver: Mapped[User] = relationship()
    work_order: Mapped[WorkOrder] = relationship()


class ConversationSession(Base):
    __tablename__ = "conversation_sessions"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    mode: Mapped[str] = mapped_column(String(32))
    agent_backend: Mapped[str | None] = mapped_column(String(32))
    language: Mapped[str | None] = mapped_column(String(16))
    started_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())
    ended_at: Mapped[datetime | None] = mapped_column(TS)
    metrics: Mapped[dict] = mapped_column(JSONB, default=dict)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    __table_args__ = (Index("ix_audit_logs_entity", "entity_type", "entity_id"),)
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    actor_role: Mapped[str | None] = mapped_column(String(16))
    entity_type: Mapped[str] = mapped_column(String(32))
    entity_id: Mapped[str] = mapped_column(String(64))
    action: Mapped[str] = mapped_column(String(64))
    request_id: Mapped[str | None] = mapped_column(String(128))
    idempotency_key: Mapped[str | None] = mapped_column(String(128))
    before: Mapped[dict | None] = mapped_column(JSONB)
    after: Mapped[dict | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())
    actor: Mapped[User | None] = relationship()


class DomainEventRow(Base):
    __tablename__ = "domain_events"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=_uuid)
    seq: Mapped[int] = mapped_column(BigInteger, Identity(), unique=True)
    type: Mapped[str] = mapped_column(String(64))
    entity_type: Mapped[str] = mapped_column(String(32))
    entity_id: Mapped[str] = mapped_column(String(64))
    asset_id: Mapped[str | None] = mapped_column(String(32))
    payload: Mapped[dict] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())


class IdempotencyKey(Base):
    __tablename__ = "idempotency_keys"
    __table_args__ = (PrimaryKeyConstraint("key", "actor_id", "endpoint"),)
    key: Mapped[str] = mapped_column(String(128))
    actor_id: Mapped[str] = mapped_column(String(64))
    endpoint: Mapped[str] = mapped_column(String(255))
    request_hash: Mapped[str] = mapped_column(String(64))
    status_code: Mapped[int] = mapped_column(Integer)
    response: Mapped[dict | list] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())
