"""Pytest path setup for the G1 candidate: import hermes.stt from candidate/."""

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "candidate"))
