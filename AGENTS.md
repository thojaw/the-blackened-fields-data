In this repository, the only relevant files are festival schema files and images/media files. When asked to create or edit festival data, populate `festival.json` to match the schema below exactly — do not invent fields or top-level keys that aren't defined here.

## Machine-readable schema and querying

- `schema/festival.schema.json` is a formal JSON Schema (draft 2020-12) of the
  `FestivalData` shape described below — use it to validate a `festival.json`
  file, or as an unambiguous reference instead of the prose/example below.
- For *answering questions* about festival data (lineup lookups, schedules,
  time-window overlaps, cross-festival search, etc.), see
  `.claude/skills/festival-guide/SKILL.md` and its companion script
  `.claude/skills/festival-guide/scripts/query_festivals.py` (stdlib-only
  Python, runnable by any agent, not just Claude).
- `index.json` (repo root) is a generated summary of every `festival.json`
  in the repo — see "Multi-festival index" below. It is **not** hand-edited.
- `artists.json` (repo root) is a global, cross-festival artist registry —
  see "Artist registry" below. Unlike `index.json` it **is** meant to be
  edited directly (or via `scripts/sync-artist-registry.py`) as artists are
  added.

## Structure

`festival name/year`

> Example: `summer-breeze/2026`

## Files

### Required: `festival.json`
The full festival dataset for that year, matching the schema below.

### Optional: media files
Images referenced by `imageUrl` may live alongside `festival.json` in the same `festival name/year` folder (referenced by relative filename) or point to an externally hosted URL.

**Locally-hosted images and the `imageFocus` naming convention:** for a
locally-hosted image, `imageUrl`/`imageFocus` don't need to be hand-edited —
name the file `<id>.<ext>` (default, top-anchored crop), `<id>-c.<ext>`
(center-anchored) or `<id>-b.<ext>` (bottom-anchored), and run
`scripts/resolve-image-focus.py --write` (or let CI do it — see below) to
fill in both fields from whichever variant exists on disk. This only
applies to local files; an externally hosted `imageUrl` is left untouched
and `imageFocus` must be set by hand for those. See `scripts/resolve-image-focus.py`'s
docstring for the full rules (ambiguous/missing file detection, etc.) and
`imageFocus` in the Artist shape below for what the field itself does
client-side.

## Schema and further information

### Artist / Event data shape (conceptual)

```
Artist {
  id, name, imageUrl, description,
  dayDate?, startTime?, endTime?, annotation?,
  stageId?  -- references Stage.id; absent = implicit single stage
  genres?   -- string[], free-text genre labels, e.g. ["Heavy Metal", "Beatdown"]; not translated
  country?  -- ISO 3166-1 alpha-2 code, lowercase, e.g. "us", "de"; resolved to a display name client-side
  replacedArtistId?  -- Artist.id of a cancelled artist whose slot this artist has taken over
  globalId?  -- artists.json id giving this show a cross-festival identity; see "Artist registry" below
  imageFocus?  -- "top" (default) | "center" | "bottom"; vertical anchor client apps use when
               -- cropping imageUrl into a wider box. For a locally-hosted image, set this via
               -- the filename convention (see "Optional: media files" above) rather than by hand.
}

Event {
  id, title, dayDate (ISO date), startTime, endTime,
  stageId?  -- references Stage.id
  -- non-artist programming: ceremonies, workshops, tastings, aftershows
}

ExternalLink {
  id, label?, url,
  type?     -- absent = text link; "web" | "facebook" | "x" | "youtube" | "instagram"
            --   | "spotify" | "deezer" | "bandcamp" | "applemusic" | "soundcloud"
            --   | "tiktok" | "patreon" | "discord"
            -- when present: icon-only rendering (brand icon, or 🔗 for "web")
            -- when absent: text link rendering; label is required in this case
  artistId? -- absent = global link (Home screen); present = shown on that artist's detail page
}
```

**Link rendering rules:**
- `type` absent → text link; `label` is required and displayed as tappable text
- `type` present → icon-only; `label` is optional (used as accessibility label / tooltip only)
- Both global links (no `artistId`) and artist links (with `artistId`) follow the same rendering rule
- Home screen: text links in a card list, then a separate icon-only row for all typed global links
- Artist Detail: text links in a card list, then icon-only row for all typed artist links

