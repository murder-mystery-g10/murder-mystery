"""add disconnect and pause state

Revision ID: f3e47400da7d
Revises: 37d105c6c7e4
"""

from alembic import op
import sqlalchemy as sa

revision: str = 'f3e47400da7d'
down_revision = "37d105c6c7e4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "players",
        sa.Column("offline_since", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "players",
        sa.Column(
            "rooms_shared",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
    )
    op.add_column(
        "lobbies",
        sa.Column("paused_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "lobbies",
        sa.Column("pause_ends_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "lobbies",
        sa.Column(
            "total_paused_seconds",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("lobbies", "total_paused_seconds")
    op.drop_column("lobbies", "pause_ends_at")
    op.drop_column("lobbies", "paused_at")
    op.drop_column("players", "rooms_shared")
    op.drop_column("players", "offline_since")
