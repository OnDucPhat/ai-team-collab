"""Bounded cleanup of expired drafts and detached assets; dry-run by default."""

import argparse
import logging
from datetime import UTC, datetime

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.core.database import get_engine
from app.features.channels.service import transaction
from app.features.messages.attachment_models import Attachment
from app.features.messages.attachment_service import destroy_assets
from app.features.messages.attachment_store import AttachmentStore
from app.features.messages.models import Message

logger = logging.getLogger(__name__)


def candidates():
    return or_(
        Attachment.state == "deleting",
        and_(
            Attachment.state.in_(["uploading", "ready"]),
            Attachment.expires_at <= datetime.now(UTC),
        ),
        and_(
            Attachment.state == "attached",
            or_(
                Attachment.message_id.is_(None),
                Attachment.channel_id.is_(None),
                Attachment.owner_id.is_(None),
                Attachment.message_id.in_(
                    select(Message.id).where(Message.deleted_at.is_not(None))
                ),
            ),
        ),
    )


def cleanup(session, *, apply=False, limit=100, deferred=None):
    with transaction(session):
        rows = list(
            session.scalars(
                select(Attachment)
                .where(candidates())
                .order_by(Attachment.expires_at, Attachment.id)
                .limit(limit)
                .with_for_update(skip_locked=True)
            )
        )
        assets = [
            (row.id, row.public_id, row.resource_type, bool(row.preview_size))
            for row in rows
        ]
        if not apply:
            return len(assets)
        for row in rows:
            row.state = "deleting"
    completed = 0
    store = AttachmentStore()
    for asset_id, public_id, resource_type, preview in assets:
        try:
            destroy_assets(store, public_id, resource_type, preview)
            with transaction(session):
                asset = session.scalar(
                    select(Attachment)
                    .where(Attachment.id == asset_id, Attachment.state == "deleting")
                    .with_for_update()
                )
                if asset:
                    session.delete(asset)
            completed += 1
        except Exception as error:
            session.rollback()
            logger.warning(
                "Attachment cleanup deferred: id=%s type=%s",
                asset_id,
                type(error).__name__,
            )
            if deferred is not None:
                deferred.append(asset_id)
    return completed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Delete candidates; default only counts them.",
    )
    parser.add_argument("--limit", type=int, default=100)
    args = parser.parse_args()
    if not 1 <= args.limit <= 1000:
        parser.error("limit must be between 1 and 1000")
    deferred = []
    with Session(get_engine()) as session:
        count = cleanup(session, apply=args.apply, limit=args.limit, deferred=deferred)
    print(f"Attachments {'cleaned' if args.apply else 'eligible'}: {count}")
    if deferred:
        print(f"Attachments deferred: {len(deferred)}")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