**Cancellations and replacements:**
- When a booked artist cancels, keep their entry in `artists[]` rather than
  deleting it. Clear their schedule by setting `dayDate`, `startTime`, and
  `endTime` to `null`, and use `annotation` to say so in plain text (e.g.
  `"Cancelled."`) — this repo has no separate boolean cancellation flag, and
  nulled schedule fields alone are ambiguous with an artist that simply
  isn't scheduled yet (e.g. a "Surprise Show" placeholder), so the
  `annotation` text is what actually communicates the cancellation to users.
- Never reuse a cancelled artist's `id` for the act that replaces them in
  that slot — always give the replacement a new `id`. Ids anchor
  client-side per-artist state (e.g. favorites/"likes"); reusing an id
  would silently hand the replacement any state a user had attached to the
  cancelled act.
- If a new artist has taken over a cancelled artist's slot, set
  `replacedArtistId` on the *replacement* artist to the cancelled artist's
  `id`. This gives consuming apps a structured, language-independent way to
  detect and render the relationship (e.g. show "replaces X", grey out the
  cancelled artist) instead of relying on `annotation` text alone.
- `replacedArtistId` must reference another `Artist.id` present in the same
  `artists[]` array. This is not enforced by the JSON Schema, which cannot
  express cross-field id references — the same caveat already applies to
  `stageId`/`artistId` references elsewhere in this document.

  ```json
  {
    "id": "a16",
    "name": "Imperium Dekadenz",
    "dayDate": null, "startTime": null, "endTime": null,
    "annotation": "Cancelled."
  },
  {
    "id": "a21",
    "name": "Irem",
    "dayDate": "2026-09-05", "startTime": "17:45", "endTime": "18:35",
    "annotation": "Short-notice replacement for the cancelled Imperium Dekadenz.",
    "replacedArtistId": "a16"
  }
  ```

```
ArtistTranslation   { id, description }
NewsTranslation     { id, title, body }
LinkTranslation     { id, label?, url? }   -- at least one of label/url must be present
EventTranslation    { id, title }

Translation {
  lang (BCP 47, e.g. "de"),
  artists?: ArtistTranslation[],
  news?: NewsTranslation[],
  links?: LinkTranslation[],
  events?: EventTranslation[]
}

Stage {
  id     -- e.g. "s1", "s2"
  name   -- display string, e.g. "Main Stage", "T-Stage"
}

FestivalData {
  id,     -- globally unique slug across all festivals/years, e.g. "summer-breeze-2026"
          --   used to namespace client-side data (e.g. favorites) per festival
  name,   -- display name, e.g. "Summer Breeze"
  version, year, defaultLang, runningOrderExists, utcOffsetHours,
  visible?,        -- boolean, defaults to true when absent; false hides this
                    --   festival from index.json / pickers without deleting it
  festivalDays[],  -- ISO dates covered by the festival
  artists[], news[], links[],
  events?[],      -- non-artist programming
  stages?[],      -- absent or length <= 1 = single-stage (isMultiStage = false)
  translations?[]
}
```

**Translation rules:**
- Base data is always written in the language indicated by `defaultLang` (currently `"en"`).
- A `translations` entry for a language does not need to cover every item — any untranslated item falls back to the base data value.
- Artist `name` and `imageUrl` are never translated (proper nouns; language-neutral).
- Artist `genres` and `country` are never translated (genre labels are language-neutral tags; `country` is a code resolved to a display name client-side).
- Link `url` may be overridden to point to a language-specific page; `label` may be overridden independently.
- Link `type` and `artistId` are never translated.

---

Example data (illustrative — trimmed to a few entries per array; a real `festival.json` has one entry per actual artist/news item/link/etc.):

