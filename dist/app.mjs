import { cacheWindow, compileDiagram, connectionKey, focusOperation, projectTraffic, simulate, stateLabels, worst } from './simulation.mjs';
import { setupEditor } from './editor.mjs';

const byId = id => document.getElementById(id);
const faultForm = byId('fault-form');
const operationFilter = byId('operation-filter');
const journeyFilter = byId('journey-filter');
const trafficDeltasButton = byId('traffic-deltas-only');
const trafficAllButton = byId('traffic-all');
const clearOperationFilter = byId('clear-operation-filter');
const clearCondition = byId('clear-condition');
const graph = byId('graph');
const canvas = byId('connections');
const overlay = byId('connection-highlight');
const tooltip = byId('connection-tooltip');
let connectionPaths = [];
let connectionDetails;
const nodes = new Map();
const faults = new Map();
const msLabel = value => `${Math.round(value * 10) / 10} ms`;
let diagram;
let scope;
let baseline;
let result;
let traffic;
let trafficIncreases;
let showDeltasOnly = true;
let selected;
let warm = true;
let presetIndex = -1;
let sourceModel;
let sourceFilename = 'diagram.json';
let elapsedSeconds = 0;
const storageKey = 'api-dependency-simulator.diagram.v1';
const cacheLabels = { fresh: 'Fresh', stale: 'Stale', expired: 'Expired', cold: 'Cold', offline: 'Offline' };
const cacheDescriptions = {
  fresh: 'Cache available',
  hit: 'Cache hit',
  stale: 'Cache stale',
  staleHit: 'Stale cache hit',
  expired: 'Cache expired',
  cold: 'Cache cold',
  offline: 'Local cache unavailable while service is down'
};
const timeLabel = value => value >= 60 ? `${Math.floor(value / 60).toLocaleString()}m${value % 60 ? ` ${value % 60}s` : ''}` : `${value}s`;

function element(tag, content, className) {
  const item = document.createElement(tag);
  if (content !== undefined) item.textContent = content;
  if (className) item.className = className;
  return item;
}

function flag(status) {
  const badge = element('span', stateLabels[status], 'badge');
  badge.dataset.state = status;
  return badge;
}

function buildGraph() {
  const count = scope.layers.size;
  graph.style.setProperty('--columns', count);
  graph.style.setProperty('--graph-width', `${count * 170 + (count - 1) * 50 + 48}px`);
  const rows = [...new Set([...scope.nodes.values()].map(node => node.row))].sort((a, b) => a - b);
  // Keep one empty row between numbered groups even when the source uses a wide gap.
  const gridRows = new Map();
  let previous = 0;
  let row = 1;
  for (const current of rows) {
    row += current - previous > 1 ? 2 : 1;
    gridRows.set(current, row);
    previous = current;
  }
  graph.style.setProperty('--rows', row - 1);
  nodes.clear();
  const columns = [];
  for (const layer of scope.layers.values()) {
    const column = element('section', undefined, 'layer');
    column.append(element('h3', layer.label));
    for (const node of scope.nodes.values()) {
      if (node.layer !== layer.id) continue;
      const button = element('button', undefined, 'node');
      button.type = 'button';
      button.style.gridRow = gridRows.get(node.row);
      const title = element('span', undefined, 'node-title');
      const cache = element('span', undefined, 'node-cache');
      cache.hidden = true;
      const icon = element('i', undefined, 'cache-icon');
      icon.setAttribute('aria-hidden', 'true');
      const cacheText = element('span', undefined, 'sr-only');
      cache.append(icon, cacheText);
      const trafficBadge = element('span', undefined, 'node-traffic');
      trafficBadge.hidden = true;
      trafficBadge.dataset.nodeId = node.id;
      const trendIcon = element('span', '↗');
      trendIcon.setAttribute('aria-hidden', 'true');
      const trafficText = element('span', undefined, 'sr-only');
      trafficBadge.append(trendIcon, trafficText);
      const indicators = element('span', undefined, 'node-indicators');
      indicators.append(cache, trafficBadge);
      title.append(element('strong', node.label), indicators);
      button.append(title);
      if (node.detail) button.append(element('small', node.detail));
      const state = element('span', undefined, 'node-state');
      button.append(state);
      button.addEventListener('click', () => select(node.id));
      nodes.set(node.id, { button, state, cache, cacheText, trafficBadge, trafficText });
      column.append(button);
    }
    columns.push(column);
  }
  byId('layers').replaceChildren(...columns);
  byId('graph-count').textContent = `${nodes.size} nodes · ${scope.links.size} connections`;
}

