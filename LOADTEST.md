# Compliance report load test

## Data

Created by `scripts/seed-load.ts`: 50,000 employees across 3 companies (about 16,700 each),
200 SOPs (about 67 per company) and about 2 million acknowledgements (60% of employees per SOP).

## Method

`scripts/loadtest.ts`: 10 concurrent callers, first page of 20 SOPs, one warm-up call before measuring.
"Before" runs 30 requests (it is slow), "After" runs 100. It times the database work behind the report,
not the HTTP layer or page rendering.

Measured on a Windows 11 laptop with PostgreSQL 16 running locally.

## Results

| Run | Requests | p50 | p95 | max | req/s |
|---|---|---|---|---|---|
| Before | 30 | 22171 ms | 25821 ms | 29367 ms | 0.4 |
| After | 100 | 487 ms | 847 ms | 909 ms | 18.8 |

## What changed

1. **Page first, count second.** "Before" joined every SOP of the company to every employee and their
   acknowledgements (about 1.1 million rows), grouped them, and only then kept 20. "After" picks the
   20 SOPs first and counts only for those.
2. **Employee list built once** per request (a materialised CTE) instead of once per joined row.
3. **Indexes** (`db/migrations/002_report_indexes.sql`): a partial index on current employees,
   `acknowledgements (sop_id, version_no, user_id)`, and a partial index matching the page order.
4. **Keyset paging** instead of OFFSET, so later pages cost the same as the first.

Both changes were applied together, so these numbers do not show how much each one contributed.

## Next step if this is not enough

Keep a per-SOP acknowledged counter, updated in the same transaction as each acknowledgement and each
membership change. The report then reads 20 rows. It is not built because it adds a way for the
number to drift from the evidence.

## Run it yourself

```bash
docker compose run --rm setup npm run loadtest
```

This takes several minutes, mostly seeding. Use it only on a test database: it drops and recreates indexes.