```json
{
  "id": "berserkr-fest-2026",
  "name": "Berserkr Fest",
  "version": 2,
  "year": 2026,
  "defaultLang": "en",
  "runningOrderExists": true,
  "utcOffsetHours": 2,
  "festivalDays": ["2026-07-10", "2026-07-11", "2026-07-12"],
  "stages": [
    { "id": "s1", "name": "Main Stage" },
    { "id": "s2", "name": "Alterna Stage" }
  ],
  "news": [
    {
      "id": "n1",
      "title": "Tickets on sale",
      "body": "Three-day passes and single-day tickets are available now.",
      "date": "2026-02-15"
    }
  ],
  "links": [
    { "id": "l1", "label": "Website", "url": "https://example.org/" },
    { "id": "l2", "label": "Tickets", "url": "https://example.org/tickets" },
    {
      "id": "l3", "label": "Instagram",
      "url": "https://instagram.com/example", "type": "instagram"
    },
    {
      "id": "la1", "label": "Spotify",
      "url": "https://open.spotify.com/artist/example",
      "type": "spotify", "artistId": "a1"
    }
  ],
  "artists": [
    {
      "id": "a1",
      "name": "Berserkr",
      "imageUrl": "a1.png",
      "description": "Thunderous Norwegian folk-metal quartet drawing on saga poetry and battle-march drum patterns.",
      "stageId": "s2",
      "dayDate": "2026-07-12",
      "startTime": "17:00",
      "endTime": "18:00",
      "annotation": null,
      "genres": ["Folk Metal"],
      "country": "no"
    },
    {
      "id": "a2",
      "name": "Frost Giants",
      "imageUrl": "a2.png",
      "description": "Six-piece pagan-folk ensemble. Nyckelharpa, frame drums, throat-singing and a stage built around a forge anvil.",
      "stageId": "s1",
      "dayDate": "2026-07-10",
      "startTime": "21:00",
      "endTime": "23:00",
      "annotation": "Ear protection strongly advised for front-row positions.",
      "genres": ["Pagan Folk", "World Music"],
      "country": "se"
    }
  ],
  "events": [
    {
      "id": "e1",
      "title": "Opening Ceremony",
      "stageId": "s1",
      "dayDate": "2026-07-10",
      "startTime": "14:00",
      "endTime": "14:20"
    }
  ],
  "translations": [
    {
      "lang": "de",
      "artists": [
        {
          "id": "a2",
          "description": "Sechsköpfiges Pagan-Folk-Ensemble. Nyckelharpa, Rahmentrommeln, Obertongesang und eine Bühne rund um einen Schmiedeamboss.",
          "annotation": "Gehörschutz für Frontrow-Positionen dringend empfohlen."
        }
      ],
      "news": [
        {
          "id": "n1",
          "title": "Tickets im Verkauf",
          "body": "Drei-Tages-Pässe und Einzeltageskarten sind jetzt erhältlich."
        }
      ],
      "links": [
        { "id": "l3", "label": "Instagram" }
      ],
      "events": [
        { "id": "e1", "title": "Eröffnungszeremonie" }
      ]
    }
  ]
}
```

---

## Artist registry (`artists.json`)

`artists.json` at the repo root is a flat, de-duplicated registry of artists
across every festival, keyed by a permanent slug id — separate from, and
never overwriting, each festival's own local `Artist.id` values.

- Formal shape: `schema/artists.schema.json` (JSON Schema, draft 2020-12).
- One entry per unique artist:
  ```json
  {
    "id": "drekka-sjor",
    "name": "Drekka Sjór",
    "description": "Icelandic post-rock with rune-based song titles and an obsession for nine-minute crescendos.",
    "genres": ["Post-Rock"],
    "country": "is",
    "links": [
      { "label": "Website", "url": "https://drekkasjor.example/", "type": "web" },
      { "url": "https://open.spotify.com/artist/example", "type": "spotify" }
    ]
  }
  ```
  `id` is a permanent kebab-case slug derived from `name` (diacritics
  stripped, lowercased, e.g. `"Drekka Sjór"` → `"drekka-sjor"`) — it never
  changes once assigned. `description`/`genres`/`country` follow the exact
  same conventions as their `festival.json` `Artist` counterparts.
  `imageUrl` is deliberately not part of this registry — images stay
  festival-local since per-event photos can differ.
- `links?` — the artist's own persistent links (official site, socials,
  streaming), independent of any single festival's `links[]`. Each entry is
  `{ label?, url, type? }`, following the exact same rendering rules as
  `festival.json`'s `ExternalLink` (see "Link rendering rules" above) minus
  `id`/`artistId`, which have no meaning outside a festival's `links` array.
  Never copied to or from a festival's own `Artist`/`links[]` entries by
  `scripts/sync-artist-registry.py` — a festival's `Artist` object has no
  `links` field of its own, so there's nothing to sync. Populate/refresh it
  by running `scripts/enrich-artists.mjs artists.json --write` (auto-detects
  registry mode from the bare-array shape) or by editing it by hand.
