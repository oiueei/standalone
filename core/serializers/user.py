"""
User serializers for OIUEEI.
"""

from rest_framework import serializers

from core.models import Language, User
from core.utils import asset_url
from core.validators import (
    LOCALIZED_DESCRIPTION_STORAGE,
    LOCALIZED_DESCRIPTION_VISIBLE,
    ImageIdField,
    LocalizedHeadlineField,
    LocalizedTextField,
    SafeHeadlineField,
)


class UserSerializer(serializers.ModelSerializer):
    """Full user serializer for authenticated user."""

    own_collections = serializers.SerializerMethodField()
    invited_collections = serializers.SerializerMethodField()
    things = serializers.SerializerMethodField()
    photo_url = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "code",
            "email",
            "name",
            "created",
            "last_activity",
            "own_collections",
            "invited_collections",
            "things",
            "headline",
            "about",
            "photo",
            "photo_url",
            "notify_activity",
            "notify_news",
            "age_range",
            "postal_code",
            "language",
        ]
        read_only_fields = [
            "code",
            "email",
            "created",
            "last_activity",
            "own_collections",
            "invited_collections",
            "things",
        ]

    def get_photo_url(self, obj):
        return asset_url(obj.photo)

    def get_own_collections(self, obj):
        return list(obj.owned_collections.values_list("code", flat=True))

    def get_invited_collections(self, obj):
        return list(obj.invited_to_collections.values_list("code", flat=True))

    def get_things(self, obj):
        return list(obj.owned_things.values_list("code", flat=True))


class UserPublicSerializer(serializers.ModelSerializer):
    """Public user profile serializer (limited fields)."""

    photo_url = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "code",
            "name",
            "headline",
            "about",
            "photo_url",
            "created",
        ]

    def get_photo_url(self, obj):
        return asset_url(obj.photo)


class UserUpdateSerializer(serializers.ModelSerializer):
    """Serializer for updating user profile."""

    name = SafeHeadlineField(max_length=32, required=False, allow_blank=True)
    # One text, or one per language; the limit is each language's. Read back as
    # stored: the page resolves the reader's.
    headline = LocalizedHeadlineField(max_length=64, required=False, allow_blank=True)
    about = LocalizedTextField(
        max_length=LOCALIZED_DESCRIPTION_VISIBLE,
        storage_max_length=LOCALIZED_DESCRIPTION_STORAGE,
        required=False,
        allow_blank=True,
    )
    photo = ImageIdField(folder="oiueei/users", required=False, allow_blank=True)
    age_range = serializers.ChoiceField(
        choices=User.AgeRange.choices, required=False, allow_blank=True
    )
    postal_code = SafeHeadlineField(max_length=10, required=False, allow_blank=True)
    # Blank = inherit (the collection's language, else the deployment default).
    language = serializers.ChoiceField(choices=Language.choices, required=False, allow_blank=True)

    class Meta:
        model = User
        fields = [
            "name",
            "headline",
            "about",
            "photo",
            "notify_activity",
            "notify_news",
            "age_range",
            "postal_code",
            "language",
        ]
