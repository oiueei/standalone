from django.core.management.base import BaseCommand

from core.models.booking import BookingPeriod
from core.services.swap_service import expire_swaps


class Command(BaseCommand):
    help = "Expire PENDING bookings that have passed the expiry time"

    def handle(self, *args, **options):
        count = BookingPeriod.expire_old_pending()
        self.stdout.write(self.style.SUCCESS(f"Expired {count} bookings"))
        # Swaps with no move in a week lapse here too: the daily run is the same.
        swaps = expire_swaps()
        self.stdout.write(self.style.SUCCESS(f"Expired {swaps} swaps"))
