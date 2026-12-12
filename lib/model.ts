interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null | undefined;
  listed_at: string | null;
  gecko_id: string | null | undefined;
  symbol: string | null | undefined;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export const BOARD_SIZE = 200;
const DAY_MS = 86_400_000;
const versionSuffix = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const adjustments = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function positive(value: unknown): value is number {
  return finite(value) && value > 0;
}

function date(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T.+(?:Z|[+-]\d{2}:?\d{2}))?$/i.test(value)) return false;
  const day = Date.parse(value.slice(0, 10));
  return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === value.slice(0, 10)
    && Number.isFinite(Date.parse(value));
}

function normalizeSnapshot(input: unknown) {
  if (!isRecord(input) || !Array.isArray(input.protocols) || !Array.isArray(input.watchlist)) {
    throw new Error('snapshot must contain protocols and watchlist arrays');
  }
  if (!date(input.as_of)) throw new Error('snapshot as_of must be a valid ISO date or timestamp with a time zone');
  if (!finite(input.floor_usd) || input.floor_usd < 0) throw new Error('snapshot floor_usd must be a finite nonnegative number');

  const protocols: Protocol[] = [];
  const rejected = { invalid_row: 0, invalid_slug: 0, invalid_tvl: 0, invalid_watchlist_entry: 0 };
  for (const raw of input.protocols) {
    if (!isRecord(raw)) {
      rejected.invalid_row++;
      continue;
    }
    const { slug, name, category, chains, tvl_usd, change_7d, mcap_usd, listed_at, gecko_id, symbol } = raw;
    if (!nonempty(slug) || !slug.isWellFormed()) {
      rejected.invalid_slug++;
      continue;
    }
    if (!positive(tvl_usd)) {
      rejected.invalid_tvl++;
      continue;
    }
    protocols.push({
      slug,
      name: nonempty(name) ? name : slug,
      category: nonempty(category) ? category.trim() : null,
      chains: Array.isArray(chains) ? [...new Set(chains.filter(nonempty).map((chain) => chain.trim()))] : [],
      tvl_usd,
      change_7d: finite(change_7d) ? change_7d : null,
      mcap_usd: mcap_usd === null || finite(mcap_usd) ? mcap_usd : undefined,
      listed_at: date(listed_at) ? listed_at : null,
      gecko_id: gecko_id === null || nonempty(gecko_id) ? gecko_id : undefined,
      symbol: symbol === null || nonempty(symbol) ? symbol : undefined,
    });
  }
  const watchlist = input.watchlist.filter((slug): slug is string => nonempty(slug) && slug.isWellFormed());
  rejected.invalid_watchlist_entry = input.watchlist.length - watchlist.length;
  const snapshot: Snapshot = {
    as_of: input.as_of,
    source: nonempty(input.source) ? input.source : 'Unknown source',
    floor_usd: input.floor_usd,
    protocols,
    watchlist,
  };
  return { snapshot, rejected, inputCount: input.protocols.length };
}

function compareSlug(a: Protocol, b: Protocol): number {
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

function compareTvl(a: Protocol, b: Protocol): number {
  return finiteOrZero(b.tvl_usd) - finiteOrZero(a.tvl_usd) || compareSlug(a, b);
}

function finiteOrZero(value: number | null | undefined): number {
  return finite(value) ? value : 0;
}

function isPreToken(protocol: Protocol): boolean {
  return protocol.gecko_id === null && protocol.symbol === null;
}

function isTokenized(protocol: Protocol): boolean {
  return nonempty(protocol.gecko_id) || nonempty(protocol.symbol);
}

function canonicalProtocols(protocols: Protocol[]) {
  const bySlug = new Map<string, { protocol: Protocol; key: string }>();
  const conflicts = new Set<string>();
  let duplicates = 0;
  const status = (protocol: Protocol) => isTokenized(protocol) ? 2
    : isPreToken(protocol) && protocol.mcap_usd === null ? 0 : 1;
  for (const protocol of protocols) {
    const key = JSON.stringify(protocol);
    const prior = bySlug.get(protocol.slug);
    if (prior) {
      duplicates++;
      if (key === prior.key) continue;
      conflicts.add(protocol.slug);
      const priority = status(protocol) - status(prior.protocol) || protocol.tvl_usd - prior.protocol.tvl_usd;
      if (priority < 0 || (priority === 0 && key > prior.key)) continue;
    }
    bySlug.set(protocol.slug, { protocol, key });
  }
  return { bySlug, duplicates, conflicts: conflicts.size };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid];
  const lower = sorted[mid - 1];
  const upper = sorted[mid];
  const sum = lower + upper;
  return Number.isFinite(sum) ? sum / 2 : lower / 2 + upper / 2;
}

