#!/bin/sh
# G3a connector tests — no network, no credentials, no live writes.
cd "$(dirname "$0")/.." || exit 1
python3 -m pytest tests/ -q
