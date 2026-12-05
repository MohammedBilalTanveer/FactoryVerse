"""multi-floor layout (FACTORY_LAYOUT_CONTRACT.md §1): floors, spaces, walls, structural elements, layout
revisions, equipment catalogue (replaces the assets.equipment_type CHECK), PLANT_ADMIN role, additive columns,
and a data-preserving backfill that publishes revision 1.

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-05
"""
import json
from pathlib import Path
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0002"
down_revision: Union[str, None] = "0001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

JSONB = postgresql.JSONB()
TS = sa.DateTime(timezone=True)
OLD_ROLES = ("OPERATOR", "TECHNICIAN", "SUPERVISOR", "MANAGER", "AGENT")
NEW_ROLES = ("OPERATOR", "TECHNICIAN", "SUPERVISOR", "MANAGER", "PLANT_ADMIN", "AGENT")
LEGACY_EQUIPMENT = ("CNC_MILLING", "CNC_TURNING", "HYDRAULIC_PRESS", "CONVEYOR", "WELDING_ROBOT",
                    "AIR_COMPRESSOR", "PACKAGING_ROBOT", "INSPECTION_STATION", "MATERIAL_HANDLING")
SPACE_TYPES = ("ROOM", "CORRIDOR", "OPEN_AREA", "PRODUCTION", "STORAGE", "MAINTENANCE", "UTILITY", "LAB", "OFFICE")
LAYOUT_JSON = Path(__file__).resolve().parents[3] / "data" / "seed" / "factory_layout.json"


def _in(col: str, vals) -> str:
    return f"{col} IN (" + ", ".join(f"'{v}'" for v in vals) + ")"


def _ts():
    return [sa.Column("created_at", TS, server_default=sa.text("now()"), nullable=False),
            sa.Column("updated_at", TS, server_default=sa.text("now()"), nullable=False)]


def _active():
    return sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False)


