"""Money value for G3b commerce (Hermes side, candidate).

Amounts are ALWAYS integer minor units (cents/halalas) + ISO-4217 code.
Floats are rejected at the boundary: a float price is a rounding bug
waiting to become a wrong charge.
"""

from __future__ import annotations

from dataclasses import dataclass

from .errors import ValidationError

_ZERO_DECIMAL = frozenset({"JPY", "KRW", "VND", "CLP"})


@dataclass(frozen=True)
class Money:
    amount_minor: int
    currency: str  # ISO-4217, upper-case, e.g. "USD", "EGP", "SAR"

    def __post_init__(self):
        if not isinstance(self.amount_minor, int) or isinstance(self.amount_minor, bool):
            raise ValidationError("amount_minor must be an integer number of minor units.")
        if self.amount_minor < 0:
            raise ValidationError("Money amount cannot be negative.")
        if not self.currency or self.currency != self.currency.upper() or len(self.currency) != 3:
            raise ValidationError("currency must be a 3-letter ISO-4217 code.")

    @property
    def major(self) -> str:
        """Human display only, e.g. '12.50 USD' / '450 JPY'. Never used
        for charging. Zero-decimal currencies render with no fraction
        part (``450 JPY``, not ``450.0 JPY``)."""
        places = 0 if self.currency in _ZERO_DECIMAL else 2
        if places == 0:
            return f"{self.amount_minor} {self.currency}"
        div = 10 ** places
        return f"{self.amount_minor // div}.{self.amount_minor % div:0{places}d} {self.currency}"

    def to_dict(self) -> dict:
        return {"amount_minor": self.amount_minor, "currency": self.currency}

    @classmethod
    def from_dict(cls, d: dict) -> "Money":
        """Strict: ``amount_minor`` must already be an int. A float is
        rejected, never coerced (``12.5 -> 12`` would silently lose
        money). Same for bools and strings."""
        amount = d["amount_minor"]
        if isinstance(amount, bool) or not isinstance(amount, int):
            raise ValidationError(
                "amount_minor must be an integer number of minor units "
                "(floats are rejected, never coerced).")
        return cls(amount, str(d["currency"]))
