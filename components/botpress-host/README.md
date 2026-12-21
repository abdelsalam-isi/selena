# Batch Assistant Bot — staging implementation (sweep-2 idea #3)

Botpress-style bot that answers batchmates for the owner. STAGING ONLY.

## Run
```bash
python3 -m unittest discover -s tests -v   # tests (stdlib only, no deps)
python3 -m bot.app                          # scripted demo conversation
python3 -m bot.app whatsapp u_001 "فين لينك الكويز؟"   # single turn
```

## Layout
- `DESIGN.md` — full design, incl. why no Botpress server is run.
- `bot/intents.py` — intent router (Arabic-normalised keyword scoring,
  threshold 0.55, short-query boost).
- `bot/knowledge_base.py` + `data/knowledge_base.json` — KB; 1 verified
  fact (ANS & CVS quiz link, live-verified 2026-11-17), 4 placeholders.
- `bot/flow_engine.py` — routing + answer/escalate decisions + per-user
  sessions (§36 isolation).
- `bot/escalation.py` — escalation queue (JSONL) + owner digest.
- `bot/identity.py` — "مساعد الدفعة" persona + impersonation guard.
- `bot/channels.py` — WhatsApp + Selena chat adapters; staging transport
  records only, live transport raises unconditionally.
- `bot/app.py` — demo CLI.
- `tests/test_bot.py` — 40 tests (known FAQ, unknown escalation,
  placeholder non-fabrication, never-impersonates-owner, per-user
  isolation, live-transport refusal, KB promotion guard).

## Shelter note (2026-11-17 ~03:50 EET)
`~/workspace` writes fail with Disk quota exceeded (EDQUOT) — confirmed via
exec probe AND file-tool write. Host staging dir
`/srv/selena-data/tmp/botpress-batch-bot-20261117/` was NOT reachable from
this cell: `ssh user@example.com` → Permission denied
(publickey), no key file present here. So this build is sheltered in
`/tmp/botpress-batch-bot-20261117/` (tmpfs, verified writable + read-back).
Move it to `~/workspace/botpress-batch-bot-20261117/` once the quota flap
clears, or to the host staging dir from a host-capable cell. /tmp does NOT
survive VM restarts — copy it out promptly.

## Deploy status: NOT DEPLOYED. See DESIGN.md § "What remains for deploy".