function connectionGeometry(start, end, bounds) {
  const horizontal = Math.abs(start.left - end.left) > 2;
  const direction = (horizontal ? end.left - start.left : end.top - start.top) > 0 ? 1 : -1;
  const x1 = (horizontal ? (direction === 1 ? start.right : start.left) : start.left + start.width / 2) - bounds.left;
  const y1 = (horizontal ? start.top + start.height / 2 : (direction === 1 ? start.bottom : start.top)) - bounds.top;
  const x2 = (horizontal ? (direction === 1 ? end.left : end.right) : end.left + end.width / 2) - bounds.left;
  const y2 = (horizontal ? end.top + end.height / 2 : (direction === 1 ? end.top : end.bottom)) - bounds.top;
  const dx = horizontal ? direction : 0;
  const dy = horizontal ? 0 : direction;
  const tipX = x2 - 3 * dx;
  const tipY = y2 - 3 * dy;
  const path = new Path2D();
  path.moveTo(x1, y1);

  if (!horizontal && Math.abs(y2 - y1) > 48) {
    // Leave the column when other rows can sit between the endpoints.
    const h = 10 * direction;
    const side = start.right - bounds.left + 13;
    path.lineTo(x1, y1 + h / 2);
    path.quadraticCurveTo(x1, y1 + h, x1 + 10, y1 + h);
    path.lineTo(side - 10, y1 + h);
    path.quadraticCurveTo(side, y1 + h, side, y1 + 2 * h);
    path.lineTo(side, tipY - 2 * h);
    path.quadraticCurveTo(side, tipY - h, side - 10, tipY - h);
    path.lineTo(tipX + 10, tipY - h);
    path.quadraticCurveTo(tipX, tipY - h, tipX, tipY - h / 2);
  } else {
    const span = horizontal ? Math.abs(tipX - x1) : Math.abs(tipY - y1);
    const lead = Math.min(12, span / 4);
    const midX = (x1 + tipX) / 2;
    const midY = (y1 + tipY) / 2;
    path.lineTo(x1 + lead * dx, y1 + lead * dy);
    if (horizontal) path.bezierCurveTo(midX, y1, midX, tipY, tipX - lead * dx, tipY);
    else path.bezierCurveTo(x1, midY, tipX, midY, tipX, tipY - lead * dy);
  }
  path.lineTo(tipX, tipY);
  return { path, tipX, tipY, angle: Math.atan2(dy, dx) };
}

function paintConnection(ctx, link, highlighted = false) {
  const { path, tipX, tipY, angle, color, status } = link;
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = highlighted ? 4.8 : (['idle', 'healthy'].includes(status) ? 1.8 : 2.7);
  ctx.lineJoin = 'round';
  ctx.setLineDash(!highlighted && status === 'idle' ? [5, 5] : []);
  ctx.stroke(path);
  ctx.save();
  ctx.translate(tipX, tipY);
  ctx.rotate(angle);
  const length = highlighted ? 12 : 9;
  const halfWidth = highlighted ? 6 : 4;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-length, -halfWidth);
  ctx.lineTo(-length, halfWidth);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function highlightConnection(link) {
  const ctx = overlay.getContext('2d');
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  if (!link) return;
  const scale = window.devicePixelRatio || 1;
  ctx.save();
  ctx.scale(scale, scale);
  paintConnection(ctx, link, true);
  ctx.restore();
}

function drawLinks() {
  tooltip.hidden = true;
  connectionPaths = [];
  if (!result || !graph.clientWidth) return;
  const bounds = graph.getBoundingClientRect();
  const scale = window.devicePixelRatio || 1;
  overlay.width = canvas.width = Math.round(bounds.width * scale);
  overlay.height = canvas.height = Math.round(bounds.height * scale);
  const ctx = canvas.getContext('2d');
  const palette = getComputedStyle(graph);
  ctx.scale(scale, scale);
  const connections = [...scope.links.values()].sort((a, b) => {
    const weight = link => ['idle', 'healthy'].includes(result.links.get(connectionKey(link.from, link.to))) ? 0 : 1;
    return weight(a) - weight(b);
  });
  for (const { from, to } of connections) {
    const start = nodes.get(from).button.getBoundingClientRect();
    const end = nodes.get(to).button.getBoundingClientRect();
    const key = connectionKey(from, to);
    const status = result.links.get(key);
    const geometry = connectionGeometry(start, end, bounds);
    const link = { key, from, to, status, ...geometry, color: palette.getPropertyValue(`--edge-${status}`).trim() };
    paintConnection(ctx, link);
    connectionPaths.push(link);
  }
}

