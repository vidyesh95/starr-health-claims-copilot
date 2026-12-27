# Eval: hindi

Run `evmy5q7riu` against http://localhost:8092, 2026-12-27T10:49:32.696Z.

## Field accuracy

| field | precision | recall | F1 |
| --- | --- | --- | --- |
| patient_name | 0.000 | 0.000 | 0.000 |
| admission_date | 1.000 | 1.000 | 1.000 |
| discharge_date | 1.000 | 1.000 | 1.000 |
| diagnosis | 1.000 | 1.000 | 1.000 |
| total_billed | 1.000 | 1.000 | 1.000 |

## Decisions and amounts

| metric | value |
| --- | --- |
| labelled claims (answered) | 1 (1) |
| decision accuracy | 100.0% (1/1) |
| payable MAE, INR | 0.00 |
| payable within INR 1 | 1/1 |
| fraud false alarms on gold non-query claims | 0/0 |

## Misses

| claim | what | expected | got |
| --- | --- | --- | --- |
| HINDI-1 | patient_name | Lalitha Bhatt | Lalita Bhatt |

## Latency and cost

End to end (submit to ready, 1 claims): p50 23196 ms, p95 23196 ms.

LLM cost: INR 1.586 per claim (max 1.586, total 1.59 over 1).

| step | count | p50 ms | p95 ms |
| --- | --- | --- | --- |
| llm: page_extract | 4 | 1829 | 2830 |
| llm: page_escalate | 4 | 2981 | 5205 |
| llm: clause_explanation | 2 | 555 | 12002 |
| claim.extracted | 1 | 8185 | 8185 |
| policy.fetched | 1 | 8813 | 8813 |
| claim.ready | 1 | 22342 | 22342 |
