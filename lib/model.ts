import { createHash } from 'node:crypto';

interface Protocol {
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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export const BOARD_SIZE = 200;
const DAY_MS = 86_400_000;
const excludedCategories = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const versionSuffix = /\s(?:v\d+(?:\.\d+)*|\d+(?:\.\d+)+)$/i;
const excludedWord = /\b(?:wrapped|staked|staking)\b/i;
const exchangePrefix = /^(?:Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/i;
const adjustments = {
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

function compareSlug(a: Protocol, b: Protocol): number {
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

function compareTvl(a: Protocol, b: Protocol): number {
  return b.tvl_usd - a.tvl_usd || compareSlug(a, b);
}

function isPreToken(protocol: Protocol): boolean {
  return protocol.gecko_id === null && protocol.symbol === null;
}

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function peerRatios(protocols: Protocol[]) {
  const ratiosByCategory = new Map<Protocol['category'], number[]>();
  const all: number[] = [];
  for (const { category, mcap_usd, tvl_usd } of protocols) {
    if (mcap_usd === null || tvl_usd <= 0) continue;
    const ratio = mcap_usd / tvl_usd;
    const ratios = ratiosByCategory.get(category) ?? [];
    ratios.push(ratio);
    ratiosByCategory.set(category, ratios);
    all.push(ratio);
  }
  if (all.length === 0) throw new Error('Snapshot contains no tokenized protocols with positive TVL');
  return {
    global: median(all),
    categories: new Map([...ratiosByCategory].map(([category, ratios]) => [category, median(ratios)])),
  };
}

function selectProtocols(snapshot: Snapshot) {
  const bySlug = new Map(snapshot.protocols.map((protocol) => [protocol.slug, protocol]));
  const watchlist = new Set(snapshot.watchlist);
  const watched = [...watchlist].map((slug) => {
    const protocol = bySlug.get(slug);
    if (!protocol) throw new Error(`Watchlist slug is missing from the snapshot: ${slug}`);
    return protocol;
  });
  const early = [...bySlug.values()]
    .filter((p) => !watchlist.has(p.slug) && p.tvl_usd < snapshot.floor_usd && isPreToken(p)
      && !excludedCategories.has(p.category ?? '') && !versionSuffix.test(p.name)
      && !excludedWord.test(p.name) && !exchangePrefix.test(p.name))
    .sort(compareTvl)
    .slice(0, BOARD_SIZE - watched.length);
  return [...watched, ...early];
}

// Each template pairs the opening transaction with a category-specific cost and follow-up.
const lending = ['Supply eligible assets worth', 'network fees and variable supply rates', 'check accrued interest and the withdrawal liquidity for'];
const vault = ['Deposit eligible assets worth', 'network fees and any vault management fees', 'check share value and the redemption queue for'];
const staking = ['Stake supported assets worth', 'network fees, slashing exposure and any unstaking delay', 'check rewards and the unbonding terms for'];
const derivatives = ['Open a small hedge sized at', 'trading fees, funding and possible margin losses', 'check funding and liquidation distance for'];
const btc = ['Mint the BTC representation with supported collateral worth', 'mint and redemption fees plus network fees', 'check the peg and redemption terms for'];
const templates = new Map<string, string[]>([
  ['Anchor BTC', btc],
  ['Decentralized BTC', btc],
  ['Basis Trading', ['Open a delta-neutral basis position sized at', 'execution fees, funding changes and margin requirements', 'check the spot and hedge legs for']],
  ['CDP', ['Open a collateralized debt position with collateral worth', 'network fees, borrowing interest and liquidation exposure', 'check the collateral ratio and repayment cost for']],
  ['CeDeFi', vault],
  ['Chain', ['Fund a wallet using a supported transfer route with', 'transfer fees and destination gas', 'check the balance and the return route for']],
  ['Collateral Markets', lending],
  ['Crypto Card Issuer', ['Load a supported card balance with', 'top-up fees and possible currency conversion charges', 'check settled charges and the remaining balance from']],
  ['Derivatives', derivatives],
  ['Interest Rate Derivatives', ['Open a small interest rate hedge sized at', 'execution fees and rate exposure', 'check the fixed and floating legs of']],
  ['Dexs', ['Swap in a liquid pair using', 'network fees, pool fees and slippage', 'compare a fresh swap quote against the execution price for']],
  ['Dual-Token Stablecoin', ['Mint the stable asset with eligible collateral worth', 'mint fees and peg exposure', 'check the peg and redemption quote for']],
  ['Farm', ['Stake eligible liquidity shares worth', 'network fees and underlying pool exposure', 'check accrued incentives and unstaking terms for']],
  ['Governance Incentives', ['Allocate voting power backed by a position worth', 'network fees and any vote-lock period', 'check the next voting deadline and incentives for']],
  ['Indexes', ['Buy index shares worth', 'network fees, spread and any management fees', 'check the index composition and redemption quote for']],
  ['Insurance', ['Request a quote for cover worth', 'policy premium and deductible', 'review exclusions and the claims window for']],
  ['Lending', lending],
  ['Uncollateralized Lending', lending],
  ['Leveraged Farming', ['Open a low-leverage farm position with collateral worth', 'borrowing costs, network fees and liquidation exposure', 'check borrow rates and liquidation distance for']],
  ['Liquidity Manager', ['Provide managed pool liquidity worth', 'network fees, management fees and pool price exposure', 'check the active price range and accrued fees for']],
  ['Onchain Capital Allocator', vault],
  ['Risk Curators', vault],
  ['Yield', vault],
  ['Yield Aggregator', vault],
  ['Payments', ['Send a test payment of', 'network and payment processing fees', 'check settlement and recipient receipt for']],
  ['Prediction Market', ['Buy a small outcome position for', 'trading fees and possible loss of the stake', 'check the resolution rules and exit quote for']],
  ['RWA', ['Subscribe to an eligible asset offering with', 'subscription fees, minimums and redemption restrictions', 'check the asset statement and redemption window for']],
  ['Restaking', staking],
  ['Staking Pool', staking],
  ['Stablecoin Wrapper', ['Wrap supported stablecoins worth', 'network fees and any unwrap charge', 'check the unwrap rate and reserves for']],
]);

function farmSteps(protocol: Protocol): string[] {
  const { name, category, chains, slug } = protocol;
  const hash = createHash('sha256').update(slug).digest();
  const amount = 25 + 5 * (hash[0] % 36);
  const interval = 2 + hash[1] % 9;
  const reviewDay = 14 + hash[2] % 29;
  const chain = chains[0] ?? 'a supported network';
  const place = `${name} on ${chain}`;
  const [open, cost, review] = templates.get(category ?? '') ?? [
    'Preview a supported transaction sized at', 'quoted execution fees and network gas', 'check the activity receipt for',
  ];
  return [
    `Before using ${place}, verify the ${category ?? 'protocol'} product and preview a $${amount} transaction once. Reviewing the quote costs no gas.`,
    `${open} $${amount} through ${place} in one session if the product minimum allows it. Budget for ${cost}.`,
    `Every ${interval} days, ${review} your $${amount} allocation at ${place}. Reading the position or quote costs no gas.`,
    `On day ${reviewDay}, record the outcome of the $${amount} trial under ${slug} and review any exit or settlement at ${place}. Allow for exit fees and gas if a transaction is needed.`,
  ];
}

function score(protocol: Protocol, asOf: number, ratio: number) {
  const { growth_floor, growth_cap, maturity_days, maturity_floor, maturity_range, unknown_age_days } = adjustments;
  const growthPct = Math.max(growth_floor, Math.min(growth_cap, protocol.change_7d ?? 0));
  const growth = 1 + growthPct / 200;
  const listedDays = protocol.listed_at === null
    ? unknown_age_days
    : Math.floor((asOf - Date.parse(protocol.listed_at)) / DAY_MS);
  const maturity = maturity_floor + maturity_range * Math.min(listedDays, maturity_days) / maturity_days;
  return {
    ...protocol,
    token_status: 'pre-token' as const,
    age_days: listedDays,
    implied_value_usd: Math.max(1, Math.round(protocol.tvl_usd * ratio * growth * maturity)),
    model: {
      base_multiple: ratio,
      growth_pct: growthPct,
      growth_multiplier: growth,
      maturity_multiplier: maturity,
      age_days: listedDays,
    },
    farm_steps: farmSteps(protocol),
  };
}

export function buildRadar(snapshot: Snapshot) {
  const ratios = peerRatios(snapshot.protocols);
  const asOf = Date.parse(snapshot.as_of);
  const board = selectProtocols(snapshot)
    .map((p) => score(p, asOf, ratios.categories.get(p.category) ?? ratios.global))
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || compareTvl(a, b))
    .map((row, index) => ({ rank: index + 1, ...row }));
  const live = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || compareTvl(a, b))
    .slice(0, 24);
  const radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: { base_multiple: ratios.global, ...adjustments },
    model_version: 'category-peer-median',
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.length - snapshot.watchlist.length,
    live_size: live.length,
    rows: board.map((row) => ({
      ...row,
      growth_multiplier: row.model.growth_multiplier,
      maturity_multiplier: row.model.maturity_multiplier,
    })),
    live,
  };
  return { board, radar };
}