- `popularity?` (integer, 1-10) — how popular the artist is *within the
  metal scene specifically*, not general-audience popularity (a pop act
  with the same streaming numbers would score far lower here than a metal
  act would with those same numbers, since the scale is calibrated against
  metal's own biggest names). 10 = absolute headliner tier (Metallica,
  Slayer, and similarly huge acts); 1 = a local/unknown act with little to
  no streaming footprint. See "Popularity" below for methodology. Like
  `links`, this is registry-only and never synced to or from a festival's
  own `Artist` object.
- **Slug collisions** (rare — this dataset stays within genre boundaries
  where duplicate act names are practically nonexistent): if a computed slug
  already belongs to a different artist, disambiguate by appending a short
  suffix — prefer the country code (`"novelists"` vs `"novelists-fr"`),
  falling back to `-2`, `-3`, ... otherwise.

### `id` vs `globalId`

`festival.json`'s `Artist` gained one new optional field, `globalId`, that
links a festival-local artist entry to its `artists.json` registry entry:

- `id` keeps meaning exactly what it always has: local to that
  `festival.json`, anchors client-side per-artist state (favorites), and is
  **never** reused or changed once published.
- `globalId` (optional) is the cross-festival identity. When present, it
  must match an `artists.json` id.
- **Resolution rule:** an artist's global identity is `globalId` if present,
  otherwise `id` itself if `id` already looks like a registry slug;
  otherwise it has no established global identity yet.
- For a **brand-new** festival, if an artist plays exactly one show, you can
  just use the registry slug directly as its `id` and skip `globalId`
  entirely — one field, no duplication.
- For an **existing, already-published** festival, or **any artist with more
  than one show in the same festival**, keep the local `aN`-style id(s) and
  set `globalId` on each to link them — this is required, not optional, in
  those two cases, since changing a live `id` would break locally- and
  Firebase-stored user state.

**Multiple shows, one artist:** an act can appear as more than one
`artists[]` entry in the same festival — a regular set, an acoustic set, a
surprise extra show — each with its own `id`, schedule, description, and
image, but the same `globalId`:

```json
{ "id": "a13", "name": "Firewolf", "globalId": "firewolf", ... },
{ "id": "a47", "name": "Firewolf - Acoustic Set", "globalId": "firewolf", ... },
{ "id": "a94", "name": "Firewolf - Extra Show", "globalId": "firewolf", ... }
```

Cross-festival tooling should treat entries sharing a `globalId` as the same
underlying artist rather than three unrelated hits.

### Popularity

`artists.json` entries can carry a `popularity` integer (1-10), scoped to
the metal scene rather than general-audience fame — a locally-huge metal
headliner and a globally-huge pop act with identical streaming numbers
should not land at the same score here; the scale's top end is anchored to
metal's own biggest touring names.

- **10** — absolute headliner tier: Metallica, Slayer, and acts of
  similarly massive scale.
- **1** — local/regional act with little to no streaming footprint (very
  possibly not even on Spotify).
- Everything else falls between those anchors on a hand-set breakpoint
  table, not a linear or single-formula scale — see Methodology.

**Methodology:** `scripts/enrich-popularity.mjs` backfills this field from
two free, keyless sources, first match wins:

1. **Spotify monthly listeners** (rolling 28 days), read from the public
   artist page behind the entry's `spotify` link (its `og:description`
   meta tag, e.g. "Artist · 594.5K monthly listeners."). Only works for
   entries that have a `spotify` link, so adding one is the easiest way to
   get an artist scored. A page showing 0 listeners usually means the link
   points at an empty duplicate profile, so it falls through to Deezer.
2. **Deezer fans** (`nb_fan`) from Deezer's official public API
   (`api.deezer.com`). Uses the entry's `deezer` link if present;
   otherwise an artist search that only accepts an exact (normalized) name
   match, and among several exact matches only one with at least 10x the
   fans of the next (Deezer often has near-empty duplicate profiles).
   Generic names (e.g. "Speed", "Serpents") can still hit an unrelated act,
   so treat `via search` results with tiny fan counts with suspicion.

An artist neither source resolves is **left unset** and listed at the end
of the report, never scored `1` by default: add a `spotify`/`deezer` link
to its registry entry and re-run, or set a value by hand.

Each count is bucketed against its own hand-set `[minCount, score]` table
in the script:

