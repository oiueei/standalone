"""A collection palette edited in the admin has to name HDS colours and read at 4.5:1.

`Theeeme.clean` turns the six token names into hex (`COLOR_TOKENS`) and asks
`contrast_failures` the same pairings `Braaanding.clean` asks of the app's palette.
The twelve rows the migrations leave are the reference: if one of them failed,
the check or the table would be wrong, not the palette.
"""

import pytest
from django.contrib.admin.sites import AdminSite
from django.core.exceptions import ValidationError
from django_otp.admin import OTPAdminSite

from core.models import Theeeme

pytestmark = pytest.mark.django_db

CURATED = {
    "BUU331",
    "3NNG31",
    "H00774",
    "K3SS44",
    "K0P4R1",
    "KU11T4",
    "M377RO",
    "S0M0UU",
    "SP4740",
    "SU0M3N",
    "V44K0N",
    "5BC8W6",
}


def _readable(**changes):
    """Bussi as 0185 leaves it, with `changes` on top; not saved."""
    roles = {
        "color_01": "bus",
        "color_02": "fog-medium-light",
        "color_03": "suomenlinna",
        "color_04": "black",
        "color_05": "black",
        "color_06": "white",
    }
    return Theeeme(code="TST001", name="Test", **{**roles, **changes})


@pytest.mark.parametrize("code", sorted(CURATED))
def test_each_of_the_twelve_as_the_migrations_leave_them_is_accepted(code):
    Theeeme.objects.get(code=code).full_clean()


def test_a_readable_palette_is_accepted():
    _readable().full_clean()


def test_black_text_on_a_black_page_is_refused_and_names_the_body_text():
    with pytest.raises(ValidationError) as caught:
        _readable(color_04="black", color_02="black").full_clean()

    messages = caught.value.messages
    assert messages[0] == "This palette is not readable enough to paint a collection with:"
    assert any(m.startswith("body text (color_04 on color_02): 1.00:1") for m in messages)


def test_an_unknown_token_is_an_error_on_its_field_and_no_contrast_is_judged():
    with pytest.raises(ValidationError) as caught:
        _readable(color_03="bussi-blue").full_clean()

    assert caught.value.message_dict == {"color_03": ["Unknown colour token."]}


def test_a_light_button_label_on_a_light_button_is_refused():
    with pytest.raises(ValidationError) as caught:
        _readable(color_01="engel", color_06="white").full_clean()

    assert any(m.startswith("primary button (color_06 on color_01)") for m in caught.value.messages)


class TestThroughTheAdmin:
    """The guard has to hold where the rows are changed by hand: the admin's change form."""

    @pytest.fixture
    def past_the_second_factor(self, monkeypatch):
        # The admin sits behind django-otp; a test has no device to verify, and the
        # second factor is not what is being tested here.
        monkeypatch.setattr(OTPAdminSite, "has_permission", AdminSite.has_permission)

    def _post(self, admin_client, row, **changes):
        data = {
            "code": row.code,
            "name": row.name,
            **{f"color_0{i}": getattr(row, f"color_0{i}") for i in range(1, 7)},
            **changes,
        }
        return admin_client.post(f"/oiueei-admin/core/theeeme/{row.code}/change/", data)

    def test_an_unreadable_change_comes_back_with_the_error_and_the_row_stays(
        self, admin_client, past_the_second_factor
    ):
        row = Theeeme.objects.get(code="BUU331")
        before = Theeeme.objects.filter(code="BUU331").values().get()

        response = self._post(admin_client, row, color_02="black")

        assert response.status_code == 200
        assert b"not readable enough to paint a collection with" in response.content
        assert b"body text (color_04 on color_02)" in response.content
        assert Theeeme.objects.filter(code="BUU331").values().get() == before

    def test_a_readable_change_is_saved(self, admin_client, past_the_second_factor):
        row = Theeeme.objects.get(code="BUU331")

        response = self._post(admin_client, row, color_02="silver-medium-light")

        assert response.status_code == 302
        assert Theeeme.objects.get(code="BUU331").color_02 == "silver-medium-light"