def upgrade() -> None:
    # ── additive columns on existing tables ──
    op.add_column("sites", sa.Column("settings", JSONB, server_default=sa.text("'{}'::jsonb"), nullable=False))
    for col in (sa.Column("origin_x", sa.Float()), sa.Column("origin_z", sa.Float()),
                sa.Column("rotation_deg", sa.Float(), server_default=sa.text("0"), nullable=False),
                sa.Column("default_floor_height_m", sa.Float()), sa.Column("ridge_height", sa.Float()),
                sa.Column("structural_grid", JSONB),
                sa.Column("metadata", JSONB, server_default=sa.text("'{}'::jsonb"), nullable=False), _active()):
        op.add_column("buildings", col)

    # ── equipment catalogue replaces the CHECK ──
    op.create_table("equipment_types",
                    sa.Column("code", sa.String(32), nullable=False),
                    sa.Column("label", sa.String(200), nullable=False),
                    sa.Column("default_model_key", sa.String(64), nullable=False),
                    sa.Column("default_footprint", JSONB, nullable=False),
                    sa.Column("telemetry_profile", sa.String(32)),
                    sa.PrimaryKeyConstraint("code", name=op.f("pk_equipment_types")))
    from app.services.layout import bootstrap  # shared, SQL-only backfill (see module docstring)

    conn = op.get_bind()
    bootstrap.seed_equipment_types(conn)
    op.drop_constraint(op.f("ck_assets_equipment_type"), "assets", type_="check")
    op.create_foreign_key(op.f("fk_assets_equipment_type_equipment_types"), "assets", "equipment_types",
                          ["equipment_type"], ["code"])

    # ── new tables ──
    op.create_table("floors",
                    sa.Column("id", sa.String(64), nullable=False),
                    sa.Column("building_id", sa.String(64), nullable=False),
                    sa.Column("name", sa.String(200), nullable=False),
                    sa.Column("floor_number", sa.Integer(), nullable=False),
                    sa.Column("elevation_m", sa.Float(), nullable=False),
                    sa.Column("floor_to_ceiling_height_m", sa.Float(), nullable=False),
                    sa.Column("footprint", JSONB, nullable=False),
                    sa.Column("display_order", sa.Integer(), nullable=False),
                    _active(), *_ts(),
                    sa.CheckConstraint("floor_to_ceiling_height_m > 0", name=op.f("ck_floors_height_positive")),
                    sa.ForeignKeyConstraint(["building_id"], ["buildings.id"],
                                            name=op.f("fk_floors_building_id_buildings")),
                    sa.PrimaryKeyConstraint("id", name=op.f("pk_floors")),
                    sa.UniqueConstraint("building_id", "floor_number", name="uq_floors_building_number"))
    op.create_index(op.f("ix_floors_building_id"), "floors", ["building_id"])
    op.create_table("spaces",
                    sa.Column("id", sa.String(64), nullable=False),
                    sa.Column("floor_id", sa.String(64), nullable=False),
                    sa.Column("zone_id", sa.String(64)),
                    sa.Column("name", sa.String(200), nullable=False),
                    sa.Column("code", sa.String(32), nullable=False),
                    sa.Column("space_type", sa.String(16), nullable=False),
                    sa.Column("geometry", JSONB, nullable=False),
                    sa.Column("area_sq_m", sa.Float(), nullable=False),
                    sa.Column("ceiling_height_m", sa.Float()),
                    sa.Column("floor_material", sa.String(64)),
                    sa.Column("allow_overlap", sa.Boolean(), server_default=sa.text("false"), nullable=False),
                    _active(), *_ts(),
                    sa.CheckConstraint(_in("space_type", SPACE_TYPES), name=op.f("ck_spaces_space_type")),
                    sa.ForeignKeyConstraint(["floor_id"], ["floors.id"], name=op.f("fk_spaces_floor_id_floors")),
                    sa.ForeignKeyConstraint(["zone_id"], ["zones.id"], name=op.f("fk_spaces_zone_id_zones")),
                    sa.PrimaryKeyConstraint("id", name=op.f("pk_spaces")),
                    sa.UniqueConstraint("floor_id", "code", name="uq_spaces_floor_code"))
    op.create_index(op.f("ix_spaces_floor_id"), "spaces", ["floor_id"])
    op.create_table("walls",
                    sa.Column("id", sa.String(64), nullable=False),
                    sa.Column("floor_id", sa.String(64), nullable=False),
                    sa.Column("kind", sa.String(16), nullable=False),
                    *[sa.Column(c, sa.Float(), nullable=False) for c in ("x0", "z0", "x1", "z1", "height_m",
                                                                         "thickness_m")],
                    sa.Column("material", sa.String(64)),
                    sa.Column("openings", JSONB, nullable=False),
                    _active(), *_ts(),
                    sa.CheckConstraint(_in("kind", ("EXTERIOR", "INTERIOR", "PARTITION")), name=op.f("ck_walls_kind")),
                    sa.CheckConstraint("(x0 <> x1) OR (z0 <> z1)", name=op.f("ck_walls_length_positive")),
                    sa.ForeignKeyConstraint(["floor_id"], ["floors.id"], name=op.f("fk_walls_floor_id_floors")),
                    sa.PrimaryKeyConstraint("id", name=op.f("pk_walls")))
    op.create_index(op.f("ix_walls_floor_id"), "walls", ["floor_id"])
    op.create_table("structural_elements",
                    sa.Column("id", sa.String(64), nullable=False),
                    sa.Column("building_id", sa.String(64), nullable=False),
                    sa.Column("kind", sa.String(16), nullable=False),
                    sa.Column("name", sa.String(200), nullable=False),
                    sa.Column("base_floor_id", sa.String(64), nullable=False),
                    sa.Column("serves_floor_ids", JSONB, nullable=False),
                    sa.Column("geometry", JSONB, nullable=False),
                    sa.Column("properties", JSONB, nullable=False),
                    _active(), *_ts(),
                    sa.CheckConstraint(_in("kind", ("STAIRS", "ELEVATOR", "PLATFORM", "WALKWAY")),
                                       name=op.f("ck_structural_elements_kind")),
                    sa.CheckConstraint("kind NOT IN ('STAIRS', 'ELEVATOR') OR jsonb_array_length(serves_floor_ids) >= 2",
                                       name=op.f("ck_structural_elements_vertical_floors")),
                    sa.ForeignKeyConstraint(["building_id"], ["buildings.id"],
                                            name=op.f("fk_structural_elements_building_id_buildings")),
                    sa.ForeignKeyConstraint(["base_floor_id"], ["floors.id"],
                                            name=op.f("fk_structural_elements_base_floor_id_floors")),
                    sa.PrimaryKeyConstraint("id", name=op.f("pk_structural_elements")))
    op.create_table("factory_layout_revisions",
                    sa.Column("id", sa.UUID(), nullable=False),
                    sa.Column("site_id", sa.String(64), nullable=False),
                    sa.Column("revision_number", sa.Integer()),
                    sa.Column("status", sa.String(16), nullable=False),
                    sa.Column("is_current", sa.Boolean(), server_default=sa.text("false"), nullable=False),
                    sa.Column("layout_snapshot", JSONB, nullable=False),
                    sa.Column("draft_version", sa.Integer(), server_default=sa.text("1"), nullable=False),
                    sa.Column("based_on_revision_id", sa.UUID()),
                    sa.Column("change_summary", sa.Text()),
                    sa.Column("created_by", sa.UUID()),
                    sa.Column("updated_by", sa.UUID()),
                    sa.Column("published_by", sa.UUID()),
                    *_ts(),
                    sa.Column("published_at", TS),
                    sa.CheckConstraint(_in("status", ("DRAFT", "PUBLISHED", "ARCHIVED")),
                                       name=op.f("ck_factory_layout_revisions_status")),
                    sa.ForeignKeyConstraint(["site_id"], ["sites.id"], name=op.f("fk_factory_layout_revisions_site_id_sites")),
                    sa.ForeignKeyConstraint(["created_by"], ["users.id"],
                                            name=op.f("fk_factory_layout_revisions_created_by_users")),
                    sa.ForeignKeyConstraint(["updated_by"], ["users.id"],
                                            name=op.f("fk_factory_layout_revisions_updated_by_users")),
                    sa.ForeignKeyConstraint(["published_by"], ["users.id"],
                                            name=op.f("fk_factory_layout_revisions_published_by_users")),
                    sa.PrimaryKeyConstraint("id", name=op.f("pk_factory_layout_revisions")),
                    sa.UniqueConstraint("site_id", "revision_number", name="uq_factory_layout_revisions_site_number"))
    op.create_index("uq_factory_layout_revisions_one_draft", "factory_layout_revisions", ["site_id"], unique=True,
                    postgresql_where=sa.text("status = 'DRAFT'"))
    op.create_index("uq_factory_layout_revisions_one_current", "factory_layout_revisions", ["site_id"],
                    unique=True, postgresql_where=sa.text("is_current AND status = 'PUBLISHED'"))

    # ── assets / navigation / users ──
    op.add_column("assets", sa.Column("floor_id", sa.String(64)))
    op.add_column("assets", sa.Column("space_id", sa.String(64)))
    op.add_column("assets", sa.Column("lifecycle_status", sa.String(16), server_default="ACTIVE", nullable=False))
    op.add_column("assets", sa.Column("retired_at", TS))
    op.add_column("assets", sa.Column("retired_by", sa.UUID()))
    op.create_foreign_key(op.f("fk_assets_floor_id_floors"), "assets", "floors", ["floor_id"], ["id"])
    op.create_foreign_key(op.f("fk_assets_space_id_spaces"), "assets", "spaces", ["space_id"], ["id"])
    op.create_foreign_key(op.f("fk_assets_retired_by_users"), "assets", "users", ["retired_by"], ["id"])
    op.create_check_constraint(op.f("ck_assets_lifecycle_status"), "assets",
                               _in("lifecycle_status", ("ACTIVE", "RETIRED")))

    op.add_column("nav_nodes", sa.Column("floor_id", sa.String(64)))
    op.add_column("nav_nodes", sa.Column("space_id", sa.String(64)))
    op.add_column("nav_nodes", sa.Column("asset_id", sa.String(32)))
    op.create_foreign_key(op.f("fk_nav_nodes_floor_id_floors"), "nav_nodes", "floors", ["floor_id"], ["id"])
    op.create_foreign_key(op.f("fk_nav_nodes_space_id_spaces"), "nav_nodes", "spaces", ["space_id"], ["id"])

    op.add_column("nav_edges", sa.Column("edge_type", sa.String(24), server_default="WALK", nullable=False))
    op.add_column("nav_edges", sa.Column("cost_m", sa.Float()))
    op.add_column("nav_edges", sa.Column("structural_element_id", sa.String(64)))
    op.add_column("nav_edges", sa.Column("required_permission", sa.String(64)))
    op.add_column("nav_edges", sa.Column("metadata", JSONB, server_default=sa.text("'{}'::jsonb"), nullable=False))
    op.create_foreign_key(op.f("fk_nav_edges_structural_element_id_structural_elements"), "nav_edges",
                          "structural_elements", ["structural_element_id"], ["id"])

    op.drop_constraint(op.f("ck_users_role"), "users", type_="check")
    op.create_check_constraint(op.f("ck_users_role"), "users", _in("role", NEW_ROLES))

    # ── data-preserving backfill (no-op on an empty database; the seed bootstraps those) ──
    lay = json.loads(LAYOUT_JSON.read_text(encoding="utf-8")) if LAYOUT_JSON.exists() else None
    bootstrap.backfill(conn, lay)
    bootstrap.ensure_initial_revision(conn)