| Spotify monthly listeners ≥ | Deezer fans ≥ | score |
| --------------------------- | ------------- | ----- |
| 3,000,000                   | 800,000       | 10    |
| 1,000,000                   | 250,000       | 9     |
| 400,000                     | 80,000        | 8     |
| 100,000                     | 16,000        | 7     |
| 30,000                      | 4,500         | 6     |
| 12,000                      | 1,500         | 5     |
| 4,500                       | 450           | 4     |
| 1,800                       | 120           | 3     |
| 800                         | 20            | 2     |
| 0                           | 0             | 1     |

The Spotify table is the one used to hand-score 35 artists in December
2026; the Deezer table puts each boundary at the geometric midpoint between
the median fan counts of adjacent scores across the registry at that time.
Both are anchored on Slayer (3.4M listeners / 942k fans = 10) and Testament
(1.1M / 279k = 9).

A single continuous log formula was tried first and rejected: with a fixed
step size per point, two artists within roughly the same factor of each
other always land on the same integer no matter what tier boundary sits
between them, while a much bigger, more meaningful gap could compress into
just 2-3 points. A table fixes this by placing each boundary deliberately —
more resolution across the low-thousands-to-hundred-thousands range where
most of a metal festival's actual lineup sits, less resolution at the top
where everyone left is already headliner-caliber. **Tune the tables
directly** if a run's output doesn't match scene judgment for a batch of
artists — that's a sign the boundaries need adjusting, not that the
artists are wrong.

```
node scripts/enrich-popularity.mjs artists.json            # dry run, report only
node scripts/enrich-popularity.mjs artists.json --write    # fill unset values
```

The "Enrich artist popularity" GitHub Actions workflow runs the same thing
(`workflow_dispatch`; `force` re-scores everyone, `dry_run` only prints the
report). No secret is needed.

**Sources that don't work (as of December 2026):**
- **Last.fm** (`artist.getinfo` listeners, the original source until
  2026-12): now answers with error 33 "Pro Required" for free API keys.
- **Spotify Web API** (`popularity`/`followers` fields): stripped from
  Artist objects for development-mode apps since the late-2024 lockdown,
  tightened again in February 2026 (Premium account required, fields
  removed); only "Extended Quota Mode" apps get them, which a self-serve
  app like this one can't obtain. The public artist page used above is a
  different, unofficial route and could break if Spotify changes that page.
- ListenBrainz needs MusicBrainz ids per artist; YouTube needs an API key
  and channel matching; Metal Archives has no popularity figure;
  Chartmetric/Songstats/Soundcharts are paid.

This is a blunt proxy, not a rigorous metric: streaming numbers aren't
genre-scoped, so a metal-adjacent act with a crossover hit can score higher
than its standing in the metal scene, and Spotify's monthly figure moves
with releases and touring (a viral act can jump several points). Treat
surprising results (run without `--write` first to review the report) as a
starting point for a manual sanity check, not a final answer — adjust by
hand where scene knowledge clearly disagrees with the computed bucket.

### Workflow: adding artists to a festival

1. For each new artist, look it up in `artists.json` by normalized name
   (case/diacritic-insensitive). `scripts/sync-artist-registry.py
   <festival.json>` automates this — run it dry (no `--apply`) first to see
   matched / needs-confirmation / new buckets.
2. **High-confidence match** → reuse the registry entry: copy its
   `description`/`genres`/`country` into the festival artist object and set
   `globalId` to the registry id (`--apply` does this).
