# Market coverage

SharpLine keeps a separate price series per feed, scope, provider event,
bookmaker, stage, period, market, subject, variant, selection and exact line.
The first observation sets a baseline. Each later change retains the opening,
previous distinct and current prices. This is a current-price monitor, not
a permanent tick archive. A withdrawn price, stage change, expired snapshot
or rescheduled fixture needs a new baseline. A bookmaker can move on its own.

Drops accepts a saved market, period, selection and signed line per sport.
A new series needs both a prior distinct price and a downward last move.
The current threshold applies to each book before counting confirmations.
The two shortcuts match first-half 1X2 or Over 1.5, excluding team and player
results. Unknown variants remain separately searchable. Only the match detail
offers browsing of current prices, with a verified event ID or the exact
provider identity. The modal uses 50 quotes per page plus one lookahead row.
Drops fetches all qualifying pages in batches of 500 and keeps the original
alert archive separate. It shows recent changes (24 hours) in active snapshots.
MoviOdds visibility still expires after 5 minutes live and 10 minutes pre-match.
Two consecutive updates up to 630 seconds apart can share a MoviOdds baseline
if the fixture and stage are unchanged and the price was never withdrawn.

## Market names and search

The sport-specific catalogue in `market-catalogue.js` normalizes menu entries
and display text on every refresh. Unknown provider identifiers stay available
under Period & pick in Drops and in match details. Choosing a market sends its
exact aliases to the read RPC before pagination. Each observation keeps its
own bookmaker, raw contract, stage, period, opening price and previous price.
The card grouping and confirmation rules are unchanged.

