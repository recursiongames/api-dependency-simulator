export const DEFAULT_TIMEOUT_MS = 2000;

export const stateLabels = {
  healthy: 'Healthy', slow: 'Slowed', degraded: 'Degraded', cached: 'Cached', stale: 'Stale cache',
  failed: 'Blocked', timeout: 'Timed out', down: 'Outage', idle: 'Skipped'
};

const severity = { idle: -1, healthy: 0, 'cache-ready': 0.5, slow: 1, cached: 2, stale: 3, degraded: 4, failed: 5, timeout: 5, down: 6 };
export const worst = (left, right) => severity[right] > severity[left] ? right : left;
export const connectionKey = (from, to) => JSON.stringify([from, to]);

export function cacheWindow(policy) {
  const initialAge = policy.initialAgeSeconds ?? 0;
  return {
    freshUntil: Math.max(0, policy.freshForSeconds - initialAge),
    expiresAt: Math.max(0, policy.freshForSeconds + policy.serveStaleForSeconds - initialAge)
  };
}

export function cacheState(policy, elapsedSeconds, warm) {
  if (!warm) return 'cold';
  const { freshUntil, expiresAt } = cacheWindow(policy);
  if (elapsedSeconds < freshUntil) return 'fresh';
  return elapsedSeconds < expiresAt ? 'stale' : 'expired';
}

const failedResult = status => ['down', 'timeout', 'failed'].includes(status);

function cacheResponse(policy, state) {
  if (!policy || (state !== 'fresh' && state !== 'stale')) return;
  return { status: state === 'stale' ? 'stale' : 'cached', ms: policy.readMs };
}

function localCacheState(call, elapsedSeconds, warm) {
  if (call.fallbackCache) return cacheState(call.fallbackCache, elapsedSeconds, warm);
  return warm ? 'fresh' : 'cold';
}

function localCachePolicy(call) {
  return call.fallbackCache ?? (call.warmFallbackMs === undefined ? undefined : { readMs: call.warmFallbackMs });
}

export const presetNodes = preset => preset.nodes === undefined ? [preset.node] : preset.nodes;

