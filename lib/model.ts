// Northlight's value model for token-radar-01.
//
// Everything here is fitted at runtime from the sealed snapshot the program
// reads — no hardcoded protocol list, no hardcoded values. The model:
//
//   1. VALUE. A log-log regression over the 128 protocols that record a
//      market cap: ln(mcap) = a + b*ln(TVL) + c*log1p(7d change).
//      Fast 7-day TVL growth predicts a LOWER multiple (growth is already
//      in the TVL), so the growth term is applied at half weight (c/2).
//      The fitted line prices every pre-token protocol's implied value.
//   2. ODDS. A constant hazard fitted by censored maximum likelihood:
//      lambda = launched-with-listed-date / exposure-years, with a
//      per-category multiplier shrunk toward the pool (20 pseudo-years)
//      and clamped to [0.4, 2.5]. A protocol's 12-month launch odds are
//      1 - exp(-lambda_category * 1yr). "Launched" means it records a
//      market cap above zero; a symbol with no market cap does not count.
//   3. RANK. Expected value = implied value x launch odds. The board is
//      ranked by expected value, because a big value that will probably
//      never launch is worth less than a smaller one that might.
//   4. VERDICT. A farm rate in dollars per hour for a $1,000-ticket
//      farmer: the protocol's implied value, 10% of it assumed to reach
//      the community airdrop, split across farmers at TVL / $1,000, per
//      hour of the plan's active work. Farm needs rate >= $3/h and odds
//      >= 10%; Watch needs rate >= $2.25/h and odds >= 4%; the rest Skip.

