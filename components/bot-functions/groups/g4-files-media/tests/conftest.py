"""Test setup: put the candidate tree first on sys.path so
``import hermes.g4...`` resolves to the G4 candidate, not anything live."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "candidate"))
