# Eval: all60

Run `LIVE60` against https://claims.qatoto.com, 2026-12-27T10:50:56.872Z.

DATABASE_URL not set: no cost or per-step latency.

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

End to end (submit to ready, 60 claims): p50 26439 ms, p95 34640 ms.

LLM cost per claim: not available (needs DATABASE_URL and recorded llm_calls).

## Claims without gold (check by hand)

| claim | decision | payable | type | billed | patient | admitted | discharged | diagnosis | flags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CLM021 | partial | 99478 | inpatient | 143800 | Naveen Menon | 2026-11-07 | 2026-11-11 | Fracture of radius | - |
| CLM022 | approve | 96800 | inpatient | 97400 | Ramesh Iyer | 2026-11-05 | 2026-11-11 | Typhoid fever | - |
| CLM023 | query | 36200 | inpatient | 38000 | Rekha Bhatt | 2026-10-05 | 2026-10-09 | Typhoid fever | name_age_mismatch |
| CLM024 | approve | 109500 | inpatient | 110700 | Mohan Pillai | 2026-10-06 | 2026-10-10 | Acute appendicitis | - |
| CLM025 | partial | 43920 | inpatient | 56750 | Arvind Naidu | 2026-11-17 | 2026-11-23 | Dengue fever | - |
| CLM026 | approve | 97700 | inpatient | 98900 | Naveen Menon | 2026-10-11 | 2026-10-14 | Kidney stones | - |
| CLM027 | partial | 40000 | inpatient | 110000 | Lalitha Saxena | 2026-10-11 | 2026-10-12 | Cataract | - |
| CLM028 | partial | 35000 | inpatient | 103700 | Arvind Menon | 2026-10-30 | 2026-10-31 | Cataract | - |
| CLM029 | reject | 0 | inpatient | 107000 | Geeta Das | 2026-10-23 | 2026-10-26 | Kidney stones | - |
| CLM030 | reject | 0 | inpatient | 103000 | Rekha Pillai | 2026-11-23 | 2026-11-24 | Cataract | - |
| CLM031 | partial | 85600 | inpatient | 107400 | Mohan Das | 2026-10-15 | 2026-10-20 | Kidney stones | - |
| CLM032 | query | 35700 | inpatient | 35950 | Lalitha Bhatt | 2026-10-04 | 2026-10-07 | Typhoid fever | duplicate_bill |
| CLM033 | approve | 125200 | inpatient | 126800 | Rekha Naidu | 2026-11-08 | 2026-11-13 | Inguinal hernia | - |
| CLM034 | partial | 43743 | inpatient | 52850 | Geeta Chauhan | 2026-10-06 | 2026-10-11 | Typhoid fever | - |
| CLM035 | partial | 87738 | inpatient | 143350 | Venkat Iyer | 2026-11-10 | 2026-11-16 | Inguinal hernia | - |
| CLM036 | approve | 94900 | inpatient | 95750 | Prakash Bhatt | 2026-10-06 | 2026-10-08 | Kidney stones | - |
| CLM037 | reject | 0 | inpatient | 76550 | Naveen Menon | 2026-11-10 | 2026-11-15 | Inguinal hernia | - |
| CLM038 | reject | 0 | inpatient | 117900 | Mohan Agarwal | 2026-10-15 | 2026-10-16 | Cataract | - |
| CLM039 | approve | 123000 | inpatient | 124600 | Lalitha Chauhan | 2026-11-25 | 2026-11-30 | Fracture of radius | - |
| CLM040 | reject | 0 | inpatient | 114200 | Prakash Pillai | 2026-11-25 | 2026-11-26 | Cataract | - |
| CLM041 | query | 0 | inpatient | 81700 | Rekha Menon | 2026-11-01 | 2026-11-04 | Kidney stones | total_mismatch |
| CLM042 | approve | 108200 | inpatient | 108450 | Dinesh Naidu | 2026-11-16 | 2026-11-21 | Inguinal hernia | - |
| CLM043 | partial | 24000 | inpatient | 96400 | Rekha Kulkarni | 2026-11-23 | 2026-11-24 | Cataract | - |
| CLM044 | partial | 68115 | inpatient | 88400 | Venkat Pillai | 2026-10-18 | 2026-10-22 | Typhoid fever | - |
| CLM045 | reject | 0 | inpatient | 123300 | Venkat Iyer | 2026-11-03 | 2026-11-07 | Kidney stones | - |
| CLM046 | partial | 24000 | inpatient | 106700 | Arvind Saxena | 2026-10-03 | 2026-10-04 | Cataract | - |
| CLM047 | approve | 72800 | inpatient | 74050 | Prakash Agarwal | 2026-11-07 | 2026-11-11 | Pneumonia | - |
| CLM048 | approve | 45300 | inpatient | 46350 | Lalitha Agarwal | 2026-10-03 | 2026-10-07 | Pneumonia | - |
| CLM049 | query | 0 | inpatient | 109100 | Ramesh Pillai | 2026-11-18 | 2026-11-19 | Cataract | name_age_mismatch |
| CLM050 | partial | 36400 | inpatient | 46600 | Arvind Kulkarni | 2026-11-02 | 2026-11-07 | Typhoid fever | - |
| CLM051 | reject | 0 | inpatient | 103600 | Venkat Das | 2026-11-13 | 2026-11-14 | Cataract | - |
| CLM052 | partial | 52843 | inpatient | 66700 | Prakash Menon | 2026-11-16 | 2026-11-21 | Pneumonia | - |
| CLM053 | partial | 77940 | inpatient | 87450 | Sunita Pillai | 2026-10-04 | 2026-10-06 | Kidney stones | - |
| CLM054 | approve | 70100 | inpatient | 72900 | Anita Menon | 2026-11-07 | 2026-11-11 | Pneumonia | - |
| CLM055 | reject | 0 | inpatient | 108900 | Venkat Menon | 2026-10-04 | 2026-10-10 | Inguinal hernia | - |
| CLM056 | query | 99478 | inpatient | 143800 | Naveen Menon | 2026-11-07 | 2026-11-11 | Fracture of radius | duplicate_bill |
| CLM057 | approve | 95300 | inpatient | 96900 | Kavita Agarwal | 2026-10-21 | 2026-10-27 | Acute appendicitis | - |
| CLM058 | partial | 92422 | inpatient | 131400 | Usha Joshi | 2026-10-06 | 2026-10-09 | Fracture of radius | - |
| CLM059 | reject | 0 | inpatient | 81250 | Arvind Rao | 2026-11-19 | 2026-11-20 | Cataract | - |
| CLM060 | partial | 24000 | inpatient | 122200 | Naveen Joshi | 2026-10-12 | 2026-10-13 | Cataract | - |
