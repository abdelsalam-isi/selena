"""Configuration for the Hermes STT engine (candidate-only, G1).

Defaults are chosen for the Selena host reality, not for a datacentre:

* The default provider is the LOCAL Whisper engine (faster-whisper).
  Audio never leaves the server, there is no per-minute charge and no
  new credential is needed — the same privacy posture as the rest of
  Hermes (§36 isolation). The cost is RAM/CPU on the host.
* Model sizes are the small ones that fit a CPU-only host. large-v3
  needs ~8–10 GiB RAM (int8) and runs ~2.5x slower than real time on a
  desktop CPU, so it is NOT a default; it is an explicit opt-in for a
  host that has the headroom. `small` handles short voice turns;
  `medium` is the file-transcription default (better Arabic).
* Language codes are BCP-47-ish inputs (``ar``, ``ar-EG``, ``en-US``).
  Whisper-family models only understand the base language (``ar``),
  so regional variants are reduced to their base and the original
  variant is kept as a dialect hint in result metadata.
"""

from __future__ import annotations

import os

# --- provider selection -------------------------------------------------
# "local" (faster-whisper, DEFAULT), "gemini" (Gemini 3.5 Transcribe),
# or a provider instance passed explicitly. Env override exists so the
# deploy-time config can flip without a code change.
DEFAULT_PROVIDER = os.environ.get("SELENA_STT_PROVIDER", "local")

# --- local Whisper model sizes ------------------------------------------
# Voice turns are short utterances: small is fast enough on CPU and
# accurate enough for chat input; files get the bigger model.
DEFAULT_VOICE_MODEL = os.environ.get("SELENA_STT_VOICE_MODEL", "small")
DEFAULT_FILE_MODEL = os.environ.get("SELENA_STT_FILE_MODEL", "medium")
# Explicit opt-in only: "large-v3" (~3.1 GB weights, ~8-10 GiB RAM int8).
LOCAL_DEVICE = os.environ.get("SELENA_STT_DEVICE", "cpu")
LOCAL_COMPUTE_TYPE = os.environ.get("SELENA_STT_COMPUTE_TYPE", "int8")

# --- limits ---------------------------------------------------------------
# 25 MiB matches the OpenAI Whisper API file cap and keeps a single
# upload far below Selena's 200 MB turn-attachment allowance.
MAX_AUDIO_BYTES = int(os.environ.get("SELENA_STT_MAX_BYTES", str(25 * 1024 * 1024)))
# 1 hour: the Gemini 3.5 Transcribe per-request ceiling; also a sane
# upper bound for a local file job.
MAX_AUDIO_SECONDS = float(os.environ.get("SELENA_STT_MAX_SECONDS", "3600"))
# Voice turns (mic button / voice note) are capped at 10 minutes when
# the duration is measurable; longer recordings belong to file
# transcription, which runs as a background job instead of a turn.
MAX_VOICE_SECONDS = float(os.environ.get("SELENA_STT_MAX_VOICE_SECONDS", "600"))

# --- file-transcription surface -------------------------------------------
ALLOWED_AUDIO_EXTENSIONS = frozenset(
    {"wav", "mp3", "m4a", "ogg", "opus", "webm", "flac"}
)

# --- silence guard ---------------------------------------------------------
# 16-bit PCM WAV whose RMS level is below this is treated as silence
# (no speech) before any provider is called. Whisper is known to
# hallucinate text on silence; the VAD filter + this guard stop that.
# 50 / 32768 is roughly -56 dBFS — true silence / mic-off noise only.
SILENCE_RMS_THRESHOLD = 50.0

# --- Gemini provider --------------------------------------------------------
GEMINI_TRANSCRIBE_MODEL = os.environ.get(
    "SELENA_STT_GEMINI_MODEL", "gemini-3.5-transcribe"
)
# Files API upload base (resumable upload) + Interactions API, per
# Google's own REST examples (aistudio.google.com/docs/transcribe,
# /docs/files). gemini-3.5-transcribe does NOT use generateContent.
GEMINI_FILES_UPLOAD_URL = (
    "https://generativelanguage.googleapis.com/upload/v1beta/files"
)
GEMINI_INTERACTIONS_URL = (
    "https://generativelanguage.googleapis.com/v1beta/interactions"
)
# Residual uncertainty (GAP-1): Google's REST snippets disagree on
# this header — the transcribe guide's REST example omits it, the
# Files/get-started REST examples send "Api-Revision: 2026-05-20".
# We send it (empty string disables it) until the first real call
# settles which variant the server accepts.
GEMINI_API_REVISION = os.environ.get("SELENA_STT_GEMINI_API_REVISION", "2026-05-20")
# 120s: file jobs can be long; voice turns use the local engine anyway.
GEMINI_TIMEOUT_SECONDS = 120