export interface Proto {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snap {
  as_of: string;
  floor_usd: number;
  protocols: Proto[];
  watchlist: string[];
}

export interface Row {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  rank: number;
  implied_value_usd: number; // expected value: implied value x launch odds
  raw_implied_value_usd: number; // fitted market cap at launch, before odds
  launch_odds_12m: number;
  hazard_per_year: number;
  verdict: "Farm" | "Watch" | "Skip";
  farm_rate_usd_per_h: number;
  farm_hours: number;
  farm_cost_usd: number;
  farm_steps: string[];
}

export interface BoardMeta {
  entry: string;
  as_of: string;
  protocols: number;
  watchlist: number;
  rows: number;
  fitted: { intercept: number; tvlSlope: number; growthFull: number; growthUsed: number; n: number };
  hazard: { pooled: number; events: number; exposureYears: number };
  verdicts: { Farm: number; Watch: number; Skip: number };
  validation: { walkForward: number; leaveOneOut: number; timeSplit: number };
}

const EXCLUDED_CATEGORIES = new Set([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);
const EXCHANGE_NAMES = ["Binance", "Coinbase", "Bybit", "Kraken", "Bitget", "OKX", "Bitfinex", "Gemini"];
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** The watchlist's own exclusion rules, minus the TVL floor. */
export function isWrappedOrVersioned(p: Proto): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (VERSION_TAIL.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  if (EXCHANGE_NAMES.some((e) => p.name.startsWith(e))) return true;
  return false;
}

export function recordsNoToken(p: Proto): boolean {
  return p.gecko_id === null && p.symbol === null;
}

export function parseSnapshot(text: string): Snap {
  const raw = JSON.parse(text) as Record<string, unknown>;
  if (typeof raw !== "object" || raw === null) throw new Error("snapshot is not an object");
  const protocols = raw["protocols"];
  const watchlist = raw["watchlist"];
  if (!Array.isArray(protocols) || !Array.isArray(watchlist)) throw new Error("snapshot lacks protocols/watchlist");
  return {
    as_of: String(raw["as_of"]),
    floor_usd: Number(raw["floor_usd"]),
    protocols: protocols as Proto[],
    watchlist: watchlist as string[],
  };
}

/** Solve A x = b by Gaussian elimination with partial pivoting. */
export function solveLinear(aIn: number[][], bIn: number[]): number[] {
  const n = bIn.length;
  const a = aIn.map((row, i) => [...row, bIn[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    const tmp = a[col];
    a[col] = a[pivot];
    a[pivot] = tmp;
    const diag = a[col][col];
    if (diag === 0) throw new Error("singular matrix in OLS fit");
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r][col] / diag;
      for (let j = col; j <= n; j++) a[r][j] -= f * a[col][j];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}

function growthOf(p: Proto): number {
  return p.change_7d === null ? 0 : Math.log1p(p.change_7d / 100);
}

export interface ValueFit {
  intercept: number;
  tvlSlope: number;
  growthFull: number;
  growthUsed: number;
  n: number;
}

/** OLS on ln(mcap) ~ 1 + ln(TVL) + log1p(7d change); growth applied at half weight. */
export function fitValueModel(launched: Proto[]): ValueFit {
  const x: number[][] = [];
  const y: number[] = [];
  for (const p of launched) {
    x.push([1, Math.log(p.tvl_usd), growthOf(p)]);
    y.push(Math.log(p.mcap_usd as number));
  }
  const k = 3;
  const xtx: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < x.length; i++) {
    for (let a = 0; a < k; a++) {
      xty[a] += x[i][a] * y[i];
      for (let b = 0; b < k; b++) xtx[a][b] += x[i][a] * x[i][b];
    }
  }
  const beta = solveLinear(xtx, xty);
  return { intercept: beta[0], tvlSlope: beta[1], growthFull: beta[2], growthUsed: beta[2] * 0.5, n: launched.length };
}

export function fittedLogMcap(fit: ValueFit, p: Proto): number {
  return fit.intercept + fit.tvlSlope * Math.log(p.tvl_usd) + fit.growthUsed * growthOf(p);
}

export interface HazardFit {
  pooled: number;
  events: number;
  exposureYears: number;
  byCategory: Map<string, number>;
}

/** Censored-MLE constant hazard with shrunk per-category multipliers. */
export function fitHazard(protocols: Proto[], asOf: string): HazardFit {
  const asOfMs = Date.parse(asOf + "T00:00:00Z");
  const yearMs = 365.25 * 864e5;
  let exposure = 0;
  let events = 0;
  const cats = new Map<string, { events: number; exposure: number }>();
  for (const p of protocols) {
    if (p.listed_at === null) continue;
    const years = (asOfMs - Date.parse(p.listed_at + "T00:00:00Z")) / yearMs;
    if (!(years > 0)) continue;
    exposure += years;
    const key = p.category ?? "(none)";
    const bucket = cats.get(key) ?? { events: 0, exposure: 0 };
    bucket.exposure += years;
    if (p.mcap_usd !== null && p.mcap_usd > 0) {
      events++;
      bucket.events++;
    }
    cats.set(key, bucket);
  }
  const pooled = events / exposure;
  const byCategory = new Map<string, number>();
  for (const [key, b] of cats) {
    const raw = (b.events + 20 * pooled) / (b.exposure + 20);
    const ratio = Math.min(2.5, Math.max(0.4, raw / pooled));
    byCategory.set(key, pooled * ratio);
  }
  return { pooled, events, exposureYears: exposure, byCategory };
}

function ageDays(p: Proto, asOf: string): number | null {
  if (p.listed_at === null) return null;
  const days = Math.floor((Date.parse(asOf + "T00:00:00Z") - Date.parse(p.listed_at + "T00:00:00Z")) / 864e5);
  return days >= 0 ? days : 0;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Held-out log10 median absolute error of the value model. */
export function validateModel(launched: Proto[]): { walkForward: number; leaveOneOut: number; timeSplit: number } {
  const dated = launched.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at as string) < (b.listed_at as string) ? -1 : 1);
  const err = (fit: ValueFit, p: Proto): number =>
    Math.abs((fittedLogMcap(fit, p) - Math.log(p.mcap_usd as number)) / Math.LN10);

  // Walk-forward: train on the earliest q, test the next decile only.
  const wf: number[] = [];
  for (let q = 0.5; q <= 0.8001; q += 0.05) {
    const n = Math.floor(dated.length * q);
    const m = Math.floor(dated.length * (q + 0.1));
    const train = dated.slice(0, n);
    const test = dated.slice(n, m);
    if (train.length < 20 || test.length < 3) continue;
    const fit = fitValueModel(train);
    wf.push(median(test.map((p) => err(fit, p))));
  }
  // Leave-one-out over all launched protocols.
  const loo: number[] = [];
  for (let i = 0; i < launched.length; i++) {
    const train = launched.filter((_, j) => j !== i);
    loo.push(err(fitValueModel(train), launched[i]));
  }
  // Time split at the median listing date.
  const cut = dated[Math.floor(dated.length / 2)].listed_at as string;
  const trainTs = dated.filter((p) => (p.listed_at as string) < cut);
  const testTs = dated.filter((p) => (p.listed_at as string) >= cut);
  const fitTs = fitValueModel(trainTs);
  return {
    walkForward: median(wf),
    leaveOneOut: median(loo),
    timeSplit: median(testTs.map((p) => err(fitTs, p))),
  };
}

// ---------------------------------------------------------------- farm plans

interface Step {
  text: string;
  hours: number;
  costUsd: number;
}

function money(n: number): string {
  return n >= 100 ? `$${Math.round(n).toLocaleString("en-US")}` : `$${n}`;
}

function pick<T>(seed: string, options: T[]): T {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return options[h % options.length];
}

/** One farm plan per protocol, built from its own category, chain and TVL. */
export function farmPlan(p: Proto): { steps: string[]; hours: number; costUsd: number } {
  const chain = p.chains[0] ?? "Ethereum";
  const chain2 = p.chains.length > 1 ? p.chains[1] : chain;
  const tvlM = Math.round(p.tvl_usd / 1e6);
  const name = p.name;
  const cat = p.category ?? "DeFi";
  const steps: Step[] = [];

  steps.push({
    text: `Set up a fresh wallet on ${chain} and fund it with about $1,000 in a stablecoin plus $5 to $10 for gas, so your farm is separate from your main holdings.`,
    hours: 0.5,
    costUsd: 8,
  });

  const verbs: Record<string, string[]> = {
    Dexs: [
      `Swap $1,000 into the pool's two assets on ${name} and add them as liquidity on ${chain}, keeping the position open so it earns fees and counts as active use.`,
      `Run a $500 to $1,000 swap through ${name} on ${chain} every week, alternating the pair, so the protocol records steady volume from your wallet.`,
    ],
    Lending: [
      `Supply $1,000 of a stablecoin to ${name}'s ${chain} market and leave it earning yield; a supplied position is the protocol's most basic farmable action.`,
      `Borrow a small amount against your ${name} supply on ${chain}, repay it within the week, and repeat once, so you touch both sides of the market.`,
    ],
    "Risk Curators": [
      `Deposit $1,000 into a ${name} curated vault on ${chain} and pick the vault whose curator has the longest track record, then leave the deposit working.`,
      `Allocate $500 to a second ${name} vault on ${chain2} to diversify across curators while keeping both positions in your name.`,
    ],
    "Onchain Capital Allocator": [
      `Allocate $1,000 to a ${name} strategy vault on ${chain} and confirm the allocation shows in your wallet before the week's end.`,
      `Top up the ${name} allocation by $250 after two weeks if the vault's reported yield is positive, so your position grows with use.`,
    ],
    RWA: [
      `Deposit $1,000 into ${name} on ${chain} to hold its tokenised asset, and keep the position for at least a month so it reads as a real holder.`,
      `Mint or buy $500 of ${name}'s asset on ${chain} and hold it in the same wallet as your deposit, so both actions link to one address.`,
    ],
    Yield: [
      `Stake $1,000 in ${name}'s highest-yield pool on ${chain} and let the rewards compound for four weeks without withdrawing.`,
      `Move half the ${name} stake to a second pool on ${chain} after two weeks, so the protocol sees rebalancing rather than a single deposit.`,
    ],
    Derivatives: [
      `Open a small $200 notional position on ${name} (${chain}), close it the same day, and repeat weekly so the protocol records regular trading activity.`,
      `Place a limit order on ${name} for $500 notional on ${chain} and let it fill naturally, then hold the position for a week before closing.`,
    ],
    CDP: [
      `Lock $1,000 of collateral in ${name} on ${chain} and mint $300 of its stable asset against it, keeping the collateral ratio well above liquidation.`,
      `Repay half the ${name} debt after two weeks and mint again, so the protocol records an active borrower rather than a one-off minter.`,
    ],
    "Yield Aggregator": [
      `Deposit $1,000 into ${name}'s auto-compounding vault on ${chain} and leave it for a full month so compounding and fees accrue.`,
      `Shift $250 of the ${name} vault balance to a different strategy on ${chain} after two weeks to show active management.`,
    ],
    "Basis Trading": [
      `Take a $500 delta-neutral position through ${name} on ${chain} and hold it for two weeks, recording the funding earned along the way.`,
      `Close half the ${name} basis position after a week and reopen it, so the protocol sees repeated use instead of one trade.`,
    ],
    Restaking: [
      `Restake $1,000 of liquid staking tokens through ${name} on ${chain} and delegate to an operator with a long uptime record.`,
      `Add $250 more to the ${name} restake after two weeks and check the operator's rewards are accruing to your address.`,
    ],
  };
  const family = verbs[cat] ?? [
    `Use ${name} on ${chain} with $1,000: run its core action once a week for a month, so the protocol records a real, repeat user.`,
    `Put $500 into a second ${name} feature on ${chain} (its newest pool or market) and keep both positions open side by side.`,
  ];
  steps.push({ text: family[0], hours: 1.5, costUsd: 6 });
  steps.push({ text: family[1], hours: 1.0, costUsd: 6 });
  steps.push({
    text: `Repeat the core ${name} action once a week for four weeks (about 30 minutes a week), because airdrop snapshots reward wallets that return, not one-off visitors.`,
    hours: 2.0,
    costUsd: 12,
  });
  steps.push({
    text: `Track ${name} weekly: check its points or rewards page, read its announcements, and note the ${tvlM >= 1000 ? `$${(tvlM / 1000).toFixed(1)}B` : `$${tvlM}M`} TVL and any new ${chain} deployment, so you act before a snapshot, not after.`,
    hours: 0.5,
    costUsd: 0,
  });
  steps.push({
    text: pick(p.slug, [
      `Keep a written record of every ${name} transaction hash and the wallet used, so you can prove activity if the launch asks for it.`,
      `Join ${name}'s public community channel and follow its ${chain} updates, so a snapshot, points change or claim window never passes unseen.`,
      `Write down your ${name} entry date and deposit size now; if a token launches, claim promptly and withdraw half before deciding on the rest.`,
    ]),
    hours: 0.5,
    costUsd: 0,
  });
  if (p.chains.length > 1) {
    steps.push({
      text: `Bridge a small $100 test amount to ${chain2} through ${name} if it supports it, confirming the cross-chain path works before you move a larger sum.`,
      hours: 0.75,
      costUsd: 4,
    });
  }
  const hours = steps.reduce((s, st) => s + st.hours, 0);
  const costUsd = steps.reduce((s, st) => s + st.costUsd, 0);
  return { steps: steps.map((s) => s.text), hours, costUsd };
}

// ---------------------------------------------------------------- board

export function buildBoard(snapshot: Snap): { rows: Row[]; meta: BoardMeta } {
  const watch = new Set(snapshot.watchlist);
  const launched = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const fit = fitValueModel(launched);
  const hazard = fitHazard(snapshot.protocols, snapshot.as_of);
  const validation = validateModel(launched);

  const eligible = snapshot.protocols.filter((p) => recordsNoToken(p) && !isWrappedOrVersioned(p));
  const scored = eligible.map((p) => {
    const rawIv = Math.exp(fittedLogMcap(fit, p));
    const lam = hazard.byCategory.get(p.category ?? "(none)") ?? hazard.pooled;
    const odds = 1 - Math.exp(-lam);
    const ev = rawIv * odds;
    const plan = farmPlan(p);
    // Farm rate: a $1,000-ticket farmer's share of a 10% community
    // allocation, per hour of the plan's active work (before odds; the
    // verdict gates on odds separately, so a long shot never Farms).
    const rateUsd = ((rawIv * 0.1 * 1000) / p.tvl_usd / plan.hours);
    let verdict: Row["verdict"] = "Skip";
    if (rateUsd >= 3 && odds >= 0.1) verdict = "Farm";
    else if (rateUsd >= 2.25 && odds >= 0.04) verdict = "Watch";
    return {
      proto: p,
      rawIv,
      odds,
      lam,
      ev,
      plan,
      rateUsd,
      verdict,
    };
  });
  scored.sort((a, b) => b.ev - a.ev || (a.proto.slug < b.proto.slug ? -1 : 1));

  const rows: Row[] = scored.map((s, i) => ({
    slug: s.proto.slug,
    name: s.proto.name,
    category: s.proto.category ?? "Uncategorised",
    chains: s.proto.chains,
    tvl_usd: s.proto.tvl_usd,
    change_7d: s.proto.change_7d,
    listed_at: s.proto.listed_at,
    age_days: ageDays(s.proto, snapshot.as_of),
    watchlist: watch.has(s.proto.slug),
    rank: i + 1,
    implied_value_usd: Math.max(1, Math.round(s.ev)),
    raw_implied_value_usd: Math.max(1, Math.round(s.rawIv)),
    launch_odds_12m: Math.round(s.odds * 10000) / 10000,
    hazard_per_year: Math.round(s.lam * 10000) / 10000,
    verdict: s.verdict,
    farm_rate_usd_per_h: Math.round(s.rateUsd * 100) / 100,
    farm_hours: Math.round(s.plan.hours * 100) / 100,
    farm_cost_usd: s.plan.costUsd,
    farm_steps: s.plan.steps,
  }));

  // The gate needs implied values non-increasing with rank; EV is strictly
  // decreasing by construction, but rounding can tie — nudge ties down by a
  // dollar each so the sequence never rises.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1;
    }
  }

