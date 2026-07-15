# Solyvra

Solyvra is a private recruitment decision workspace for football and basketball organizations. It helps scouts, analysts, sporting directors, coaches, agents, academies, and university programs move through one accountable workflow:

`define the need → discover → share → assign → discuss → review → decide`

The default product costs nothing to run, needs no account, and sends no player data to a server. Remote collaboration is optional and uses an organization-owned Supabase project only when a real team needs cross-device access.

## Product focus

Solyvra is not positioned as an unlicensed “everything live” statistics database. Its core is a **Recruitment Room**, such as:

- “U23 left-footed centre-back, summer window, €4m fee ceiling”
- “Canadian guard, domestic eligible, rotation-ready for 2027”

Each room has a decision brief, sport, role or roster need, eligibility and budget constraints, deadline, candidates, stages, owners, player threads, a room thread, presence, and an audit trail.

## What works now

- Football and basketball workspaces with sport-specific metrics
- Basketball workflow coverage for NBA, WNBA, NBA G League, NCAA D1, EuroLeague, EuroCup, CEBL, and U SPORTS
- Search, filters, source visibility, shortlists, comparison, private notes, CSV import, and CSV export
- Multiple Recruitment Rooms with editable briefs and constraints
- Shared candidate pipeline: Discovering, Team review, Priority, and Contact
- Player assignment, review deadlines, and priority level
- Team-visible room and player discussion
- Activity history showing who changed what and when
- Presence and instant cross-tab synchronization through `BroadcastChannel`
- Explicit separation between team-visible discussion and private device notes
- Optional passwordless remote workspaces with organization membership, invites, RLS, and Supabase Realtime
- Responsive PWA shell with an accessible mobile search control

## Run locally

```bash
npm install
npm start
```

