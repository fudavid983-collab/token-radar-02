'use strict';

const data = window.RADAR;
const app = document.querySelector('#app');
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const compactMoney = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
const factor = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });
const collator = new Intl.Collator('en-US', { sensitivity: 'base', numeric: true });
let boardHash = '#/';

function node(tag, content, attributes = {}) {
  const element = document.createElement(tag);
  Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
  element.append(...(Array.isArray(content) ? content : [content]));
  return element;
}

function percent(value) {
  return value == null ? 'Unavailable' : `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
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
  const meter = node('meter', [], { min: 0, max: maximum, value: row.implied_value_usd, 'aria-hidden': 'true' });
  const value = node('span', [meter, compactMoney.format(row.implied_value_usd)], { class: 'value', title: money.format(row.implied_value_usd) });
  return node('tr', [
    node('td', String(row.rank), { class: 'rank' }),
    node('td', node('a', row.name, { class: 'protocol', href: '#/protocol/' + encodeURIComponent(row.slug) })),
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
  app.querySelector('#floor').textContent =
    `Watchlist floor ${money.format(data.floor_usd)} TVL · ${data.watchlist_size} watchlist protocols and ${data.early_size} below the floor.`;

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
  let sortKey = 'rank';
  let direction = 1;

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

  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('input', () => {
    const filters = new URLSearchParams();
    for (const field of fields) if (field.value) filters.set(field.name, field.value);
    boardHash = filters.size ? '#/?' + filters : '#/';
    history.replaceState(null, '', boardHash);
    updateRows();
  });
  for (const button of buttons) {
    button.addEventListener('click', () => {
      const key = button.dataset.sort;
      direction = sortKey === key ? -direction : (['tvl_usd', 'change_7d', 'implied_value_usd'].includes(key) ? -1 : 1);
      sortKey = key;
      updateRows();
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
  const intro = node('section', [
    node('h1', row.name),
    node('p', `Rank ${row.rank} of ${data.rows.length} · ${category(row)}`),
  ], { class: 'intro' });
  const valuation = node('section', [
    node('div', [node('h2', 'Implied value'), node('strong', money.format(row.implied_value_usd), { class: 'estimate' })], { class: 'valuation' }),
    node('p', 'TVL × peer ratio × growth factor × maturity factor', { class: 'muted formula' }),
    stats([
      ['TVL', money.format(row.tvl_usd)],
      ['Peer ratio', factor.format(model.base_multiple) + '×'],
      ['Growth factor', factor.format(model.growth_multiplier) + '×'],
      ['Maturity factor', factor.format(model.maturity_multiplier) + '×'],
    ], 'factors'),
  ], { class: 'panel' });
  const protocolStats = node('section', [
    node('h2', 'Protocol stats'),
    stats([
      ['7d TVL change', percent(row.change_7d)],
      ['Listing age', row.listed_at ? `${row.age_days} days` : `${row.age_days} days (model default)`],
      ['Chains', chainLabel(row)],
    ], 'stats'),
  ], { class: 'panel' });
  const steps = node('section', [
    node('h2', 'Farm plan'),
    node('ol', row.farm_steps.map((step) => node('li', step)), { class: 'steps' }),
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
      const slug = decodeURIComponent(hash.slice('#/protocol/'.length));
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