export function compileDiagram(data) {
  const require = (valid, message) => { if (!valid) throw new Error(message); };
  const named = value => typeof value === 'string' && value.trim() !== '';
  const time = value => Number.isFinite(value) && value >= 0;
  const index = (items, label) => {
    require(Array.isArray(items) && items.length, `Provide a nonempty ${label} array.`);
    const all = new Map();
    for (const item of items) {
      require(item && named(item.id) && named(item.label), `Every entry in ${label} needs an id and label.`);
      require(!all.has(item.id), `Duplicate id "${item.id}" in ${label}.`);
      all.set(item.id, item);
    }
    return all;
  };
  require(data && named(data.title), 'Provide a diagram title.');
  const layers = index(data.layers, 'layers');
  const nodes = index(data.nodes, 'nodes');
  const operations = index(data.operations, 'operations');
  const validateCache = (cache, label) => {
    const validSeconds = value => Number.isSafeInteger(value) && value >= 0;
    require(cache && validSeconds(cache.freshForSeconds) && validSeconds(cache.serveStaleForSeconds)
      && Number.isSafeInteger(cache.freshForSeconds + cache.serveStaleForSeconds)
      && validSeconds(cache.initialAgeSeconds ?? 0) && time(cache.readMs), `Check cache policy on "${label}".`);
  };
  const positions = new Set();
  for (const node of nodes.values()) {
    require(layers.has(node.layer), `Unknown layer for "${node.id}".`);
    require(Number.isInteger(node.row) && node.row > 0, `Provide a positive integer row for "${node.id}".`);
    require(node.detail === undefined || typeof node.detail === 'string', `Provide text for the detail on "${node.id}".`);
    if (node.cache != null) validateCache(node.cache, node.id);
    const position = JSON.stringify([node.layer, node.row]);
    require(!positions.has(position), `Two nodes share a position in layer "${node.layer}", row ${node.row}.`);
    positions.add(position);
  }
  const links = new Map();
  const normalizedOperations = new Map();
  for (const operation of operations.values()) {
    require(nodes.has(operation.node) && time(operation.baseMs), `Check node and baseMs on "${operation.id}".`);
    require(operation.steps === undefined || Array.isArray(operation.steps), `Use an array of steps on "${operation.id}".`);
    require(operation.legacyTpm === undefined || time(operation.legacyTpm), `Legacy TPM must be nonnegative on "${operation.id}".`);
    if (operation.cache != null) validateCache(operation.cache, operation.id);
    const owner = nodes.get(operation.node);
    const steps = (operation.steps ?? []).map(group => {
      require(Array.isArray(group) && group.length, `Provide at least one call per step on "${operation.id}".`);
      return group.map(call => {
        require(call && operations.has(call.to) && (call.timeoutMs === undefined || (time(call.timeoutMs) && call.timeoutMs > 0)), `Check the call target and timeout on "${operation.id}".`);
        require(call.optional === undefined || typeof call.optional === 'boolean', `Use a boolean for optional on "${operation.id}".`);
        require(call.cacheable === undefined || typeof call.cacheable === 'boolean', `Use a boolean for cacheable on "${operation.id}".`);
        require(call.warmFallbackMs === undefined || time(call.warmFallbackMs), `Check warmFallbackMs on "${operation.id}".`);
        require(call.callsPerRequest === undefined || time(call.callsPerRequest),
          `Calls per request must be nonnegative on "${operation.id}" → "${call.to}".`);
        if (call.fallbackCache != null) validateCache(call.fallbackCache, `${operation.id} → ${call.to}`);
        const { cacheable, warmFallbackMs, ...normalizedCall } = call;
        // Migrate node-level settings at import, keeping the original per-call opt-in.
        if (call.fallbackCache === undefined && (cacheable ?? (warmFallbackMs !== undefined))) {
          if (owner.cache) normalizedCall.fallbackCache = owner.cache;
          else if (owner.cache === undefined && warmFallbackMs !== undefined) normalizedCall.warmFallbackMs = warmFallbackMs;
        }
        const target = operations.get(call.to).node;
        if (target !== operation.node) {
          links.set(connectionKey(operation.node, target), { from: operation.node, to: target });
        }
        return normalizedCall;
      });
    });
    normalizedOperations.set(operation.id, operation.steps ? { ...operation, steps } : operation);
  }
  const normalizedNodes = new Map([...nodes].map(([id, { cache, ...node }]) => [id, node]));
  const visited = new Set();
  const active = new Set();
  function visit(id) {
    require(!active.has(id), `Circular operation dependency at "${id}".`);
    if (visited.has(id)) return;
    active.add(id);
    for (const group of operations.get(id).steps ?? []) {
      for (const call of group) visit(call.to);
    }
    active.delete(id);
    visited.add(id);
  }
  for (const id of operations.keys()) visit(id);
  require(Array.isArray(data.journeys) && data.journeys.length, 'List at least one journey.');
  const journeyTpm = new Map();
  for (const journey of data.journeys) {
    const { operation, expectedTpm } = typeof journey === 'string' ? { operation: journey } : (journey ?? {});
    require(operations.has(operation), 'Every journey must reference a valid entry operation.');
    require(!journeyTpm.has(operation), 'Journey operation ids must be unique.');
    require(expectedTpm === undefined || time(expectedTpm), `Expected TPM must be nonnegative on "${operation}".`);
    journeyTpm.set(operation, expectedTpm);
  }
  const rawPresets = data.presets ?? [];
  require(Array.isArray(rawPresets), 'Provide an array of scenario presets.');
  const presets = rawPresets.map((preset, index) => {
    const name = `Scenario ${index + 1}`;
    require(preset && named(preset.label), `${name} needs a label.`);
    const targets = presetNodes(preset);
    require(Array.isArray(targets) && targets.length && targets.every(id => nodes.has(id)), `${name} needs at least one valid service.`);
    require(new Set(targets).size === targets.length, `${name} lists the same service twice.`);
    require(preset.mode === 'down' || (preset.mode === 'delay' && Number.isInteger(preset.ms)
      && preset.ms >= 1 && preset.ms <= 10000), `${name} needs an outage or a delay between 1 and 10,000 ms.`);
    return { label: preset.label, nodes: targets, mode: preset.mode, ms: preset.ms };
  });
  const source = { ...data, nodes: [...normalizedNodes.values()], operations: [...normalizedOperations.values()] };
  return { title: data.title, layers, nodes: normalizedNodes, operations: normalizedOperations, links, journeys: [...journeyTpm.keys()], journeyTpm, presets, source };
}

