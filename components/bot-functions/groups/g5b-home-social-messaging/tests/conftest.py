"""G5b tests — stdlib-only pytest. No network access anywhere:
every provider call goes through StubTransport."""

import os
import sys

sys.path.insert(0, os.path.join(
    os.path.dirname(__file__), "..", "candidate", "hermes"))

import pytest  # noqa: E402

from connectors.base import StubTransport  # noqa: E402
from sentinel.vault import Vault  # noqa: E402


@pytest.fixture()
def vault():
    return Vault()


@pytest.fixture()
def stub():
    return StubTransport()


def canned_states():
    return [
        {"entity_id": "light.living_room", "state": "on",
         "attributes": {"friendly_name": "Living Room"}},
        {"entity_id": "camera.front_door", "state": "recording",
         "attributes": {"friendly_name": "Front Door"}},
        {"entity_id": "lock.main", "state": "locked",
         "attributes": {"friendly_name": "Main Door"}},
        {"entity_id": "switch.fan", "state": "off",
         "attributes": {"friendly_name": "Fan"}},
    ]
