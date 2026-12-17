"""persist unsolved game result

Revision ID: a81c4f2d9e10
Revises: f3e47400da7d
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "a81c4f2d9e10"
down_revision = "f3e47400da7d"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "lobbies",
        sa.Column("unsolved_result", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("lobbies", "unsolved_result")
