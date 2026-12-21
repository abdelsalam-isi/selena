# Proof run — student-data MCP server (idea #4)

Fixed proof time: 2026-11-17T12:00:00+02:00 (Africa/Cairo)
Real proof_cards.db md5: 07d860e4632005bfdb139c38397f7d03

- Fixture-schema gap: the exam-mode fixture DB has no `created_at` column (staged CardStore requires it); the proof copy was migrated (column added, neutral value) — original file untouched (md5 39c6af329d2dedae42ba4646ad46861d).
- A (real DB copy): 20 cards, 1 topic, 0 due, need 0.0750, meanR 1.0, countdown 13d 11h — all as expected.
- B (fixture pair): ranking أكسدة الأحماض الدهنية > هضم وامتصاص الدهون > تصنيف الدهون > الكوليسترول; exam 20/24; today 15 due; session exam-06c722032de7 (8 MCQ + 2 essays, no answers leaked).
- C (write copy): rated «ما هو تعريف الليبيد؟…» Good → review, reps 5, next due 2026-11-22T12:00:00+02:00; cross-user rating rejected; original DB md5 unchanged.
- D (JSON-RPC stdio): initialize → tools/list (7) → tools/call ×7 → ping → unknown method -32601 — all green.

PROOF OK — all assertions passed.