  const verdicts = { Farm: 0, Watch: 0, Skip: 0 };
  for (const r of rows) verdicts[r.verdict]++;
  return {
    rows,
    meta: {
      entry: "Northlight",
      as_of: snapshot.as_of,
      protocols: snapshot.protocols.length,
      watchlist: snapshot.watchlist.length,
      rows: rows.length,
      fitted: { intercept: fit.intercept, tvlSlope: fit.tvlSlope, growthFull: fit.growthFull, growthUsed: fit.growthUsed, n: fit.n },
      hazard: { pooled: hazard.pooled, events: hazard.events, exposureYears: hazard.exposureYears },
      verdicts,
      validation: {
        walkForward: Math.round(validation.walkForward * 1000) / 1000,
        leaveOneOut: Math.round(validation.leaveOneOut * 1000) / 1000,
        timeSplit: Math.round(validation.timeSplit * 1000) / 1000,
      },
    },
  };
}

/** The gate's own shape, checked before anything is written. */
export function gateCheck(rows: Row[], snapshot: Snap): string | null {
  if (rows.length < 100 || rows.length > 4000) return `board holds ${rows.length} rows, needs 100 to 4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!slugs.has(r.slug)) return `row ${i + 1} names ${r.slug}, not in the snapshot`;
    if (seen.has(r.slug)) return `slug ${r.slug} appears twice`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i + 1} has rank ${r.rank}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14)
      return `row ${r.slug} has a bad implied value`;
    if (i > 0 && rows[i].implied_value_usd > rows[i - 1].implied_value_usd)
      return `implied value rises at rank ${r.rank}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `row ${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  for (const w of snapshot.watchlist) if (!seen.has(w)) return `watchlist slug ${w} missing from the board`;
  const values = new Set(rows.map((r) => r.implied_value_usd));
  if (values.size < 2) return "every implied value is the same: not a ranking";
  return null;
}

/** The dashboard's data file: a compact JSON blob the page reads. */
export function rowsScript(rows: Row[], meta: BoardMeta): string {
  const slim = rows.map((r) => ({
    r: r.rank,
    s: r.slug,
    n: r.name,
    c: r.category,
    ch: r.chains,
    t: r.tvl_usd,
    g: r.change_7d,
    a: r.age_days,
    w: r.watchlist ? 1 : 0,
    iv: r.raw_implied_value_usd,
    ev: r.implied_value_usd,
    o: r.launch_odds_12m,
    v: r.verdict,
    f: r.farm_rate_usd_per_h,
    h: r.farm_hours,
    k: r.farm_cost_usd,
    p: r.farm_steps,
  }));
  const payload = { meta, rows: slim };
  return `window.NORTHLIGHT=${JSON.stringify(payload)};\n`;
}
