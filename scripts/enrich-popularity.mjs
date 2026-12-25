#!/usr/bin/env node
// Backfills Artist.popularity in the repo-root artists.json global registry
// on a 1-10, metal-scene-relative scale (see AGENTS.md "Popularity").
//
// Sources, in order (first one that yields a number wins):
//   1. Spotify monthly listeners, read from the public artist page of the
//      entry's `spotify` link (`og:description`: "Artist · 594.5K monthly
//      listeners."). Current (rolling 28 days) and the figure the scale was
//      hand-calibrated on. Only available for entries with a Spotify link.
//   2. Deezer fans (`nb_fan`) from Deezer's official, keyless public API --
//      via the entry's `deezer` link if it has one, otherwise via an artist
//      search that only accepts an exact name match, and among several
//      exact matches only one that clearly dominates the rest (generic
//      names like "Speed" or "Serpents" otherwise hit an unrelated artist).
//   An artist neither source can resolve is left unset and listed in the
//   report for a manual look -- never scored 1 by default.
//
// Usage:
//   node scripts/enrich-popularity.mjs artists.json [options]
//
// Options:
//   --write            Actually write changes back to the file (default: dry run, prints a report)
//   --force            Re-lookup and overwrite artists that already have a popularity value
//   --preview=N        Only look up the first N artists that need it (handy for a quick test run)
//   --ids=a,b,c        Only consider these registry ids (combine with --force to re-score them,
//                      e.g. after adding a Spotify link to an artist first scored via Deezer)
//
// No API key or secret is needed.
//
// History: until 2026-12 this used Last.fm's artist.getinfo `listeners`
// count, but Last.fm now answers that call with error 33 ("Pro Required")
// for free keys. Spotify's official Web API is not an option either: its
// `popularity`/`followers` fields are stripped for development-mode apps
// (late-2024 lockdown, tightened again in February 2026). See AGENTS.md.

import { readFile, writeFile } from "node:fs/promises";

const USER_AGENT = "the-blackened-fields-data-enrichment/2.0 (+https://github.com/thojaw/the-blackened-fields-data)";
const DEEZER_API = "https://api.deezer.com";
const REQUEST_DELAY_MS = 250;
// A same-named Deezer search hit only counts if it has at least this many
// times the fans of the next same-named hit (see deezerFans()).
const DEEZER_DOMINANCE = 10;

// [minCount, score], checked highest-first; the first threshold a count
// meets or exceeds wins. Tables rather than a formula so each boundary can
// be placed deliberately -- see AGENTS.md "Popularity" for the reasoning.
// Tune freely if a run's output doesn't match scene judgment.

// Spotify monthly listeners. Calibrated 2026-12 against the existing
// registry values (data PR #57) and the scale's anchors: Slayer 3.4M = 10,
// Testament 1.1M = 9.
const SPOTIFY_THRESHOLDS = [
  [3_000_000, 10],
  [1_000_000, 9],
  [400_000, 8],
  [100_000, 7],
  [30_000, 6],
  [12_000, 5],
  [4_500, 4],
  [1_800, 3],
  [800, 2],
  [0, 1],
];

// Deezer fans. Calibrated 2026-12: boundaries sit at the geometric midpoint
// between the median fan counts of adjacent scores across all registry
// entries; anchors Slayer 942k = 10, Testament 279k = 9.
const DEEZER_THRESHOLDS = [
  [800_000, 10],
  [250_000, 9],
  [80_000, 8],
  [16_000, 7],
  [4_500, 6],
  [1_500, 5],
  [450, 4],
  [120, 3],
  [20, 2],
  [0, 1],
];

function scoreFrom(count, thresholds) {
  for (const [min, score] of thresholds) {
    if (count >= min) return score;
  }
  return 1;
}

// "594.5K" -> 594500, "1,234" -> 1234, "3.4M" -> 3400000
function parseCount(text) {
  const m = /^([\d.,]+)\s*([KMB])?$/i.exec(text.trim());
  if (!m) return undefined;
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[m[2]?.toUpperCase()] ?? 1;
  const base = m[2] ? Number(m[1].replace(/,/g, "")) : Number(m[1].replace(/[.,]/g, ""));
  return Number.isFinite(base) ? Math.round(base * mult) : undefined;
}

function parseSpotifyMonthlyListeners(html) {
  const m = /([\d.,]+\s*[KMB]?)\s+monthly listeners?/i.exec(html);
  return m ? parseCount(m[1]) : undefined;
}

function parseArgs(argv) {
  const args = { write: false, force: false, preview: undefined, ids: undefined, files: [] };
  for (const arg of argv) {
    if (arg === "--write") args.write = true;
    else if (arg === "--force") args.force = true;
    else if (arg.startsWith("--preview=")) args.preview = Number(arg.split("=")[1]);
    else if (arg.startsWith("--ids=")) args.ids = new Set(arg.slice("--ids=".length).split(",").filter(Boolean));
    else args.files.push(arg);
  }
  return args;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function linkOf(artist, type) {
  return (artist.links ?? []).find((l) => l.type === type)?.url;
}

function normalizeName(name) {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

async function spotifyMonthlyListeners(url) {
  // Deliberately not a full browser User-Agent: Spotify serves those the
  // client-rendered web player shell, which has no listener count in it.
  // A plain client UA gets the server-rendered page with the meta tags.
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, "Accept-Language": "en" } });
  if (!res.ok) throw new Error(`Spotify HTTP ${res.status}`);
  return parseSpotifyMonthlyListeners(await res.text());
}

