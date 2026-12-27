# Eval: gold

Run `evmy5q7rhb` against http://localhost:8093, 2026-12-27T10:49:32.642Z.

## Gates

| gate | result | score |
| --- | --- | --- |
| gold decisions | PASS | 20/20 (need all) |
| gold payables within INR 1 | PASS | 20/20 (need 19) |

## Field accuracy

| field | precision | recall | F1 |
| --- | --- | --- | --- |
| patient_name | 1.000 | 1.000 | 1.000 |
| admission_date | 1.000 | 1.000 | 1.000 |
| discharge_date | 1.000 | 1.000 | 1.000 |
| diagnosis | 1.000 | 1.000 | 1.000 |
| total_billed | 1.000 | 1.000 | 1.000 |

## Decisions and amounts

| metric | value |
| --- | --- |
| labelled claims (answered) | 20 (20) |
| decision accuracy | 100.0% (20/20) |
| payable MAE, INR | 0.00 |
| payable within INR 1 | 20/20 |
| fraud false alarms on gold non-query claims | 0/18 |

## Misses

None.

## Latency and cost

End to end (submit to ready, 20 claims): p50 9056 ms, p95 14107 ms.

LLM cost: INR 0.815 per claim (max 1.351, total 16.30 over 20).

| step | count | p50 ms | p95 ms |
| --- | --- | --- | --- |
| llm: page_extract | 92 | 1676 | 3189 |
| llm: clause_explanation | 20 | 743 | 907 |
| llm: page_escalate | 4 | 5476 | 6062 |
| claim.extracted | 20 | 6345 | 11704 |
| policy.fetched | 20 | 3860 | 9670 |
| claim.ready | 20 | 7978 | 12940 |
