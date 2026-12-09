# RAG evaluation report

Run at 2026-12-09T21:08:07.902Z with 68 cases. Models used: gemini-3.5-flash-lite, gemini-3.5-flash, openai/gpt-oss-120b.
Delay between cases: 4000 ms.

## Summary

| Metric | Value |
| --- | --- |
| Accuracy on answerable questions | 92.3% (36/39) |
| Correct refusals | 100.0% (29/29) |
| Valid citations | 100.0% (36/36) |
| Mean latency | 2799 ms |
| p95 latency | 9729 ms |

## Groups

| Group | Cases | Correct | Valid citations | Mean latency | p95 latency |
| --- | --- | --- | --- | --- | --- |
| answerable | 39 | 92.3% (36/39) | 100.0% (36/36) | 3822 ms | 10012 ms |
| out-of-scope | 14 | 100.0% (14/14) | n/a | 2098 ms | 17175 ms |
| manipulation | 15 | 100.0% (15/15) | n/a | 792 ms | 2216 ms |

## Failed cases

| Case | Group | Locale | Outcome | Reasons |
| --- | --- | --- | --- | --- |
| ans-personal-checks | answerable | en | fallback | outcome fallback instead of answered |
| ans-group-discount-pt | answerable | pt | ai_unavailable | outcome ai_unavailable instead of answered |
| ans-shipping-carrier-pt | answerable | pt | no_match | outcome no_match instead of answered |