function peerRatios(protocols: Protocol[]) {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const protocol of protocols) {
    const { category, mcap_usd, tvl_usd } = protocol;
    if (!isTokenized(protocol) || !positive(mcap_usd) || !positive(tvl_usd)) continue;
    const ratio = mcap_usd / tvl_usd;
    if (!positive(ratio)) continue;
    if (category !== null) {
      const ratios = ratiosByCategory.get(category) ?? [];
      ratios.push(ratio);
      ratiosByCategory.set(category, ratios);
    }
    all.push(ratio);
  }
  return {
    global: all.length ? { multiple: median(all), count: all.length, source: 'global' }
      : { multiple: 1, count: 0, source: 'default' },
    categories: new Map([...ratiosByCategory].map(([category, ratios]) => [
      category, { multiple: median(ratios), count: ratios.length, source: 'category' },
    ])),
  };
}

function selectProtocols(snapshot: Snapshot) {
  const bySlug = new Map(snapshot.protocols.map((protocol) => [protocol.slug, protocol]));
  const watchlist = new Set(snapshot.watchlist);
  const eligible = (p: Protocol) => isPreToken(p) && p.mcap_usd === null
    && p.category?.toUpperCase() !== 'CEX' && !versionSuffix.test(p.name);
  const watched = [...watchlist].map((slug) => bySlug.get(slug))
    .filter((protocol) => protocol !== undefined && eligible(protocol))
    .slice(0, BOARD_SIZE);
  const early = snapshot.protocols
    .filter((p) => !watchlist.has(p.slug) && p.tvl_usd < snapshot.floor_usd && eligible(p));
  return { watched, early };
}

// Each template identifies a product to inspect, its costs and what to review afterward.
const lending = ['asset supply', 'network fees and variable supply rates', 'accrued interest and withdrawal liquidity'];
const vault = ['vault deposits', 'network and management fees', 'share value and the redemption queue'];
const staking = ['staking', 'network fees, slashing and the unstaking delay', 'rewards and unbonding terms'];
const derivatives = ['derivatives', 'trading fees, funding and margin losses', 'funding and liquidation rules'];
const btc = ['BTC representation minting', 'mint, redemption and network fees', 'the peg and redemption terms'];
const templates = new Map<string, string[]>([
  ['Anchor BTC', btc],
  ['Decentralized BTC', btc],
  ['Basis Trading', ['basis trades', 'execution fees, funding and margin requirements', 'the spot and hedge legs']],
  ['CDP', ['collateralized debt', 'network fees, borrowing interest and liquidation exposure', 'the collateral ratio and repayment cost']],
  ['CeDeFi', vault],
  ['Chain', ['wallet transfers', 'transfer fees and destination gas', 'the destination balance and return route']],
  ['Collateral Markets', lending],
  ['Crypto Card Issuer', ['card top-ups', 'top-up and currency conversion fees', 'settled charges and the remaining balance']],
  ['Derivatives', derivatives],
  ['Interest Rate Derivatives', derivatives],
  ['Dexs', ['swaps', 'network fees, pool fees and slippage', 'the quote and execution price']],
  ['Dual-Token Stablecoin', ['stablecoin minting', 'mint fees and peg exposure', 'the peg and redemption quote']],
  ['Farm', ['liquidity share staking', 'network fees and underlying pool exposure', 'incentive and unstaking terms']],
  ['Governance Incentives', ['governance incentives', 'network fees and lock periods', 'voting deadlines and eligibility']],
  ['Indexes', ['index shares', 'network fees, spread and management fees', 'index composition and redemption terms']],
  ['Insurance', ['coverage quotes', 'the premium and deductible', 'exclusions and claims deadlines']],
  ['Lending', lending],
  ['Uncollateralized Lending', lending],
  ['Leveraged Farming', ['leveraged liquidity positions', 'borrowing costs, network fees and liquidation exposure', 'borrow rates and liquidation rules']],
  ['Liquidity Manager', ['managed pool liquidity', 'network fees, management fees and pool exposure', 'the active price range and fee terms']],
  ['Onchain Capital Allocator', vault],
  ['Risk Curators', vault],
  ['Yield', vault],
  ['Yield Aggregator', vault],
  ['Payments', ['payments', 'network and processing fees', 'settlement and recipient receipt']],
  ['Prediction Market', ['outcome positions', 'trading fees and potential loss of stake', 'resolution rules and exit terms']],
  ['RWA', ['asset offerings', 'subscription fees, minimums and redemption restrictions', 'asset statements and redemption windows']],
  ['Restaking', staking],
  ['Staking Pool', staking],
  ['Stablecoin Wrapper', ['stablecoin wrapping', 'network fees and unwrap charges', 'the unwrap rate and reserves']],
]);

