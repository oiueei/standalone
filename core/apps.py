from django.apps import AppConfig


class CoreConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "core"

    def ready(self):
        # `checks` registers the deploy-time checks for the two settings a
        # deployment points at its own code (both resolve lazily at runtime, so
        # without them a typo in either config var reaches a booted dyno);
        # `asset_cleanup` registers the signal handlers that destroy a stored
        # file when its row is deleted or a save drops its key;
        # `deletion_events` registers the receivers that log a deletion in the
        # Event log whichever way the row goes; `single_collection` refuses to put
        # a thing in a second collection; `collection_slugs` quarantines a released
        # web address; `google_calendar_revocation` revokes the Google token of a
        # calendar link however the link is deleted; `google_calendar_ledger` lets
        # the sync take out the event of an ended reservation once it is deleted.
        from core import checks  # noqa: F401
        from core.services import (  # noqa: F401
            asset_cleanup,
            collection_slugs,
            deletion_events,
            google_calendar_ledger,
            google_calendar_revocation,
            single_collection,
        )