function describeConnections() {
  const descriptions = new Map();
  function record(operation, target) {
    if (operation.node === target.node) return;
    const key = connectionKey(operation.node, target.node);
    const details = descriptions.get(key) ?? { operations: new Map(), journeys: new Set() };
    details.operations.set(connectionKey(operation.id, target.id), `${operation.label} → ${target.label}`);
    descriptions.set(key, details);
  }

  for (const operation of scope.operations.values()) {
    for (const call of (operation.steps ?? []).flat()) record(operation, scope.operations.get(call.to));
  }
  const journeys = journeyFilter.value ? [journeyFilter.value] : diagram.journeys;
  for (const entry of journeys) {
    const reachable = new Set([entry]);
    for (const id of reachable) {
      const operation = diagram.operations.get(id);
      for (const call of (operation.steps ?? []).flat()) {
        const target = diagram.operations.get(call.to);
        const details = descriptions.get(connectionKey(operation.node, target.node));
        if (details?.operations.has(connectionKey(operation.id, target.id))) details.journeys.add(entry);
        reachable.add(target.id);
      }
    }
  }
  return descriptions;
}

function showMapTooltip(event) {
  tooltip.hidden = true;
  const bounds = graph.getBoundingClientRect();
  const x = event.clientX - bounds.left;
  const y = event.clientY - bounds.top;
  const badge = event.target.closest('.node-traffic');
  if (badge) {
    highlightConnection();
    const list = element('ul');
    for (const increase of trafficIncreases.get(badge.dataset.nodeId)) list.append(element('li', increase));
    tooltip.replaceChildren(element('strong', 'Projected traffic increase'), list);
    positionMapTooltip(x, y, bounds);
    return;
  }
  if (!connectionPaths.length) return;
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.resetTransform();
  ctx.lineWidth = 14;
  ctx.setLineDash([]);
  const link = connectionPaths.findLast(({ path }) => ctx.isPointInStroke(path, x, y));
  ctx.restore();
  highlightConnection(link);
  if (!link) return;

  const details = connectionDetails.get(link.key);
  const heading = `${scope.nodes.get(link.from).label} → ${scope.nodes.get(link.to).label}`;
  const list = element('ul');
  for (const [key, description] of details.operations) {
    const projected = projectedLabel(traffic.calls.get(key));
    const item = element('li', description);
    if (projected !== '—') item.append(element('strong', ` · ${projected} TPM`, 'projected-tpm'));
    list.append(item);
  }
  tooltip.replaceChildren(element('strong', heading), list);
  if (details.journeys.size) {
    const labels = [...details.journeys].map(id => diagram.operations.get(id).label);
    tooltip.append(element('div', `Journeys: ${labels.join(', ')}`));
  }
  positionMapTooltip(x, y, bounds);
}