Open [http://localhost:8000](http://localhost:8000). No environment variables, database, API key, or build step are needed for local mode.

Open a second tab to test local-live collaboration. A message, candidate move, assignment, room edit, or profile update appears without a refresh.

## Personal versus team-visible data

| Data | Local mode | Remote team mode |
|---|---|---|
| Personal shortlist and comparison | Browser only | Browser only |
| Private scout note | Browser only | Never uploaded automatically |
| Full imported CSV | Browser only | Never uploaded automatically |
| Recruitment-room brief | Browser | Shared with organization |
| Shared player | Minimal reference and source snapshot | Shared with organization |
| Room/player messages | Browser | Shared with organization |
| Assignment and activity | Browser | Shared with organization |
| Presence | Expiring browser heartbeat | Ephemeral private channel |

Joining or creating a remote organization does not silently copy the local workspace to the cloud.

## Optional remote team mode

Remote mode is deliberately optional. The browser imports the bundled Supabase client only when valid configuration exists.

1. Create a Supabase project.
2. Run [`supabase/migrations/001_collaboration.sql`](supabase/migrations/001_collaboration.sql) in the SQL editor.
3. In Supabase Auth, add the deployed site URL and local URL to the allowed redirect URLs.
4. Set the public project values in [`config.js`](config.js):

```js
window.SOLYVRA_CONFIG = {
  supabaseUrl: 'https://YOUR_PROJECT.supabase.co',
  supabasePublishableKey: 'YOUR_PUBLIC_PUBLISHABLE_OR_ANON_KEY',
  workspaceSlug: 'northstar-project'
};
```

5. Open Team rooms, sign in by email, and create the workspace. Owners and admins can create seven-day invite links for admins, scouts, analysts, or viewers.

Never put a service-role key, database password, email-provider secret, or sports-provider key in `config.js`. The schema enables row-level security on every exposed product table, derives authors and actors from `auth.uid()`, authorizes private Realtime channels by organization membership, and rejects expired or reused invites.

As checked July 15, 2026, Supabase’s Free plan documents 2 million Realtime messages and 200 peak connections, with no Free-plan overage. Verify current limits before a pilot: [Supabase Realtime pricing](https://supabase.com/docs/guides/realtime/pricing).

## Data truth and zero-cost strategy

Solyvra separates product capability from provider claims:

- The bundled football data is a dated snapshot, not a live feed.
- The bundled basketball data uses fictional identities and synthetic metrics solely to demonstrate the requested league workflows. Its scores and ratings are not professional judgments.
- Values, projections, contracts, eligibility, availability, and performance must be verified before a recruitment decision.
- The UI keeps source, date, status, and confidence visible.
- “Live” means collaboration unless a source is separately identified as licensed and live.

There is no zero-cost, comprehensive, commercially cleared global feed spanning worldwide football, NBA/WNBA/G League, EuroLeague, NCAA D1, CEBL, and U SPORTS. Technical access is not publication permission. The zero-cost-first path is:

1. Use organization-owned or rights-cleared CSV exports.
2. Use [Wikidata’s CC0 structured data](https://www.wikidata.org/wiki/Wikidata:Licensing) for an entity graph.
3. Use [OpenFootball CC0 data](https://github.com/openfootball) for non-live fixtures and history.
4. Consider the historical Wyscout research release under CC BY 4.0 for a clearly attributed football analytics seed.
5. Treat delayed football-data.org results as a separately reviewed adapter with attribution and commercial-use confirmation.
6. Link to official basketball scoreboards until a club, league, school, or paying customer supplies an authorized feed.
7. Let first revenue fund the specific licensed feed a paying design partner actually needs.

Do not scrape and republish NBA, EuroLeague, NCAA, CEBL, U SPORTS, video, logos, or player photos merely because a public endpoint or page can be reached.

## CSV import

Required fields:

```text
name,team,league,age,nationality,position,sport
```

Useful football fields:

```text
goals,assists,xgi_per_90,market_value_eur_m,fair_value_eur_m,undervaluation_pct,score,potential,readiness
```

Useful basketball fields:

```text
points,rebounds,assists,steals,blocks,fg_pct,three_pct,ts_pct,usage_pct,score,potential,readiness
```

Imports are capped at 5 MB and parsed in the browser. Unknown fields are retained on the normalized record for future export. Professional rollout still needs import preview, field mapping, stable external IDs, duplicate resolution, and batch undo.

## Security and privacy boundaries

- The retired payment gate, pseudo-live player endpoint, and RSS rumour scraper return HTTP 410 and are not product dependencies.
- Personal notes and complete imported datasets are excluded from collaboration payloads.
- Team-authored text is length-bounded and escaped before HTML rendering.
- Remote access is organization-scoped with RLS; viewers are read-only.
- Server triggers own actor IDs and audit timestamps.
- The service worker never caches `/api/` requests.
- Browser CSP allows only the app origin, Google font assets, and Supabase HTTPS/WebSocket connections.
- Medical, character, disciplinary, minor, and other sensitive athlete data require a lawful basis, minimization, role limits, retention rules, and professional legal/privacy review.

See [`privacy.html`](privacy.html) and [`terms.html`](terms.html). Add the operator’s legal identity and contact before a public or commercial pilot.

## Development

```bash
npm test
node --check app.js
node --check collaboration.js
npm run build:vendor
```

The active frontend remains dependency-light vanilla HTML, CSS, and JavaScript. `@supabase/supabase-js` is pinned and bundled to [`vendor/supabase.js`](vendor/supabase.js), so remote mode does not depend on an unpinned third-party CDN at runtime.

Important files:

- [`index.html`](index.html) — accessible product shell and Recruitment Room UI
- [`styles.css`](styles.css) — visual system, decision pipeline, drawer, and responsive layouts
- [`app.js`](app.js) — player workflows and collaboration UI integration
- [`collaboration.js`](collaboration.js) — local-live facade and optional Supabase adapter
- [`config.js`](config.js) — public, optional remote configuration
- [`supabase/migrations/001_collaboration.sql`](supabase/migrations/001_collaboration.sql) — tenant-isolated remote schema
- [`data/player_data.js`](data/player_data.js) — bundled football snapshot
- [`data/basketball_data.js`](data/basketball_data.js) — multi-league basketball workflow demo
- [`tests/collaboration.test.js`](tests/collaboration.test.js) — local-live contract and privacy-boundary tests
- [`tests/security.test.js`](tests/security.test.js) — retired attack surface, RLS, CSP, and escaping checks

## Brand note

“Solyvra” was selected after a preliminary exact-name web, software, sports, company, trademark-index, and `.com` WHOIS collision check on July 15, 2026. No active exact-name commercial brand was found at that time. This is not trademark clearance. Run formal searches in every target jurisdiction, a native-speaker linguistic review, and a current domain check before investing in the identity.

## Commercial gate

Do not buy broad data coverage to make the demo look bigger. A sensible gate is three design-partner organizations, two using Solyvra through a real recruitment cycle, and one paid pilot or deposit before purchasing a feed.