export function focusOperation(diagram, operationId) {
  if (!operationId) return diagram;

  const reachable = new Set([operationId]);
  const serviceIds = new Set();
  for (const id of reachable) {
    const operation = diagram.operations.get(id);
    serviceIds.add(operation.node);
    for (const group of operation.steps ?? []) {
      for (const call of group) reachable.add(call.to);
    }
  }
  const nodes = [...diagram.nodes.values()].filter(node => serviceIds.has(node.id));
  const layerIds = new Set(nodes.map(node => node.layer));
  return compileDiagram({
    title: diagram.title,
    layers: [...diagram.layers.values()].filter(layer => layerIds.has(layer.id)),
    nodes,
    operations: [...diagram.operations.values()].filter(operation => reachable.has(operation.id)),
    journeys: [operationId]
  });
}

export function simulate(diagram, faults = new Map(), warm = true, elapsedSeconds = 0) {
  const operationResults = new Map();
  function run(id, budget = Infinity) {
    const operation = diagram.operations.get(id);
    const state = operation.cache && cacheState(operation.cache, elapsedSeconds, warm);
    const cached = cacheResponse(operation.cache, state);
    if (state === 'fresh') {
      if (cached.ms > budget) {
        return { id, node: operation.node, status: 'timeout', ms: budget, originAttempted: false, reason: 'Network cache exceeded caller deadline', calls: [] };
      }
      return { id, node: operation.node, ...cached, cacheHit: 'network', originAttempted: false, calls: [] };
    }

    const live = runLive(operation, budget);
    if (state === 'stale' && failedResult(live.status) && live.ms + cached.ms <= budget) {
      return { ...live, status: cached.status, ms: live.ms + cached.ms, cacheHit: 'network' };
    }
    return live;
  }

  function runLive(operation, budget) {
    const { id } = operation;
    const fault = faults.get(operation.node);
    const ownMs = operation.baseMs + (fault?.mode === 'delay' ? fault.ms : 0);
    const result = {
      id, node: operation.node, ms: ownMs, status: fault?.mode === 'delay' ? 'slow' : 'healthy',
      reason: fault?.mode === 'delay' ? `Injected +${fault.ms} ms` : '', calls: []
    };
    if (fault?.mode === 'down') return { ...result, status: 'down', ms: 0, reason: 'Simulated outage' };
    if (ownMs > budget) return { ...result, status: 'timeout', ms: budget, reason: 'Caller deadline expired' };

    for (const group of operation.steps ?? []) {
      const remainingMs = budget - result.ms;
      let groupMs = 0;
      let groupStatus = 'healthy';
      let deadlineExpired = false;
      for (const call of group) {
        const timeoutMs = call.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        const limit = Math.min(timeoutMs, remainingMs);
        const target = run(call.to, limit);
        let status = target.status;
        let ms = target.ms;
        let usedCache = false;
        const policy = localCachePolicy(call);
        const localState = policy && localCacheState(call, elapsedSeconds, warm);
        const cached = cacheResponse(policy, localState);
        let cacheUnavailable;
        if (failedResult(status)) {
          if (cached && ms + cached.ms <= remainingMs) {
            status = cached.status;
            ms += cached.ms;
            usedCache = true;
          } else {
            cacheUnavailable = localState;
            if (status === 'timeout' && remainingMs <= timeoutMs) deadlineExpired = true;
          }
        }
        const failed = failedResult(status);
        const impact = failed ? (call.optional ? 'degraded' : 'failed') : status;
        const directCacheHit = usedCache || target.cacheHit;
        const edgeStatus = failed ? (call.optional ? 'degraded' : status)
          : directCacheHit ? status
            : status === 'slow' || status === 'degraded' ? status
              : cached ? 'cache-ready' : 'healthy';
        groupStatus = worst(groupStatus, impact);
        groupMs = Math.max(groupMs, ms);
        result.calls.push({ from: operation.node, to: target.node, target, status, edgeStatus, ms, usedCache, cacheUnavailable, call });
      }
      result.ms += groupMs;
      result.status = worst(result.status, groupStatus);
      if (deadlineExpired) return { ...result, status: 'timeout', reason: 'Caller deadline expired' };
      if (groupStatus === 'failed') return { ...result, reason: 'Required dependency unavailable' };
    }
    return result;
  }

  const caches = new Map();
  const operationCaches = new Map();
  function addCache(operation, kind, state, policy, label) {
    const entry = { kind, state, used: false, policy, label, operation: operation.id };
    const serviceEntries = caches.get(operation.node) ?? [];
    const operationEntries = operationCaches.get(operation.id) ?? [];
    serviceEntries.push(entry);
    operationEntries.push(entry);
    caches.set(operation.node, serviceEntries);
    operationCaches.set(operation.id, operationEntries);
    return entry;
  }

  const networkCaches = new Map();
  const localCaches = new Map();
  for (const operation of diagram.operations.values()) {
    const name = `${diagram.nodes.get(operation.node).label} · ${operation.label}`;
    if (operation.cache) {
      const entry = addCache(operation, 'network', cacheState(operation.cache, elapsedSeconds, warm), operation.cache, `${name} (network)`);
      networkCaches.set(operation.id, entry);
    }
    for (const call of (operation.steps ?? []).flat()) {
      if (!localCachePolicy(call)) continue;
      const state = faults.get(operation.node)?.mode === 'down' ? 'offline' : localCacheState(call, elapsedSeconds, warm);
      const target = diagram.operations.get(call.to);
      const entry = addCache(operation, 'local', state, call.fallbackCache, `${name} → ${target.label} (local)`);
      localCaches.set(call, entry);
    }
  }
  const nodes = new Map([...diagram.nodes.keys()].map(id => [id, 'idle']));
  const links = new Map([...diagram.links.keys()].map(id => [id, 'idle']));
  function collect(result) {
    nodes.set(result.node, worst(nodes.get(result.node), result.status));
    const instances = operationResults.get(result.id) ?? [];
    instances.push(result);
    operationResults.set(result.id, instances);
    if (result.cacheHit) networkCaches.get(result.id).used = true;
    for (const call of result.calls) {
      const key = connectionKey(call.from, call.to);
      if (links.has(key)) links.set(key, worst(links.get(key), call.edgeStatus));
      if (call.usedCache) localCaches.get(call.call).used = true;
      collect(call.target);
    }
  }
  const journeys = diagram.journeys.map(id => run(id));
  for (const result of journeys) collect(result);
  for (const [id, fault] of faults) {
    if (nodes.has(id) && fault.mode === 'down') nodes.set(id, 'down');
  }
  return { journeys, nodes, links, operationResults, caches, operationCaches };
}

// Walk each journey's actual call tree. Shared operations can occur more than once.
export function projectTraffic(diagram, journeys) {
  const operations = new Map();
  const calls = new Map();
  function add(totals, key, tpm) {
    const entry = totals.get(key) ?? { projected: 0, hasUnknownTraffic: false };
    if (tpm === undefined) entry.hasUnknownTraffic = true;
    else entry.projected += tpm;
    totals.set(key, entry);
  }
  function count(result, tpm, callerId) {
    if (tpm === 0) return;
    if (result.originAttempted !== false) {
      add(operations, result.id, tpm);
      if (callerId !== undefined) add(calls, connectionKey(callerId, result.id), tpm);
    }
    for (const { call, target } of result.calls) {
      const multiplier = call.callsPerRequest ?? 1;
      if (multiplier > 0) count(target, tpm === undefined ? undefined : tpm * multiplier, result.id);
    }
  }
  for (const journey of journeys) count(journey, diagram.journeyTpm.get(journey.id));
  return { operations, calls };
}
