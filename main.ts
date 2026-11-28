// Northlight — a token launch radar for make.fun's token-radar-01.
// Node 22+, standard library only, no network.
//
// Reads the sealed DefiLlama snapshot (default /input/snapshot.json),
// scores every pre-token protocol with the model in lib/model.ts, and
// writes the ranked board, the dashboard's data, the dashboard itself,
// the screenshots and the judge's dossier into the output directory.
//
//   node main.ts --input <snapshot.json|dir> --output <dir>
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../kit/input/snapshot.json
//
// Paths are always resolved from this file's own directory, never from
// the working directory: the grader runs it from elsewhere with a
// read-only source tree, and the dashboard and screenshots live beside it.

import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildBoard, gateCheck, parseSnapshot, rowsScript } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

const SOURCE_DIR = dirname(fileURLToPath(import.meta.url));
const TEXT_CAP = 65_536;
const SHOT_CAP = { max: 4, max_bytes: 524_288 };
const DASH_CAP = { max_files: 400, max_bytes: 4_194_304 };
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function die(message: string): never {
  process.stderr.write(`northlight: ${message}\n`);
  process.exit(1);
}

function flagValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < argv.length) return argv[i + 1];
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? undefined : eq.slice(name.length + 3);
}

const argv = process.argv.slice(2);
const inputGiven = flagValue(argv, "input") ?? "/input";
const snapshotPath = inputGiven.endsWith(".json") ? inputGiven : join(inputGiven, "snapshot.json");
if (!existsSync(snapshotPath)) {
  die(`no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory>`);
}
const outDir = flagValue(argv, "output") ?? process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

const snapshot = parseSnapshot(readFileSync(snapshotPath, "utf8"));
const { rows, meta } = buildBoard(snapshot);
const problem = gateCheck(rows, snapshot);
if (problem !== null) die(`the board fails its own gate: ${problem}`);

function copyTree(from: string, to: string): string[] {
  const copied: string[] = [];
  if (!existsSync(from)) return copied;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (name.startsWith(".")) continue;
    const src = join(from, name);
    if (!lstatSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

mkdirSync(outDir, { recursive: true });
mkdirSync(join(outDir, "dashboard"), { recursive: true });
writeFileSync(join(outDir, "board.json"), `${JSON.stringify({ rows })}\n`);
writeFileSync(join(outDir, "dashboard", "rows.js"), rowsScript(rows, meta));
const dashFiles = copyTree(join(SOURCE_DIR, "dashboard"), join(outDir, "dashboard"));
const shots = copyTree(join(SOURCE_DIR, "screenshots"), join(outDir, "screenshots"));
if (shots.length < 3) die(`screenshots/ holds ${shots.length} image(s): hand in 3 or 4`);
for (const name of shots) if (!SHOT_NAME.test(name)) die(`screenshots/${name} has a bad name`);

// The dossier is built last from the finished /output: the scorer
// rebuilds it the same way and compares bytes.
writeFileSync(
  join(outDir, "dossier.json"),
  buildDossier(outDir, { text_max_bytes: TEXT_CAP, screenshots: SHOT_CAP, dashboard: DASH_CAP }),
);

process.stdout.write(
  `northlight: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} watchlist, ${rows.length} rows ` +
    `(Farm ${meta.verdicts.Farm}, Watch ${meta.verdicts.Watch}, Skip ${meta.verdicts.Skip})\n` +
    `northlight: wrote board.json, dashboard/ (${dashFiles.length} files + rows.js), ` +
    `screenshots/ (${shots.length} images), dossier.json\n`,
);
