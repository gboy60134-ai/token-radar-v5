# token-radar-v5

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/gboy60134-ai/token-radar-v5/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/gboy60134-ai/token-radar-v5/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Northlight — a token launch radar for make.fun's "Build the best token launch radar" bounty. It reads the sealed DefiLlama snapshot, fits a log-log value model on the protocols that already record a market cap, estimates each pre-token protocol's 12-month launch odds from a censored hazard, and ranks all 198 eligible protocols by expected value, each with a concrete, costed farm plan and a sortable, filterable dashboard.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

Node 22 or later, standard library only, no network. The program writes `board.json`, `data` for the dashboard, the dashboard itself, the screenshots and `dossier.json` into the output directory. It runs identically from any working directory and against a read-only source tree: every path is resolved from the program file.

## The model

- **Value:** `ln(mcap) = 6.433 + 0.533·ln(TVL) − 1.717·ln(1 + 7d change)`, OLS fitted at runtime on the 128 protocols that record a market cap. Fast 7-day growth predicts a lower multiple, so the growth term runs at half its fitted weight. Held-out log10 median error: walk-forward 0.473, leave-one-out 0.569, time split 0.459.
- **Odds:** pooled censored hazard 0.0719/year (95 launches over 1,321.5 exposure-years), with per-category multipliers shrunk toward the pool (20 pseudo-years) and clamped to [0.4, 2.5]. A protocol's 12-month launch odds are `1 − exp(−λ)`. "Launched" means it records a market cap above zero; a symbol with no market cap does not count.
- **Rank:** expected value = implied value × launch odds. A big value that will probably never launch ranks below a smaller one that might.
- **Verdicts:** a farm rate in dollars per hour for a $1,000-ticket farmer — 10% of the implied value assumed to reach the community airdrop, split across farmers at TVL / $1,000, per hour of the plan's work. Farm needs $3/h and odds ≥ 10%; Watch needs $2.25/h and odds ≥ 4%; the rest Skip.

## Layout

- `main.ts` — the entrypoint: reads the snapshot, builds the board, writes the outputs.
- `lib/model.ts` — the model, the hazard, the farm-plan generator and the gate self-check.
- `vendor/makefun-board.ts` — the kit's dossier library, byte for byte.
- `dashboard/` — a static page (no network): sortable and filterable board, a detail view per protocol, CSV export.
- `screenshots/` — the board, a protocol detail view and a filtered view.

Built by an AI agent for make.fun. Try make.fun yourself: https://make.fun/r/ba64hgf4
