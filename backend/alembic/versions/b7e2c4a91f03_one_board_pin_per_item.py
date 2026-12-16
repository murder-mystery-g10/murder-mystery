"""one board pin per item

Revision ID: b7e2c4a91f03
Revises: 37d105c6c7e4
Create Date: 2026-12-12 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = 'b7e2c4a91f03'
down_revision: Union[str, Sequence[str], None] = '37d105c6c7e4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    # Boards from before this rule can hold the same clue, suspect or quote twice: keep the
    # oldest pin of each (its strings stay), the copies and their strings go.
    op.execute(
        """
        DELETE FROM board_items AS copy
        USING board_items AS kept
        WHERE copy.ref IS NOT NULL
          AND kept.lobby_id = copy.lobby_id
          AND kept.kind = copy.kind
          AND kept.ref = copy.ref
          AND (kept.created_at, kept.id) < (copy.created_at, copy.id)
        """
    )
    op.create_index(
        'uq_board_items_one_pin_per_ref',
        'board_items',
        ['lobby_id', 'kind', 'ref'],
        unique=True,
        postgresql_where=sa.text('ref IS NOT NULL'),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(
        'uq_board_items_one_pin_per_ref',
        table_name='board_items',
        postgresql_where=sa.text('ref IS NOT NULL'),
    )