3. **Fuzzy/ambiguous match** → don't guess; ask for confirmation before
   linking (or add as new if you can confirm by other means, as this
   dataset's genre-scoped act names make real collisions very unlikely).
   The script only puts a name in this bucket when it is a plausible
   spelling variant of a registry name: equal once spacing/"the"/"and" are
   ignored, a typo-sized edit distance, or the registry name plus extra
   whole words (e.g. "Drowned" vs. "Drowned in Sorrow"). Names that merely
   share letters (Firespawn/Firtan) are treated as new.
4. **No match** → create the artist first: look up genres/country (e.g. via
   `scripts/enrich-artists.mjs` against the festival file, or manually),
   write a short `description`, then let `sync-artist-registry.py --apply`
   slugify the name and append a new `artists.json` entry, setting
   `globalId` on the festival artist accordingly.
5. `scripts/validate-artists.py --check-festivals` checks `artists.json` for
   structural errors (duplicate/malformed ids) and that every `globalId`
   referenced from any `festival.json` actually resolves to a registry
   entry.

## Multi-festival index (`index.json`)

`index.json` at the repo root is a **generated** summary of every
`festival.json` in the repo, one entry per festival/year. It duplicates
each festival's identity/header fields (name, date range, language, etc.)
and adds cheap aggregate counts (artist count, stage count, ...), so a
multi-festival picker/UI can list and sort festivals without loading every
full `festival.json`.

- Formal shape: `schema/festival-index.schema.json` (JSON Schema, draft
  2020-12).
- Every festival gets an entry in `index.json` regardless of `visible` —
  the flag is carried through as-is rather than filtered out, so a
  consumer can show hidden/test festivals behind a developer or tester
  mode. Normal-mode UIs should filter out entries with `visible: false`
  client-side.
- Regenerated by `scripts/generate-index.py` (stdlib-only Python, rebuilds
  all entries from scratch every run — there are too few festivals for
  incremental updates to be worth the complexity):
  ```
  python3 scripts/generate-index.py
  ```
- **Do not hand-edit `index.json`.** A GitHub Actions workflow
  (`.github/workflows/sync-festival-data.yml`) regenerates and commits it
  automatically whenever a pull request against `main` touches any
  `festival.json`. If you edit a `festival.json` locally, re-run the script
  yourself to keep `index.json` in sync (CI will also catch it on the PR).

### Completeness / stars

Each `index.json` entry also carries a `completeness` block: a derived
"how much is there to see yet" signal, purely computed from existing
`festival.json` fields (no manual input, no new authoring step) --
`scripts/generate-index.py`'s `compute_completeness()`.

It's a 1-5 `stars` score meant for a picker UI, so users know what to expect
before opening a freshly-added festival (e.g. "still mostly TBA" vs. "full
lineup and running order"). It's scored on two independent axes rather than
one ladder, because in practice **content** (lineup, pictures, descriptions,
links) fills in well before the **schedule** (running order, per-artist
start times) does -- a festival can be fully announced with pictures and
links resolved for every artist weeks before a single start time exists. A
single-axis score would jump straight from "barely started" to "done" the
moment `runningOrderExists` flips; two axes combined avoid that:

- `contentLevel`: `"none"` (no artists yet) / `"partial"` / `"complete"`
  (>= 90% of `artists[]` have both `imageUrl` and `description` set --
  `artistInfoCoverage`).
- `scheduleLevel`: `"none"` (`runningOrderExists` is `false`) / `"partial"`
  (`runningOrderExists` is `true` but `scheduleCoverage` -- the fraction of
  artists with `startTime` set -- hasn't caught up yet, e.g. rolled out day
  by day) / `"full"` (`runningOrderExists` is `true` and
  `scheduleCoverage >= 0.9`).
- `stars` = combination of the two:

  | contentLevel \ scheduleLevel | none | partial | full |
  |---|---|---|---|
  | none (stub) | 1 | 1 | 1 |
  | partial | 2 | 3 | 3 |
  | complete | 3 | 4 | 5 |

  So a fully-announced, fully-pictured festival with no running order yet
  caps at **3**, not 5 -- it only climbs to 4-5 once schedule coverage
  actually rises.

This is fully automatic and recomputed on every `generate-index.py` run;
there's nothing to fill in by hand. If the thresholds ever need retuning,
they're the two constants `CONTENT_COMPLETE_THRESHOLD` and
`SCHEDULE_FULL_THRESHOLD` at the top of the script.

## Version field

- `version` (integer) must strictly increase whenever a `festival.json`
  changes, no matter how small the change (typo fix, image swap, whatever)
  — the client app only computes/surfaces delta information (what changed
  since a user last opened a festival) when `version` differs from its
  locally cached value, so a change that doesn't bump `version` is
  invisible to it. This is deliberately "any change bumps it" rather than
  a judgment call about which fields are meaningful: the latter needs
  schema-aware diffing to get right, and shipping a false negative (silently
  hiding a real update) is worse than the app doing one cheap, unnecessary
  delta computation.
- Automated by `scripts/bump-festival-version.py` (stdlib-only Python), run
  by the same `.github/workflows/sync-festival-data.yml` CI workflow
  described above (both the version bump and the `index.json` regen happen
  as steps of one job, one commit, one push — they used to be two separate
  workflows racing to push to the same PR branch, which caused rejected
  pushes; see git history if curious): it compares each changed file
  against its content on `main` and, if the text changed but `version`
  wasn't already bumped, increments `version` by 1. Newly added
  `festival.json` files are exempt (no prior version to compare against).
  Multiple changed files in one PR are each handled independently. This is
  automatic specifically because relying on whoever/whatever edits the file
  to remember the bump manually proved unreliable in practice — you don't
  need to bump `version` yourself; CI does it for you. You can still run it
  locally if useful:
  ```
  python3 scripts/bump-festival-version.py --base origin/main
  ```
- Exception: CI can't push to PRs from forks (no write access), so those
  need `version` bumped by hand before merging.


### Lineup profile

Each `index.json` entry carries an optional `lineup` block describing what
kind of bill the festival has, computed by `scripts/generate-index.py`'s
`compute_lineup()` from the artist registry's `popularity` (1 = local/niche
... 10 = world class), matched through each festival artist's `globalId`.
Nothing is authored per festival.

It is deliberately **not** a single score. An average would let a headliner
supported by a few weak bands look mediocre, and the lineup alone can't say
how big a festival is (a 300-visitor festival can book strong names), so the
profile answers "how strong is the poster?" and "what is behind it?"
separately, as two enums the client localizes and combines (e.g. `strong` +
`discovery` -> "Discovery-heavy, with big names on top"):

- `top` -- from `headliners`, the mean popularity of the 3 most popular
  artists: `stars` (>= 8.5), `strong` (>= 6.5), `modest`.
- `depth` -- from `core` (share of artists with popularity >= 5) and
  `discovery` (share with popularity <= 3), first match wins:
  `underground` (discovery >= 0.8), `deep` (core >= 0.6), `solid`
  (core >= 0.45), `discovery` (discovery >= 0.4), `mixed`.
- `lowConfidence` is true when fewer than 10 artists are scored.

The thresholds are constants at the top of the script; changing them changes
the keys on the next index regeneration without touching any festival file.
Note that popularity says an act is *unknown*, not that it is *good*, so
"discovery" means many lesser-known acts, not a quality statement.

### `FestivalIndexEntry` shape (conceptual)

```
FestivalIndexEntry {
  id, slug, year, name, path,        -- identity + path to the source festival.json
  defaultLang, utcOffsetHours, runningOrderExists, version,
  visible,          -- carried over from the source festival.json (defaults to
                     --   true there); normal-mode UIs should filter out false,
                     --   a developer/tester mode may choose to show them
  festivalDays[],   -- full copy of the source festivalDays; first/last = date range
  isMultiStage,     -- true if stages.length > 1
  translationLangs[],  -- BCP 47 langs with a translations[] entry, e.g. ["de"]
  topGenres,        -- up to 10 most common artist genres, { genre: artistCount },
                     -- ordered by count descending then genre name
  completeness: { stars, contentLevel, scheduleLevel, artistInfoCoverage, scheduleCoverage },
                     -- derived 1-5 "how much is there to see yet" score, see
                     -- "Completeness / stars" above
  lineup?: { top, depth, headliners, core, discovery, scoredArtists, lowConfidence },
                     -- derived popularity profile of the lineup, omitted if no
                     -- artist has a popularity score, see "Lineup profile" below
  counts: { artists, stages, news, events, links, globalLinks }
}

FestivalIndex {
  schemaVersion,  -- of this index shape, currently 2
  generatedAt,    -- UTC timestamp of the generation run
  festivals[]     -- sorted by soonest festivalDays[0], then name
}
```

### Example `index.json`

```json
{
  "schemaVersion": 2,
  "generatedAt": "2026-08-16T20:39:32Z",
  "festivals": [
    {
      "id": "summer-breeze-2026",
      "slug": "summer-breeze",
      "year": 2026,
      "name": "Summer Breeze",
      "path": "summer-breeze/2026/festival.json",
      "defaultLang": "en",
      "utcOffsetHours": 2,
      "runningOrderExists": true,
      "version": 2,
      "visible": true,
      "festivalDays": [
        "2026-08-11", "2026-08-12", "2026-08-13", "2026-08-14", "2026-08-15"
      ],
      "isMultiStage": true,
      "translationLangs": ["de"],
      "topGenres": {
        "Melodic Death Metal": 14,
        "Black Metal": 11
      },
      "completeness": {
        "stars": 5,
        "contentLevel": "complete",
        "scheduleLevel": "full",
        "artistInfoCoverage": 0.993,
        "scheduleCoverage": 1.0
      },
      "counts": {
        "artists": 135,
        "stages": 4,
        "news": 1,
        "events": 14,
        "links": 619,
        "globalLinks": 0
      }
    }
  ]
}