async function deezerJson(path) {
  const res = await fetch(`${DEEZER_API}${path}`, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`Deezer HTTP ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(`Deezer error: ${data.error.message ?? JSON.stringify(data.error)}`);
  return data;
}

// Returns { fans, name, via } or undefined when no trustworthy match exists.
async function deezerFans(artist) {
  const link = linkOf(artist, "deezer");
  const id = link && /artist\/(\d+)/.exec(link)?.[1];
  if (id) {
    const data = await deezerJson(`/artist/${id}`);
    return { fans: data.nb_fan ?? 0, name: data.name, via: "link" };
  }
  const data = await deezerJson(`/search/artist?q=${encodeURIComponent(artist.name)}&limit=25`);
  const wanted = normalizeName(artist.name);
  const exact = (data.data ?? [])
    .filter((d) => normalizeName(d.name) === wanted)
    .sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0));
  if (exact.length === 0) return undefined;
  // Deezer often has a near-empty duplicate profile next to the real one
  // (e.g. two "Hatebreed" entries), so several exact matches are fine as
  // long as one clearly dominates; comparable ones mean genuinely different
  // same-named artists, and guessing between them is worse than no value.
  const [top, next] = exact;
  if (next && (next.nb_fan ?? 0) * DEEZER_DOMINANCE > (top.nb_fan ?? 0)) return undefined;
  return { fans: top.nb_fan ?? 0, name: top.name, via: exact.length > 1 ? `search, ${exact.length} same-named` : "search" };
}

// Returns { score, source, detail } or { score: undefined, reason }.
async function lookup(artist) {
  const problems = [];
  const spotify = linkOf(artist, "spotify");
  if (spotify) {
    try {
      const listeners = await spotifyMonthlyListeners(spotify);
      // 0 listeners usually means the link points at an empty duplicate
      // profile rather than the real artist, so let Deezer have a go.
      if (listeners) {
        return {
          score: scoreFrom(listeners, SPOTIFY_THRESHOLDS),
          source: "spotify",
          detail: `monthly listeners=${listeners}`,
        };
      }
      problems.push(`Spotify page showed ${listeners === 0 ? "0 listeners" : "no listener count"}`);
    } catch (err) {
      problems.push(err.message);
    }
    await sleep(REQUEST_DELAY_MS);
  }
  try {
    const dz = await deezerFans(artist);
    if (dz) {
      return {
        score: scoreFrom(dz.fans, DEEZER_THRESHOLDS),
        source: "deezer",
        detail: `fans=${dz.fans} ("${dz.name}" via ${dz.via})`,
      };
    }
    problems.push("no exact-name Deezer match, or several comparable ones");
  } catch (err) {
    problems.push(err.message);
  }
  return { score: undefined, reason: problems.join("; ") };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.files.length === 0) {
    console.error("Usage: node scripts/enrich-popularity.mjs artists.json [--write] [--force] [--preview=N] [--ids=a,b]");
    process.exit(1);
  }

  for (const file of args.files) {
    console.log(`\n=== ${file} ===`);
    const raw = await readFile(file, "utf8");
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) {
      console.error(`${file} is not a bare array -- this script only enriches the artists.json registry.`);
      continue;
    }

    let toProcess = data.filter(
      (a) => (!args.ids || args.ids.has(a.id)) && (args.force || typeof a.popularity !== "number")
    );
    console.log(`${toProcess.length}/${data.length} artist(s) need lookup.`);

    if (args.preview !== undefined) {
      toProcess = toProcess.slice(0, args.preview);
      console.log(`--preview=${args.preview}: only looking up ${toProcess.length} artist(s).`);
    }

    let changed = 0;
    const unresolved = [];
    for (const artist of toProcess) {
      const result = await lookup(artist);
      if (result.score === undefined) {
        console.log(`  [unresolved] ${artist.name} (${artist.id}): ${result.reason}`);
        unresolved.push(artist.id);
      } else {
        const prev = typeof artist.popularity === "number" ? ` (was ${artist.popularity})` : "";
        console.log(`  [${result.source}] ${artist.name} -> ${result.detail} popularity=${result.score}${prev}`);
        if (args.write && artist.popularity !== result.score) {
          artist.popularity = result.score;
          changed++;
        }
      }
      await sleep(REQUEST_DELAY_MS);
    }

    if (args.write && changed > 0) {
      const eol = raw.includes("\r\n") ? "\r\n" : "\n";
      const out = JSON.stringify(data, null, 2).replace(/\n/g, eol) + eol;
      await writeFile(file, out, "utf8");
      console.log(`Wrote ${changed} update(s) to ${file}.`);
    } else if (args.write) {
      console.log("No changes to write.");
    } else {
      console.log("Dry run only -- pass --write to apply results.");
    }
    if (unresolved.length > 0) {
      // Not a failure: these just need a Spotify/Deezer link added to the
      // registry entry (or a hand-set value) -- see AGENTS.md "Popularity".
      console.log(`${unresolved.length} artist(s) left unset, need a Spotify/Deezer link or a manual value:`);
      console.log(`  ${unresolved.join(", ")}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