- MoviOdds `group_name` values were checked against scheduled responses on
  2026-12-13. The [provider documentation](https://moviodds.com/doc) describes
  score context. Football groups 12 and 15 retain the opening score separately
  from their handicap and goal line labels. Combined result/BTTS, regular BTTS,
  standard totals, Asian lines and correct scores stay separate.
- Football G/T pairs were cross-checked against the published
  [SportAPI sample](https://sportapi.net/docs/sport-line/examples/json-responses/event.game-730321837.group.line.en.json).
  A type is interpreted only within its verified group. Missing periods stay
  unspecified. The original codes remain in quote details.
- A PropLine team total uses an exact team name match on the stored fixture
  to select the home or away category. An unmatched team remains a team
  total. A period, selection or signed line narrows the resulting contracts.

## Board counts and highlights

The board fetches one paginated price snapshot for the current stage, sport,
drop percentage and basis. The main menu counts distinct board fixtures
before pagination. Each option shows the count after applying that market.
Switching market resets period, selection and line. The selected market number
includes any such refinements. A pending check shows an ellipsis or a lower
bound while more prices arrive. First-half football 1X2 has a direct Half
Time Winner shortcut. Full match and half-time/full-time results never qualify
for this shortcut.

The card keeps its existing primary movement and order. The compact summary
ranks at most three distinct market families by the chosen drop basis within
the qualifying groups. Each period and stage is separate. Multiple lines,
selections and brands in one family compete for one slot. All qualifying
contracts stay available through the existing expansion.

## Inputs and boundaries

| Input | Existing request scope | Additional capability |
| --- | --- | --- |
| PropLine | Configured competition rotation, subject to daily budget | Parse all valid returned event contracts, including ladders, team and player distinctions. An independent request switch adds periods and families from the [bulk API](https://prop-line.com/docs). |
| 5Dollar | Scheduled football list and scheduled detail requests | Shared Bet365 result series plus current market prices in detail. A numeric line without a side price is not a quote. |
| MoviOdds | All sports on the board | Retain identified groups, available labels and alternate lines across supported two-participant fixtures. |
| InferSports | Existing football and basketball catalog and event rotation | Read all priced sides in the returned snapshots without the primary balanced-line choice. |
| 1xBet | Current football list, up to 100 fixtures | Retain native G/T/P on the E array. Unknown periods remain unspecified. |
| OddsLink | Current hourly pre-match soccer request | Parse additional identifiable markets and configurable periods from that response. |
| PinnFeed | Separate reported moves | No change to its percentage-only report storage, event lookup or request budget. |

No new provider polling slots are created. Feed coverage, request rights,
competition selection and usable feed fields vary. This does not fetch every
market in the providers' catalogs. No turnover collection is added.

## Validate before enabling

Run `node --test tests/*.test.mjs` on Node 24, then in a disposable PostgreSQL 17 database run

```sh
set -eo pipefail
for part in series propline five periods
do
  node tests/market-sql.mjs "$part" | psql -v ON_ERROR_STOP=1
done
```

All four scenarios use temporary objects and roll back. The request test
isolates the parameter builder. The live scheduler is excluded. Test the
Edge entrypoints under Deno separately before promoting them.

Run the collector regressions on a disposable PostgreSQL 17 database. They
use temporary tables, simulated HTTP replies and rollback-only transactions.

```sh
node tests/collector-request-identity.mjs | psql -v ON_ERROR_STOP=1
node tests/propline-stream-pages.mjs | psql -v ON_ERROR_STOP=1
```

The collectors identify each job by `(req, sent)`. A private unlogged marker
tracks the lifetime of the HTTP queue. If recovery clears that marker, the
pollers mark unfulfilled jobs from the previous lifetime as `restart`. Those
requests still count towards quota. Replies lost before staging cannot be
recovered from the queue.

## Staging procedure

1. Install the market migrations in order on a representative copy of the
   existing schema. Use the same JWT verification policy as each live entrypoint.
   Leave feed switches unset at first. No schedules are installed by these files.
2. Stage the SQL adapters individually via the private `market_feed_switches`
   table, keyed by `5Dollar` or `PropLine`. The latter requires a separate worker
   invoking `sharp.gr_market_tick()` under the database owner. The primary poller
   accepts replies within five minutes and stages complete fixtures in
   `sharp.gr_market_queue`. The worker processes bounded pages in dispatch
   order within each league. A committed queue survives a pg_net reset.
   It retries a failed page from the last committed cursor. A partial
   response cannot close missing fixtures. Existing quote expiry rules apply.
   Inspect `gr_jobs.market_cursor` against `received`, the processing delay,
   `market_error`, `market_retry_at` and `market_rows`. A successful market job
   has a completed cursor, a non-null `market_checked_at` and no error.
   Verify the worker keeps up with the largest competitions before enabling
   `PropLineRequests`. Check the provider's missing-markets and quota headers
   and test the original main-market results on each expanded response.
3. For each Edge adapter use only its own flag first. The names are
   `SHARPLINE_WIDE_MOVIODDS`, `SHARPLINE_WIDE_INFERSPORTS`,
   `SHARPLINE_WIDE_1XBET` and `SHARPLINE_WIDE_ODDSLINK`. Value 1 enables capture,
   0 disables it. Unset names fall back to `SHARPLINE_WIDE_MARKETS` and finally to the service-only database switch named for each input. A missing or unreadable switch disables capture.
   When enabled the soccer request defaults to `SHARPLINE_ODDSLINK_PERIODS=full,1h` and
   `SHARPLINE_ODDSLINK_MARKETS=h2h,totals`. Keep this expansion disabled until a resource-limited run has been verified.
   Confirm the full-time response remains present. Check written counts and
   failed batches separately from the primary collector response.
4. Confirm changes on the second and later polls, including one-book moves,
   1.25 vs 1.5, partial pages, suspensions, and total vs last-move thresholds.
   Measure WAL, database growth, storage headroom, read latency and the main
   board heartbeat under concurrent traffic. Source expiry hides stale quotes
   without deleting them. Plan retention for the supplementary tables before
   sustained use. Test the mobile and desktop dialog against the staged schema.
5. For rollback disable expanded requests and the individual switches, stop
   the optional worker and restore the preceding UI build. No price deletion
   or alert reconfiguration is needed.