function positionMapTooltip(x, y, bounds) {
  tooltip.hidden = false;
  const viewport = graph.parentElement;
  const right = Math.min(bounds.width, viewport.scrollLeft + viewport.clientWidth);
  const bottom = Math.min(bounds.height, viewport.scrollTop + viewport.clientHeight);
  const left = Math.max(viewport.scrollLeft, Math.min(x + 12, right - tooltip.offsetWidth - 8));
  const top = y + 12 + tooltip.offsetHeight > bottom ? y - tooltip.offsetHeight - 12 : y + 12;
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${Math.max(viewport.scrollTop, top)}px`;
}

function select(id) {
  selected = id;
  syncFaultForm();
  renderNodes();
  renderInspector();
}

function syncFaultForm() {
  const fault = faults.get(selected);
  faultForm.elements.mode.value = fault?.mode ?? 'healthy';
  byId('delay').value = fault?.ms ?? 300;
  showDelayField();
}

function showDelayField() {
  const hidden = faultForm.elements.mode.value !== 'delay';
  byId('delay-field').hidden = hidden;
  byId('delay').disabled = hidden;
}

function cacheIndicator(entries) {
  if (!entries?.length) return;
  const entry = entries.find(item => item.used && item.state === 'stale')
    ?? entries.find(item => item.used)
    ?? entries.find(item => item.state === 'fresh')
    ?? entries.find(item => item.state === 'stale')
    ?? entries[0];
  const state = entry.used && entry.state === 'fresh' ? 'hit' : entry.state;
  const description = entry.used && state === 'stale' ? cacheDescriptions.staleHit : cacheDescriptions[state];
  return { state, description };
}

function renderNodes() {
  for (const [id, { button, state, cache, cacheText }] of nodes) {
    const status = result.nodes.get(id);
    button.dataset.state = status;
    button.setAttribute('aria-pressed', id === selected);
    state.textContent = stateLabels[status];
    const activity = cacheIndicator(result.caches.get(id));
    cache.hidden = !activity;
    if (activity) {
      cache.dataset.cacheIndicator = activity.state;
      cache.title = activity.description;
      cacheText.textContent = activity.description;
    }
  }
}

function renderInspector() {
  const node = diagram.nodes.get(selected);
  const subtitle = node.detail ?? diagram.layers.get(node.layer).label;
  byId('selection').replaceChildren(element('h3', node.label), element('p', subtitle), flag(result.nodes.get(selected)));
  const activity = cacheIndicator(result.caches.get(selected));
  if (activity) byId('selection').append(element('p', activity.description, 'selected-cache'));
  const fault = faults.get(selected);
  clearCondition.disabled = !fault;
  byId('fault-note').textContent = fault?.mode === 'down' ? 'Active condition · Outage'
    : fault?.mode === 'delay' ? `Active condition · +${msLabel(fault.ms)}`
      : 'No condition applied to this service.';
  const list = element('ul');
  for (const operation of scope.operations.values()) {
    if (operation.node !== selected) continue;
    const instances = result.operationResults.get(operation.id) ?? [];
    const status = instances.reduce((current, entry) => worst(current, entry.status), 'idle');
    const row = element('li');
    const focus = element('button', operation.label, 'focus-operation');
    focus.type = 'button';
    focus.title = 'Filter to this operation';
    focus.disabled = operationFilter.value === operation.id;
    focus.addEventListener('click', () => {
      setFilter('operation', operation.id);
      operationFilter.focus();
    });
    const tags = element('span', undefined, 'operation-tags');
    tags.append(flag(status));
    const entries = result.operationCaches.get(operation.id) ?? [];
    for (const kind of ['network', 'local']) {
      const cache = cacheIndicator(entries.filter(entry => entry.kind === kind));
      if (!cache) continue;
      const badge = element('span', kind === 'network' ? 'Network cache' : 'Local cache', 'operation-cache');
      badge.dataset.cacheIndicator = cache.state;
      badge.title = cache.description;
      badge.append(element('span', `, ${cache.description}`, 'sr-only'));
      tags.append(badge);
    }
    const projected = projectedLabel(traffic.operations.get(operation.id));
    if (projected !== '—') {
      const volume = element('span', `${projected} TPM`, 'operation-tpm projected-tpm');
      volume.title = 'Projected TPM';
      tags.append(volume);
    }
    row.append(focus, tags);
    list.append(row);
  }
  const details = byId('operation-details');
  details.hidden = !list.childElementCount;
  details.replaceChildren(element('h4', 'Operations'), list);
}

function explain(result) {
  const operation = diagram.operations.get(result.id);
  const node = diagram.nodes.get(result.node);
  if (result.cacheHit === 'network') return `${operation.label} was served from ${result.status === 'stale' ? 'stale ' : ''}network cache.`;
  if (result.status === 'healthy') return 'Dependencies responded within their deadlines.';
  if (result.status === 'down') return `${node.label} is down.`;
  if (result.status === 'timeout' && !result.calls.length) return result.reason === 'Network cache exceeded caller deadline' ? result.reason + '.' : `${operation.label} exceeded its deadline.`;
  if (result.status === 'slow' && result.reason) return `${node.label} · ${result.reason}.`;

  const calls = result.calls.filter(call => call.status !== 'healthy');
  const mostAffected = calls.reduce((chosen, call) => {
    return !chosen || worst(chosen.status, call.status) !== chosen.status ? call : chosen;
  }, null);
  if (!mostAffected) return result.reason || stateLabels[result.status];
  const call = mostAffected;
  const label = diagram.operations.get(call.target.id).label;
  const target = diagram.nodes.get(call.to).label;
  if (call.usedCache) return `${label} used ${call.status === 'stale' ? 'stale cached data' : 'the warm cache'} from ${node.label}.`;
  const unavailable = call.cacheUnavailable === 'expired' ? ' The local cache has expired.'
    : call.cacheUnavailable === 'cold' ? ' The local cache is cold.' : '';
  if (call.status === 'down') return `${target} is down.${unavailable}`;
  if (call.status === 'timeout') return `${label} timed out after ${msLabel(call.ms)}.${unavailable}`;
  return explain(call.target);
}

const tpmFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const deltaFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const percentFormat = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' });

function projectedLabel({ projected = 0, hasUnknownTraffic } = {}) {
  if (!hasUnknownTraffic) return tpmFormat.format(projected);
  return projected > 0 ? `≥ ${tpmFormat.format(projected)}` : '—';
}

function compareTraffic(legacy, { projected = 0, hasUnknownTraffic } = {}) {
  const delta = legacy === undefined || hasUnknownTraffic ? undefined : projected - legacy;
  const change = delta === undefined || legacy === 0 ? undefined : delta / legacy;
  return { delta, change };
}

function renderTrafficIndicators() {
  trafficIncreases = new Map();
  for (const operation of scope.operations.values()) {
    const { delta, change } = compareTraffic(operation.legacyTpm, traffic.operations.get(operation.id));
    if (!(delta > 0)) continue;
    const increases = trafficIncreases.get(operation.node) ?? [];
    const percentage = change === undefined ? '' : ` (${percentFormat.format(change)})`;
    increases.push(`${operation.label} · ${deltaFormat.format(delta)} TPM${percentage}`);
    trafficIncreases.set(operation.node, increases);
  }
  for (const [id, { trafficBadge, trafficText }] of nodes) {
    const increases = trafficIncreases.get(id);
    trafficBadge.hidden = !increases;
    trafficText.textContent = increases ? `Projected traffic increase. ${increases.join('. ')}` : '';
  }
}

function renderTraffic() {
  trafficDeltasButton.setAttribute('aria-pressed', showDeltasOnly);
  trafficAllButton.setAttribute('aria-pressed', !showDeltasOnly);
  const journeyId = journeyFilter.value;
  const rows = [];
  for (const operation of scope.operations.values()) {
    const volume = traffic.operations.get(operation.id);
    const legacy = operation.legacyTpm;
    const { delta, change } = compareTraffic(legacy, volume);
    if (showDeltasOnly && delta === undefined) continue;
    const row = element('tr');
    const name = element('th');
    name.scope = 'row';
    name.append(element('span', operation.label), element('small', diagram.nodes.get(operation.node).label, 'traffic-service'));
    const values = [
      legacy === undefined ? '—' : tpmFormat.format(legacy),
      projectedLabel(volume),
      delta === undefined ? '—' : deltaFormat.format(delta)
    ];
    const percentage = element('td', change === undefined ? '—' : percentFormat.format(change), 'number');
    if (change > 0) percentage.classList.add('traffic-increase');
    row.append(name, ...values.map(value => element('td', value, 'number')), percentage);
    rows.push(row);
  }
  if (!rows.length) {
    const row = element('tr');
    const message = element('td', 'No calculated deltas in this view. Select All operations to see the full list.', 'traffic-empty');
    message.colSpan = 5;
    row.append(message);
    rows.push(row);
  }
  byId('operation-traffic').replaceChildren(...rows);
  byId('traffic-scope').textContent = journeyId ? 'Selected journey only' : 'All journeys';
  const note = journeyId ? 'Projected TPM shows this journey’s contribution. Legacy TPM is the operation’s full baseline. ' : '';
  byId('traffic-note').textContent = note + 'Projected TPM counts attempts to reach each operation. ≥ marks a partial total. Change requires complete traffic data and a nonzero legacy rate.';
}

function renderOutcomes() {
  const rows = result.journeys.map((journey, index) => {
    const operation = diagram.operations.get(journey.id);
    const row = element('tr');
    const name = element('th');
    name.scope = 'row';
    if (operationFilter.value || journeyFilter.value) {
      name.textContent = operation.label;
    } else {
      const focus = element('button', operation.label, 'focus-operation');
      focus.type = 'button';
      focus.title = 'Filter to this journey';
      focus.addEventListener('click', () => {
        setFilter('journey', journey.id);
        journeyFilter.focus();
      });
      name.append(focus);
    }
    const status = element('td');
    status.append(flag(journey.status));
    row.append(name);
    if (!operationFilter.value) {
      const expected = diagram.journeyTpm.get(journey.id);
      row.append(element('td', expected === undefined ? '—' : tpmFormat.format(expected), 'number'));
    }
    row.append(status, element('td', msLabel(journey.ms), 'number'),
      element('td', msLabel(baseline.journeys[index].ms), 'number'), element('td', explain(journey)));
    return row;
  });
  byId('expected-tpm-heading').hidden = Boolean(operationFilter.value);
  byId('journeys').replaceChildren(...rows);
  const affected = result.journeys.filter((journey, index) => journey.status !== 'healthy'
    && (journey.status !== 'cached' || baseline.journeys[index].status !== 'cached')).length;
  byId('outcome-count').textContent = `${affected} of ${result.journeys.length} affected`;
  byId('announcement').textContent = result.journeys.map(journey =>
    `${diagram.operations.get(journey.id).label}: ${stateLabels[journey.status]}, ${msLabel(journey.ms)}`).join('. ');
}

function renderTimeline() {
  const policies = [...result.operationCaches.values()].flat().filter(entry => entry.policy)
    .map(entry => ({ ...entry, ...cacheWindow(entry.policy) }));
  const lastExpiry = policies.reduce((max, row) => Math.max(max, row.expiresAt), 0);
  const paddedExpiry = Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(lastExpiry * 1.25 / 60) * 60);
  const max = Math.max(60, elapsedSeconds, paddedExpiry);
  const slider = byId('elapsed-slider');
  slider.max = max;
  slider.value = elapsedSeconds;
  slider.setAttribute('aria-valuetext', timeLabel(elapsedSeconds));
  const numeric = byId('elapsed-seconds');
  if (numeric.valueAsNumber !== elapsedSeconds) numeric.value = elapsedSeconds;
  byId('timeline-end').textContent = timeLabel(max);
  slider.closest('.timeline-scale').hidden = !policies.length;
  numeric.closest('.time-input').hidden = !policies.length;
  const marker = `${elapsedSeconds / max * 100}%`;
  const content = policies.map(({ label, policy, state, freshUntil, expiresAt }) => {
    const line = element('div', undefined, 'cache-row');
    const name = element('span', label, 'cache-service');
    const status = element('span', cacheLabels[state], 'cache-status');
    status.dataset.cacheState = state;
    const track = element('div', undefined, 'cache-track');
    track.setAttribute('aria-hidden', 'true');
    for (const [stage, duration] of [['fresh', freshUntil], ['stale', expiresAt - freshUntil], ['expired', max - expiresAt]]) {
      const segment = element('span', undefined, 'cache-segment');
      segment.dataset.cacheState = stage;
      segment.style.flexGrow = duration / max;
      track.append(segment);
    }
    const cursor = element('span', undefined, 'cache-marker');
    cursor.style.left = marker;
    track.append(cursor);
    const timing = element('div', undefined, 'cache-timing');
    const boundaries = [
      [`Stale at ${timeLabel(freshUntil)}`, freshUntil, policy.serveStaleForSeconds > 0 && freshUntil < expiresAt],
      [`Expires at ${timeLabel(expiresAt)}`, expiresAt, true]
    ];
    for (const [label, time, show] of boundaries) {
      if (!show) continue;
      const boundary = element('button', label, 'cache-boundary');
      boundary.type = 'button';
      boundary.addEventListener('click', () => {
        setElapsed(time);
        slider.focus();
      });
      timing.append(boundary);
    }
    line.append(name, status, track, timing);
    return line;
  });
  if (!content.length) {
    content.push(element('p', 'No caches with a configured lifetime in this view.', 'timeline-empty'));
  }
  byId('cache-rows').replaceChildren(...content);
}

function setElapsed(value) {
  if (!Number.isSafeInteger(value) || value < 0) return;
  elapsedSeconds = value;
  refresh();
}

function refresh() {
  result = simulate(scope, faults, warm, elapsedSeconds);
  // The operation filter isolates latency. Traffic still comes from the modeled journeys.
  const runs = operationFilter.value ? simulate(diagram, faults, warm, elapsedSeconds).journeys : result.journeys;
  traffic = projectTraffic(diagram, runs);
  byId('warm-cache').setAttribute('aria-pressed', warm);
  byId('cold-cache').setAttribute('aria-pressed', !warm);
  for (const [index, button] of [...byId('presets').children].entries()) {
    button.setAttribute('aria-pressed', index === presetIndex);
  }
  renderNodes();
  renderTrafficIndicators();
  renderInspector();
  renderOutcomes();
  renderTraffic();
  renderTimeline();
  drawLinks();
}

function setFilter(type, id, selectRoot = true) {
  operationFilter.value = type === 'operation' ? id : '';
  journeyFilter.value = type === 'journey' ? id : '';
  scope = focusOperation(diagram, id);
  const root = scope.operations.get(id);
  if ((root && selectRoot) || !scope.nodes.has(selected)) {
    selected = root?.node ?? scope.nodes.keys().next().value;
  }
  clearOperationFilter.hidden = !id;
  const scopeDescription = byId('operation-scope');
  scopeDescription.hidden = !id;
  scopeDescription.textContent = type === 'journey' ? 'Simulates this journey from its entry operation.'
    : 'Simulates this operation and its downstream calls.';
  byId('outcomes-title').textContent = operationFilter.value ? 'Operation outcome' : 'Journey outcomes';
  byId('outcome-label').textContent = operationFilter.value ? 'Operation' : 'Journey';
  connectionDetails = describeConnections();
  for (const [index, button] of [...byId('presets').children].entries()) {
    button.disabled = !diagram.presets[index].nodes.some(id => scope.nodes.has(id));
  }
  baseline = simulate(scope);
  buildGraph();
  syncFaultForm();
  refresh();
}

function setDiagram(model, filename, saved = false, retainScenario = false) {
  const priorOperation = operationFilter.value;
  const priorJourney = journeyFilter.value;
  sourceModel = model.source;
  sourceFilename = filename;
  diagram = model;
  document.title = `${model.title} · API Dependency Simulator`;
  byId('diagram-title').textContent = model.title;
  byId('source-name').replaceChildren(element('span', '{ }'), document.createTextNode(saved ? `${filename} · Saved locally` : filename));
  byId('edit-diagram').disabled = false;
  byId('export-json').disabled = false;
  byId('file-error').hidden = true;
  byId('workspace').hidden = false;
  const presetButtons = diagram.presets.map((preset, index) => {
    const button = element('button', preset.label, 'button preset');
    button.type = 'button';
    button.addEventListener('click', () => {
      faults.clear();
      for (const id of preset.nodes) faults.set(id, { mode: preset.mode, ms: preset.ms });
      presetIndex = index;
      elapsedSeconds = 0;
      selected = preset.nodes.find(id => scope.nodes.has(id));
      syncFaultForm();
      refresh();
    });
    return button;
  });
  byId('presets').replaceChildren(...presetButtons);
  byId('presets-label').hidden = !presetButtons.length;
  if (!retainScenario || !diagram.nodes.has(selected)) selected = diagram.presets[0]?.nodes[0] ?? diagram.nodes.keys().next().value;
  const choices = [element('option', 'All operations')];
  choices[0].value = '';
  for (const node of diagram.nodes.values()) {
    const group = element('optgroup');
    group.label = node.label;
    for (const operation of diagram.operations.values()) {
      if (operation.node !== node.id) continue;
      const option = element('option', operation.label);
      option.value = operation.id;
      group.append(option);
    }
    if (group.childElementCount) choices.push(group);
  }
  operationFilter.replaceChildren(...choices);
  const allJourneys = element('option', 'All journeys');
  allJourneys.value = '';
  journeyFilter.replaceChildren(allJourneys, ...diagram.journeys.map(id => {
    const option = element('option', diagram.operations.get(id).label);
    option.value = id;
    return option;
  }));
  if (retainScenario) {
    for (const id of faults.keys()) {
      if (!diagram.nodes.has(id)) faults.delete(id);
    }
    presetIndex = -1;
  } else {
    resetScenario();
  }
  const nextOperation = retainScenario && diagram.operations.has(priorOperation) ? priorOperation : '';
  const nextJourney = retainScenario && diagram.journeys.includes(priorJourney) ? priorJourney : '';
  setFilter(nextJourney ? 'journey' : 'operation', nextJourney || nextOperation, false);
}

function resetScenario() {
  faults.clear();
  presetIndex = -1;
  warm = true;
  elapsedSeconds = 0;
}

function showError(error) {
  byId('file-error').textContent = `Could not load the diagram. ${error.message}`;
  byId('file-error').hidden = false;
}

faultForm.addEventListener('change', showDelayField);
faultForm.addEventListener('submit', event => {
  event.preventDefault();
  const mode = faultForm.elements.mode.value;
  if (mode === 'healthy') faults.delete(selected);
  else faults.set(selected, { mode, ms: Number(byId('delay').value) });
  presetIndex = -1;
  refresh();
});
clearCondition.addEventListener('click', () => {
  faults.delete(selected);
  presetIndex = -1;
  syncFaultForm();
  refresh();
  faultForm.querySelector('input[value="healthy"]').focus();
});
byId('elapsed-slider').addEventListener('input', event => setElapsed(event.currentTarget.valueAsNumber));
byId('elapsed-seconds').addEventListener('input', event => setElapsed(event.currentTarget.valueAsNumber));
byId('elapsed-seconds').addEventListener('change', event => { event.currentTarget.value = elapsedSeconds; });
byId('reset').addEventListener('click', () => {
  resetScenario();
  syncFaultForm();
  refresh();
});
operationFilter.addEventListener('change', () => setFilter('operation', operationFilter.value));
journeyFilter.addEventListener('change', () => setFilter('journey', journeyFilter.value));
trafficDeltasButton.addEventListener('click', () => { showDeltasOnly = true; renderTraffic(); });
trafficAllButton.addEventListener('click', () => { showDeltasOnly = false; renderTraffic(); });
clearOperationFilter.addEventListener('click', () => {
  const control = journeyFilter.value ? journeyFilter : operationFilter;
  setFilter('operation', '');
  control.focus();
});
graph.addEventListener('pointermove', showMapTooltip);
function hideConnection() {
  tooltip.hidden = true;
  highlightConnection();
}
graph.addEventListener('pointerleave', hideConnection);
graph.parentElement.addEventListener('scroll', hideConnection);
byId('warm-cache').addEventListener('click', () => { warm = true; refresh(); });
byId('cold-cache').addEventListener('click', () => { warm = false; refresh(); });
byId('load-json').addEventListener('click', () => byId('json-file').click());
byId('json-file').addEventListener('change', async event => {
  const input = event.currentTarget;
  const [file] = input.files;
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    setDiagram(compileDiagram(data), file.name);
  } catch (error) {
    showError(error);
  } finally {
    input.value = '';
  }
});

const openEditor = setupEditor(model => {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ data: model.source, filename: sourceFilename }));
  } catch {
    throw new Error('This browser could not save the diagram. Keep this tab open and copy the JSON from the editor to save your changes.');
  }
  setDiagram(model, sourceFilename, true, true);
  byId('announcement').textContent = 'Diagram saved in this browser.';
});
byId('edit-diagram').addEventListener('click', () => openEditor(sourceModel, selected));
byId('edit-service').addEventListener('click', () => openEditor(sourceModel, selected, {
  focusService: true,
  operationId: operationFilter.value || journeyFilter.value
}));
byId('export-json').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(sourceModel, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = element('a');
  link.href = url;
  link.download = sourceFilename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

const settings = byId('settings');
const settingsToggle = settings.querySelector('summary');
document.addEventListener('click', event => {
  if (!settings.contains(event.target)) settings.open = false;
});
settings.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !settings.open) return;
  settings.open = false;
  settingsToggle.focus();
});

const specDialog = byId('json-spec');
const specText = byId('spec-text');
const specStatus = byId('spec-status');
const copySpec = byId('copy-spec');
byId('open-spec').addEventListener('click', async () => {
  settings.open = false;
  settingsToggle.focus();
  specDialog.showModal();
  specStatus.textContent = '';
  if (specText.value) return;
  specStatus.textContent = 'Loading spec…';
  try {
    const response = await fetch('./diagram-json-spec.md');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    specText.value = await response.text();
    specStatus.textContent = '';
    copySpec.disabled = false;
  } catch {
    specStatus.textContent = 'Could not load the spec. Try closing and reopening it.';
  }
});
copySpec.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(specText.value);
    specStatus.textContent = 'Copied to clipboard.';
  } catch {
    specText.focus();
    specText.select();
    specStatus.textContent = 'Spec selected. Use your browser’s copy shortcut.';
  }
});

document.addEventListener('themechange', drawLinks);

new ResizeObserver(drawLinks).observe(graph);

try {
  const saved = JSON.parse(localStorage.getItem(storageKey));
  if (saved) setDiagram(compileDiagram(saved.data), saved.filename || 'diagram.json', true);
} catch (error) {
  showError(error);
}

try {
  if (!diagram) {
    const response = await fetch('./diagram.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error(`The diagram request returned HTTP ${response.status}.`);
    const data = await response.json();
    if (!diagram) setDiagram(compileDiagram(data), 'diagram.json');
  }
} catch (error) {
  if (!diagram) showError(error);
}
