"""Swap serializers: a negotiation as each of its two sides reads it."""

from rest_framework import serializers

from core.models import SwapRequest
from core.serializers.thing import collection_look
from core.services.swap_service import offerable_things
from core.utils import asset_url


def thing_brief(thing):
    """What a negotiation shows of a thing: enough for a card."""
    return {
        "code": thing.code,
        "headline": thing.headline,
        "thumbnail_url": asset_url(thing.thumbnail) if thing.thumbnail else "",
        "status": thing.status,
    }


def _person(user):
    # Bare name: the two sides are members of one group, and no address is shown.
    return {"code": user.code, "name": user.name}


class SwapSerializer(serializers.ModelSerializer):
    """A negotiation in a list: the thing asked for, the two sides, the offer on the
    table, whose turn it is and whether it is the reader's."""

    thing = serializers.SerializerMethodField()
    owner = serializers.SerializerMethodField()
    requester = serializers.SerializerMethodField()
    offered = serializers.SerializerMethodField()
    my_side = serializers.SerializerMethodField()
    my_turn = serializers.SerializerMethodField()
    collection_code = serializers.CharField(source="collection_id", read_only=True)
    collection_kind = serializers.CharField(source="collection.kind", read_only=True)

    class Meta:
        model = SwapRequest
        fields = [
            "code",
            "status",
            "turn",
            "my_side",
            "my_turn",
            "thing",
            "owner",
            "requester",
            "offered",
            "collection_code",
            "collection_kind",
            "created",
            "moved_at",
        ]

    def _reader(self):
        request = self.context.get("request")
        return request.user.code if request is not None else None

    def get_thing(self, obj):
        return thing_brief(obj.thing)

    def get_owner(self, obj):
        return _person(obj.owner)

    def get_requester(self, obj):
        return _person(obj.requester)

    def get_offered(self, obj):
        return [thing_brief(t) for t in obj.offered_in_order()]

    def get_my_side(self, obj):
        return obj.side_of(self._reader())

    def get_my_turn(self, obj):
        return obj.status == SwapRequest.Status.OPEN and obj.side_of(self._reader()) == obj.turn


class SwapDetailSerializer(SwapSerializer):
    """One negotiation, for its two sides: also the history of moves, the asker's
    things that can be put on the table, and the swap's title, palette, Koros wave and
    language (``collection_look``, as a thing's page gets them), so the page reads and
    looks like the group's."""

    requester_things = serializers.SerializerMethodField()

    class Meta(SwapSerializer.Meta):
        fields = [*SwapSerializer.Meta.fields, "history", "requester_things"]

    def to_representation(self, obj):
        return {**super().to_representation(obj), **collection_look(obj.collection)}

    def get_requester_things(self, obj):
        return [thing_brief(t) for t in offerable_things(obj.collection, obj.requester)]
