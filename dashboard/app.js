'use strict';

const data = readBoard(window.RADAR);
const app = document.querySelector('#app');
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const compactMoney = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
const factor = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });
const collator = new Intl.Collator('en-US', { sensitivity: 'base', numeric: true });
let boardHash = '#/';

function readBoard(raw) {
  if (!Array.isArray(raw?.rows) || typeof raw.as_of !== 'string' || !Number.isFinite(Date.parse(raw.as_of))
      || !Number.isFinite(raw.floor_usd)) return null;
  const seen = new Set();
  const rows = [];
  for (const row of raw.rows) {
    if (typeof row?.slug !== 'string' || !row.slug || !row.slug.isWellFormed() || seen.has(row.slug)
        || typeof row.name !== 'string' || !Number.isInteger(row.rank) || row.rank < 1
        || !Number.isFinite(row.tvl_usd) || row.tvl_usd <= 0) continue;
    seen.add(row.slug);
    rows.push({
      ...row,
      category: typeof row.category === 'string' ? row.category : null,
      chains: Array.isArray(row.chains) ? row.chains.filter((chain) => typeof chain === 'string') : [],
      change_7d: Number.isFinite(row.change_7d) ? row.change_7d : null,
      implied_value_usd: Number.isFinite(row.implied_value_usd) ? row.implied_value_usd : null,
      model: row.model ?? {},
      farm_steps: Array.isArray(row.farm_steps) ? row.farm_steps.filter((step) => typeof step === 'string') : [],
    });
  }
  if (!rows.length && raw.rows.length) return null;
  return { ...raw, rows, skippedRows: raw.rows.length - rows.length };
}

function node(tag, content, attributes = {}) {
  const element = document.createElement(tag);
  Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
  element.append(...(Array.isArray(content) ? content : [content]));
  return element;
}