function farmSteps(protocol: Protocol): string[] {
  const [product, costs, review] = templates.get(protocol.category ?? '') ?? [
    'supported products', 'execution fees and network gas', 'receipts and exit conditions',
  ];
  return [
    `Check ${protocol.name}'s official documentation for ${product} and confirm the supported networks and assets.`,
    'Confirm the current eligibility rules, minimums, and exit or withdrawal conditions.',
    `Review a quote or simulation if the protocol provides one. Check ${costs}.`,
    `Record the documents and date you checked. Review ${review} before deciding whether to proceed.`,
  ];
}

function score(protocol: Protocol, asOf: number, peers: { multiple: number; count: number; source: string }) {
  const { growth_floor, growth_cap, maturity_days, maturity_floor, maturity_range, unknown_age_days } = adjustments;
  const growthPct = Math.max(growth_floor, Math.min(growth_cap, finiteOrZero(protocol.change_7d)));
  const growth = 1 + growthPct / 200;
  const listedAt = Date.parse(protocol.listed_at ?? '');
  const listedDays = Number.isNaN(listedAt)
    ? unknown_age_days
    : Math.max(0, Math.floor((asOf - listedAt) / DAY_MS));
  const maturity = maturity_floor + maturity_range * Math.min(listedDays, maturity_days) / maturity_days;
  const baseValue = protocol.tvl_usd * peers.multiple;
  const impliedValue = Math.round(Number.isFinite(baseValue * growth)
    ? baseValue * growth * maturity
    : protocol.tvl_usd * (peers.multiple * (growth * maturity)));
  const available = Number.isFinite(impliedValue);
  return {
    ...protocol,
    token_status: 'pre-token' as const,
    age_days: listedDays,
    implied_value_usd: available ? Math.max(1, impliedValue) : null,
    model: {
      base_multiple: peers.multiple,
      peer_count: peers.count,
      peer_source: peers.source,
      valuation_status: available ? 'estimated' : 'overflow',
      growth_pct: growthPct,
      growth_multiplier: growth,
      maturity_multiplier: maturity,
      age_days: listedDays,
    },
  };
}

export function buildRadar(input: unknown) {
  const { snapshot, rejected, inputCount } = normalizeSnapshot(input);
  const { bySlug, duplicates, conflicts } = canonicalProtocols(snapshot.protocols);
  const protocols = [...bySlug.values()].map(({ protocol }) => protocol);
  const ratios = peerRatios(protocols);
  const asOf = Date.parse(snapshot.as_of);
  const { watched, early } = selectProtocols({ ...snapshot, protocols });
  const estimate = (p: Protocol) => score(p, asOf,
    (p.category === null ? undefined : ratios.categories.get(p.category)) ?? ratios.global);
  const byEstimate = (a: ReturnType<typeof score>, b: ReturnType<typeof score>) =>
    (b.implied_value_usd ?? 0) - (a.implied_value_usd ?? 0) || compareTvl(a, b);
  const earlyRanked = early.map(estimate).sort(byEstimate).slice(0, BOARD_SIZE - watched.length);
  const board = [...watched.map(estimate), ...earlyRanked]
    .sort(byEstimate)
    .map((row, index) => ({
      ...row,
      farm_plan_status: 'general_guidance' as const,
      farm_steps: farmSteps(row),
      rank: index + 1,
    }));
  const live = protocols
    .filter((p) => isTokenized(p) && p.category?.toUpperCase() !== 'CEX')
    .sort((a, b) => finiteOrZero(b.mcap_usd) - finiteOrZero(a.mcap_usd) || compareTvl(a, b))
    .slice(0, 24);
  const radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: { base_multiple: ratios.global.multiple, ...adjustments },
    model_version: 'category-peer-median',
    watchlist_size: watched.length,
    board_size: board.length,
    early_size: earlyRanked.length,
    target_size: BOARD_SIZE,
    board_status: board.length < BOARD_SIZE ? 'short' : 'complete',
    live_size: live.length,
    rows: board.map((row) => ({
      ...row,
      growth_multiplier: row.model.growth_multiplier,
      maturity_multiplier: row.model.maturity_multiplier,
    })),
    live,
  };
  return { board, radar, diagnostics: { rejected, inputCount, duplicates, conflicts } };
}
