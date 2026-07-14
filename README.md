# Scorvia

Scorvia is a local-first recruitment intelligence workspace for football and basketball. It is designed for scouts, analysts, sporting directors, agents, and coaches who need one place to search, shortlist, compare, annotate, import, and export player profiles.

The core app has no required paid service, account, database, or build step.

## What is included

- Football scouting across the bundled snapshot dataset
- Basketball coverage for NBA, WNBA, NBA G League, NCAA D1, EuroLeague, EuroCup, CEBL, and U SPORTS
- Sport-specific player tables, metrics, filters, and profile drawers
- Recruitment score, potential, readiness, and transparent data provenance
- Local shortlists, comparisons, and scout notes
- CSV import, filtered export, shortlist export, and a downloadable template
- Responsive desktop/mobile interface and installable PWA support
- Local-first persistence: imported CSV records and notes stay in the browser

## Run locally

```bash
npm start
```

Open [http://localhost:8000](http://localhost:8000).

No environment variables are needed for the bundled workspace.

## Data honesty

Scorvia separates product capability from data-provider claims:

- The football dataset is a dated snapshot, not a live feed.
- The bundled basketball records are demo profiles used to exercise the multi-league workflow.
- Values, scores, availability, contracts, and performance metrics must be verified before a professional recruitment decision.
- CSV imports are the zero-cost path for club-owned, public, or properly licensed data.

The UI always shows source, date, and confidence. Scorvia does not claim affiliation with any league, team, governing body, or data company.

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

Imports are capped at 5 MB and stored in browser `localStorage`. Nothing is uploaded by the app.

## Zero-cost deployment

The app is static and works on free hosting tiers such as Vercel, Netlify, Cloudflare Pages, or GitHub Pages. The optional Vercel functions under `api/` are legacy-compatible football endpoints and are not required by the Scorvia workspace.

Recommended sequence before spending money:

1. Validate the workflow with bundled and CSV-imported data.
2. Interview working scouts and analysts.
3. Earn usage or revenue with a specific club/agency workflow.
4. Only then add licensed live feeds, team accounts, cloud sync, and role-based access.

## Development

```bash
npm test
node --check app.js
node --check data/basketball_data.js
```

The frontend is intentionally dependency-light: semantic HTML, CSS, and vanilla JavaScript. This keeps deployment simple and makes the product usable offline after the initial load.

## Key files

- `index.html` — application shell and accessible view structure
- `styles.css` — visual system and responsive layouts
- `app.js` — normalization, scoring, filtering, shortlist, comparison, notes, import/export
- `data/player_data.js` — bundled football snapshot
- `data/basketball_data.js` — bundled basketball demo data and league registry
- `sw.js` — offline application shell

## Brand note

“Scorvia” was selected after a preliminary web collision check. That is not a legal clearance or trademark opinion; complete a formal trademark and domain review before commercial launch.

## License and data rights

Repository code and third-party data rights are separate. Confirm the rights and terms for every dataset you import or distribute. Do not represent estimated or demo data as official.
