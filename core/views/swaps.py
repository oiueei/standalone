"""Swap views: asking for a thing in a swap, and every move of its negotiation.

Only its two sides see a negotiation: anyone else gets a 404, as if it did not exist.
Every refusal is coded (``swap_service.SwapError``).
"""

from django.db.models import Q
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django_ratelimit.decorators import ratelimit
from rest_framework import serializers, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import SwapRequest
from core.serializers.swap import SwapDetailSerializer, SwapSerializer
from core.services import swap_service
from core.validators import SafeTextField
from core.views._helpers import get_viewable_thing

_SWAPS = SwapRequest.objects.select_related(
    "thing", "owner", "requester", "collection"
).prefetch_related("offered")


def _detail(swap, request, code=status.HTTP_200_OK):
    swap = _SWAPS.get(code=swap.code)
    return Response(SwapDetailSerializer(swap, context={"request": request}).data, status=code)


def _refused(exc):
    return Response(exc.as_body(), status=exc.status_code)


class ThingSwapView(APIView):
    """POST /api/v1/things/{thing_code}/swap/ — ask for a thing in a swap (``{note?}``)."""

    permission_classes = [IsAuthenticated]

    @method_decorator(ratelimit(key="user", rate="24/h", method="POST", block=True))
    def post(self, request, thing_code):
        thing, denied = get_viewable_thing(thing_code, request.user.code, "Not authorized")
        if denied:
            return denied
        try:
            note = SafeTextField(max_length=512, required=False, allow_blank=True).run_validation(
                request.data.get("note", "")
            )
        except serializers.ValidationError as exc:
            return Response({"note": exc.detail}, status=status.HTTP_400_BAD_REQUEST)
        try:
            swap = swap_service.request_swap(thing, request.user, note)
        except swap_service.SwapError as exc:
            return _refused(exc)
        return _detail(swap, request, status.HTTP_201_CREATED)


class SwapListView(APIView):
    """GET /api/v1/swaps/ — the reader's negotiations, from either side, latest move first."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        swaps = _SWAPS.filter(Q(owner=request.user) | Q(requester=request.user)).order_by(
            "-moved_at"
        )
        return Response(SwapSerializer(swaps, many=True, context={"request": request}).data)


def _own_swap(request, swap_code):
    swap = get_object_or_404(_SWAPS, code=swap_code)
    if swap.side_of(request.user.code) is None:
        # Somebody else's negotiation does not exist, as far as the reader can tell.
        raise Http404
    return swap


class SwapDetailView(APIView):
    """GET /api/v1/swaps/{code}/ — one negotiation, for its two sides."""

    permission_classes = [IsAuthenticated]

    def get(self, request, swap_code):
        return _detail(_own_swap(request, swap_code), request)


class SwapMoveView(APIView):
    """POST /api/v1/swaps/{code}/{offer|accept|reject|withdraw}/ — a move.

    ``offer`` takes ``{"things": [codes]}``; the others no body."""

    permission_classes = [IsAuthenticated]

    @method_decorator(ratelimit(key="user", rate="48/h", method="POST", block=True))
    def post(self, request, swap_code, move):
        swap = _own_swap(request, swap_code)
        try:
            if move == "offer":
                things = request.data.get("things")
                swap_service.offer(swap, request.user, things if isinstance(things, list) else [])
            else:
                getattr(swap_service, move)(swap, request.user)
        except swap_service.SwapError as exc:
            return _refused(exc)
        return _detail(swap, request)
