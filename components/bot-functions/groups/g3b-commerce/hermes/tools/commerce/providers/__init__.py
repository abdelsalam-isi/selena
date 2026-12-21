"""Provider clients for G3b commerce (Hermes side, candidate)."""

from .amadeus import AmadeusClient
from .duffel import DuffelClient
from .ebay import EbayBrowseClient
from .opentable import OpenTableClient
from .rail import (FailingRailProvider, RailProvider, StubRailProvider,
                   UnavailableRailProvider)
from .shopify_ucp import ShopifyUcpClient
from .stripe_payments import StripeClient, verify_webhook_signature
from .ticketmaster import TicketmasterClient

__all__ = [
    "AmadeusClient", "DuffelClient", "EbayBrowseClient", "OpenTableClient",
    "RailProvider", "StubRailProvider", "UnavailableRailProvider",
    "FailingRailProvider",
    "ShopifyUcpClient", "StripeClient", "verify_webhook_signature",
    "TicketmasterClient",
]
