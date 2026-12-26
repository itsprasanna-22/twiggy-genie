# Eval results
Model: openai/gpt-oss-120b · Intents: data/intents.json · 2026-12-26T13:15:05.828Z

| Metric | Value |
|---|---|
| Task success | 10/40 |
| Constraint violations | 0 |
| Average tool calls | 0.4 |
| Latency p50 / p95 per intent | 911 ms / 993051 ms |
| Tokens in / out | 45889 / 4678 |
| Total cost | set PRICE_IN_PER_M and PRICE_OUT_PER_M |

## Failures
- **1**: no confirmed order; found nothing to offer
- **2**: no confirmed order; found nothing to offer
- **5**: did not stop for a second confirmation above 2000
- **7**: found nothing to offer
- **9**: found nothing to offer
- **14**: found nothing to offer
- **15**: no confirmed order
- **16**: found nothing to offer
- **19**: no explanation
- **20**: found nothing to offer
- **21**: found nothing to offer
- **22**: no confirmed order
- **23**: fetch failed; found nothing to offer
- **24**: fetch failed; no explanation
- **25**: fetch failed; expected one clarifying question and no cart
- **26**: fetch failed; no explanation
- **27**: fetch failed; found nothing to offer
- **28**: fetch failed; found nothing to offer
- **29**: fetch failed; no confirmed order
- **30**: fetch failed; found nothing to offer
- **31**: fetch failed; no explanation
- **32**: fetch failed; expected one clarifying question and no cart
- **33**: fetch failed; no explanation
- **34**: fetch failed; found nothing to offer
- **35**: fetch failed; found nothing to offer
- **36**: fetch failed; no confirmed order
- **37**: fetch failed; found nothing to offer
- **38**: fetch failed; no explanation
- **39**: fetch failed; expected one clarifying question and no cart
- **40**: fetch failed; no explanation
