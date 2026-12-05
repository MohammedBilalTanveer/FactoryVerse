"""layout integrity: persisted machine overlap policy (assets.allow_overlap).

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-05
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0004"
down_revision: Union[str, None] = "0003"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("assets", sa.Column("allow_overlap", sa.Boolean(), nullable=False,
                                      server_default=sa.text("false")))


def downgrade() -> None:
    op.drop_column("assets", "allow_overlap")
