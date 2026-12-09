# SharpLine

Live sports odds line-movement tracker — βλέπεις πού κουνιέται η **sharp** γραμμή (Pinnacle / Asian) πριν προσαρμοστούν οι soft (1xbet / 22bet / ελληνικές), ώστε να προλαβαίνεις την παλιά τιμή.

## Stack
- **Frontend**: static site (HTML/CSS/vanilla JS) — μηδέν build, ανεβαίνει ως έχει στο Vercel.
- **Backend / data**: Supabase (Postgres), schema `sharp`. Το frontend διαβάζει read-only με το anon key (RLS: μόνο select).
- Το anon key είναι public by design· η εγγραφή γίνεται μόνο από τον poller (service role).

## Δομή
- `index.html` — shell
- `styles.css` — terminal-grade theme (slate + gold)
- `app.js` — board, price-tape, chart, ladder + Supabase client

## Data
Αυτή τη στιγμή το board δείχνει **demo** δεδομένα (snapshot από πραγματικό board) με badge `demo`. Μόλις τρέξει ο **poller** (Supabase edge function + cron) και γεμίσει ο πίνακας `events`, το badge γίνεται `live`.

### Schema (ήδη στημένο στη Supabase)
`books`, `events`, `ticks` (rolling 14d), `line_moves`, `closing_lines`, `results`.

## Deploy στο Vercel
1. Vercel → **Add New → Project** → import `stavrostsiakalos-glitch/sharpline`.
2. Framework preset: **Other** (static). Root `/`, κανένα build command.
3. Deploy. Έτοιμο — τα Supabase στοιχεία είναι ήδη μέσα στο `app.js`.

## TODO (επόμενα)
- [ ] Poller edge function: 1xbet/22bet → `ticks`
- [ ] Sharp source (Pinnacle/Asian) + ελληνικές
- [ ] Line-move detector → `line_moves` + Telegram alerts
- [ ] Live rendering του board από `events`/`line_moves`