def downgrade() -> None:
    conn = op.get_bind()
    # values the old schema cannot represent must be resolved explicitly, never dropped silently
    bad = conn.execute(sa.text(f"SELECT asset_id FROM assets WHERE NOT ({_in('equipment_type', LEGACY_EQUIPMENT)})"
                               )).scalars().all()
    if bad:
        raise RuntimeError(f"Cannot downgrade 0002: assets with non-legacy equipment types {bad}")
    # PLANT_ADMIN accounts cannot exist in the old role CHECK: keep the rows (FK history) but deactivate them
    op.execute("UPDATE users SET role = 'OPERATOR', is_active = false WHERE role = 'PLANT_ADMIN'")
    op.drop_constraint(op.f("ck_users_role"), "users", type_="check")
    op.create_check_constraint(op.f("ck_users_role"), "users", _in("role", OLD_ROLES))

    op.drop_constraint(op.f("fk_nav_edges_structural_element_id_structural_elements"), "nav_edges", type_="foreignkey")
    for c in ("metadata", "required_permission", "structural_element_id", "cost_m", "edge_type"):
        op.drop_column("nav_edges", c)
    op.drop_constraint(op.f("fk_nav_nodes_space_id_spaces"), "nav_nodes", type_="foreignkey")
    op.drop_constraint(op.f("fk_nav_nodes_floor_id_floors"), "nav_nodes", type_="foreignkey")
    for c in ("asset_id", "space_id", "floor_id"):
        op.drop_column("nav_nodes", c)
    op.drop_constraint(op.f("ck_assets_lifecycle_status"), "assets", type_="check")
    op.drop_constraint(op.f("fk_assets_retired_by_users"), "assets", type_="foreignkey")
    op.drop_constraint(op.f("fk_assets_space_id_spaces"), "assets", type_="foreignkey")
    op.drop_constraint(op.f("fk_assets_floor_id_floors"), "assets", type_="foreignkey")
    for c in ("retired_by", "retired_at", "lifecycle_status", "space_id", "floor_id"):
        op.drop_column("assets", c)

    op.drop_index("uq_factory_layout_revisions_one_current", table_name="factory_layout_revisions")
    op.drop_index("uq_factory_layout_revisions_one_draft", table_name="factory_layout_revisions")
    op.drop_table("factory_layout_revisions")
    op.drop_table("structural_elements")
    op.drop_index(op.f("ix_walls_floor_id"), table_name="walls")
    op.drop_table("walls")
    op.drop_index(op.f("ix_spaces_floor_id"), table_name="spaces")
    op.drop_table("spaces")
    op.drop_index(op.f("ix_floors_building_id"), table_name="floors")
    op.drop_table("floors")

    op.drop_constraint(op.f("fk_assets_equipment_type_equipment_types"), "assets", type_="foreignkey")
    op.create_check_constraint(op.f("ck_assets_equipment_type"), "assets", _in("equipment_type", LEGACY_EQUIPMENT))
    op.drop_table("equipment_types")
    for c in ("is_active", "metadata", "structural_grid", "ridge_height", "default_floor_height_m", "rotation_deg",
              "origin_z", "origin_x"):
        op.drop_column("buildings", c)
    op.drop_column("sites", "settings")