function percent(value) {
  return Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toFixed(2)}%` : 'Unavailable';
}

function category(row) {
  return row.category ?? 'Uncategorized';
}

function chainLabel(row) {
  return row.chains.join(', ') || 'Unavailable';
}

function choices(select, values, format = String) {
  for (const value of values) select.add(new Option(format(value), String(value)));
}

function compare(a, b, direction) {
  if (a == null || b == null) return Number(a == null) - Number(b == null);
  return direction * (typeof a === 'number' ? a - b : collator.compare(a, b));
}

function boardRow(row, maximum) {
  const chain = node('span', node('span', chainLabel(row), { class: 'chain-names' }), { class: 'chain-list', title: chainLabel(row) });
  const value = Number.isFinite(row.implied_value_usd) ? node('span', [
    node('meter', [], { min: 0, max: maximum, value: row.implied_value_usd, 'aria-hidden': 'true' }),
    compactMoney.format(row.implied_value_usd),
  ], { class: 'value', title: money.format(row.implied_value_usd) }) : 'Unavailable';
  return node('tr', [
    node('td', String(row.rank), { class: 'rank' }),
    node('td', node('a', row.name, { class: 'protocol', href: '#/protocol/' + encodeURIComponent(row.slug) + boardHash.slice(2) })),
    node('td', category(row)),
    node('td', chain, { class: 'muted' }),
    node('td', compactMoney.format(row.tvl_usd), { class: 'numeric', title: money.format(row.tvl_usd) }),
    node('td', percent(row.change_7d), { class: 'numeric' }),
    node('td', value, { class: 'numeric' }),
  ], { class: row.rank <= 3 ? 'leading' : '' });
}

function renderBoard(query) {
  const template = document.querySelector('#board-view');
  app.replaceChildren(template.content.cloneNode(true));
  const coverage = data.board_status === 'short' && Number.isInteger(data.target_size)
    ? `Only ${data.rows.length} of ${data.target_size} slots filled. ` : '';
  const summary = Number.isInteger(data.watchlist_size) && Number.isInteger(data.early_size)
    ? `${data.watchlist_size} watchlist protocols and ${data.early_size} other protocols below ${money.format(data.floor_usd)} TVL.`
    : `TVL floor ${money.format(data.floor_usd)}.`;
  app.querySelector('#floor').textContent = coverage + summary;
  if (data.skippedRows) app.querySelector('.intro').append(node('p', `Skipped ${data.skippedRows} invalid protocol rows.`));

  const form = app.querySelector('form');
  const fields = [...form.elements];
  const { q, category: categorySelect, chain, minTvl } = form.elements;
  const sortedOptions = (values) => [...new Set(values)].sort(collator.compare);
  choices(categorySelect, sortedOptions(data.rows.map(category)));
  choices(chain, sortedOptions(data.rows.flatMap((row) => row.chains)));
  choices(minTvl, [...new Set([1e6, 10e6, data.floor_usd, 100e6, 1e9])].sort((a, b) => a - b), compactMoney.format);
  const params = new URLSearchParams(query);
  for (const field of fields) field.value = params.get(field.name) || '';
  for (const field of fields) if (field.selectedIndex === -1) field.value = '';

  const buttons = [...app.querySelectorAll('[data-sort]')];
  const tbody = app.querySelector('tbody');
  const count = app.querySelector('#count');
  const empty = app.querySelector('#empty');
  const searchable = data.rows.map((row) => ({
    row,
    text: [row.name, row.slug, category(row), ...row.chains].join(' ').toLowerCase(),
  }));
  const requestedSort = params.get('sort');
  let sortKey = buttons.some((button) => button.dataset.sort === requestedSort) ? requestedSort : 'rank';
  let direction = sortKey === requestedSort && params.get('dir') === 'desc' ? -1 : 1;
  if (!data.rows.length) empty.textContent = 'No eligible protocols in this snapshot.';

  function updateRows() {
    const term = q.value.trim().toLowerCase();
    const rows = searchable
      .filter(({ row, text }) => text.includes(term)
        && (!categorySelect.value || category(row) === categorySelect.value)
        && (!chain.value || row.chains.includes(chain.value))
        && row.tvl_usd >= Number(minTvl.value))
      .map(({ row }) => row);
    const sortValue = (row) => {
      if (sortKey === 'category') return category(row);
      if (sortKey === 'chains') return chainLabel(row);
      return row[sortKey];
    };
    rows.sort((a, b) => compare(sortValue(a), sortValue(b), direction) || a.rank - b.rank);
    const maximum = rows.reduce((max, row) => Math.max(max, row.implied_value_usd), 1);
    tbody.replaceChildren(...rows.map((row) => boardRow(row, maximum)));
    count.textContent = `Showing ${rows.length} of ${data.rows.length} protocols`;
    empty.hidden = rows.length > 0;
    for (const button of buttons) {
      const header = button.parentElement;
      if (button.dataset.sort === sortKey) header.setAttribute('aria-sort', direction === 1 ? 'ascending' : 'descending');
      else header.removeAttribute('aria-sort');
    }
  }

  function saveBoardState() {
    const state = new URLSearchParams();
    for (const field of fields) if (field.value) state.set(field.name, field.value);
    if (sortKey !== 'rank' || direction !== 1) {
      state.set('sort', sortKey);
      state.set('dir', direction === -1 ? 'desc' : 'asc');
    }
    boardHash = state.size ? '#/?' + state : '#/';
    history.replaceState(null, '', boardHash);
    updateRows();
  }

  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('input', saveBoardState);
  for (const button of buttons) {
    button.addEventListener('click', () => {
      const key = button.dataset.sort;
      direction = sortKey === key ? -direction : (['tvl_usd', 'change_7d', 'implied_value_usd'].includes(key) ? -1 : 1);
      sortKey = key;
      saveBoardState();
    });
  }
  updateRows();
}

function stats(entries, className) {
  const cells = entries.map(([label, value]) => node('div', [node('dt', label), node('dd', value)], { class: 'stat' }));
  return node('dl', cells, { class: className });
}

function renderDetail(row) {
  const model = row.model;
  const peerSources = { category: 'Category median', global: 'Global median', default: 'Default multiple' };
  const estimate = row.implied_value_usd === null
    ? (row.model.valuation_status === 'overflow' ? 'Unavailable (outside numeric range)' : 'Unavailable')
    : money.format(row.implied_value_usd);
  const multiple = (value) => Number.isFinite(value) ? factor.format(value) + '×' : 'Unavailable';
  const intro = node('section', [
    node('h1', row.name),
    node('p', `Rank ${row.rank} of ${data.rows.length} · ${category(row)}`),
  ], { class: 'intro' });
  const valuation = node('section', [
    node('div', [node('h2', 'Implied value'), node('strong', estimate, { class: 'estimate' })], { class: 'valuation' }),
    node('p', 'TVL × peer ratio × growth factor × maturity factor', { class: 'muted formula' }),
    stats([
      ['TVL', money.format(row.tvl_usd)],
      ['Peer ratio', multiple(model.base_multiple)],
      ['Peer source', Object.hasOwn(peerSources, model.peer_source) ? peerSources[model.peer_source] : 'Unavailable'],
      ['Peer samples', Number.isInteger(model.peer_count) ? String(model.peer_count) : 'Unavailable'],
      ['Growth factor', multiple(model.growth_multiplier)],
      ['Maturity factor', multiple(model.maturity_multiplier)],
    ], 'factors'),
  ], { class: 'panel' });
  const protocolStats = node('section', [
    node('h2', 'Protocol stats'),
    stats([
      ['7d TVL change', percent(row.change_7d)],
      ['Listing age', Number.isFinite(row.age_days) ? `${row.age_days} days${row.listed_at ? '' : ' (model default)'}` : 'Unavailable'],
      ['Chains', chainLabel(row)],
    ], 'stats'),
  ], { class: 'panel' });
  const steps = node('section', [
    node('h2', row.farm_plan_status === 'general_guidance' ? 'General trial checklist' : 'Farm plan'),
    row.farm_steps.length ? node('p', 'Route verification is unavailable for this protocol.', { class: 'muted' }) : '',
    row.farm_steps.length ? node('ol', row.farm_steps.map((step) => node('li', step)), { class: 'steps' })
      : node('p', 'Farm plan unavailable.'),
  ], { class: 'panel' });
  app.replaceChildren(node('article', [
    node('a', '← Back to board', { href: boardHash }),
    intro, valuation, protocolStats, steps,
  ], { class: 'detail' }));
}

function route() {
  const hash = location.hash || '#/';
  let row;
  if (hash.startsWith('#/protocol/')) {
    try {
      const [encodedSlug, query] = hash.slice('#/protocol/'.length).split('?', 2);
      if (query !== undefined) boardHash = query ? '#/?' + query : '#/';
      const slug = decodeURIComponent(encodedSlug);
      row = data.rows.find((item) => item.slug === slug);
    } catch (error) {
      if (!(error instanceof URIError)) throw error;
    }
    if (row) renderDetail(row);
    else app.replaceChildren(node('h1', 'Protocol not found'), node('a', 'Back to board', { href: boardHash }));
  } else {
    boardHash = hash.startsWith('#/?') ? hash : '#/';
    renderBoard(boardHash.slice(2));
  }
  document.title = row ? row.name + ' · Token Radar' : 'Token Radar';
  window.scrollTo(0, 0);
}

if (data) {
  document.querySelector('#snapshot').textContent = 'Snapshot ' + data.as_of.slice(0, 10);
  window.addEventListener('hashchange', route);
  route();
} else {
  app.replaceChildren(node('h1', 'Board data unavailable'), node('p', 'Open the generated dashboard with its data.js file.'));
}
