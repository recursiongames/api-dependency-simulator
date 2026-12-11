import { compileDiagram, DEFAULT_TIMEOUT_MS, presetNodes } from './simulation.mjs';

export function setupEditor(onSave) {
  const byId = id => document.getElementById(id);
  const dialog = byId('diagram-editor');
  const serviceList = byId('service-list');
  const serviceEditor = byId('service-editor');
  const json = byId('json-source');
  const name = byId('diagram-name');
  const modes = ['services', 'layers', 'journeys', 'scenarios', 'json'];
  let codeEditor;
  let draft;
  let selected;
  let selectedOperation;
  let mode;
  let initial;
  const journeyEntry = journey => typeof journey === 'string' ? journey : journey.operation;

  function make(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function button(label, action, className = 'button') {
    const control = make('button', label, className);
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  }

  function field(title, control) {
    const label = make('label', title, 'editor-field');
    label.append(control);
    return label;
  }

  function input(title, type, value, update, min, step = '1') {
    const control = make('input');
    control.type = type;
    control.value = value;
    if (type === 'number') {
      control.min = min;
      control.step = step;
    }
    control.addEventListener('input', () => update(type === 'number' ? control.valueAsNumber : control.value));
    return field(title, control);
  }

  function rateField(label, object, key, defaultValue) {
    return input(label, 'number', object[key] ?? defaultValue ?? '', value => {
      if (Number.isNaN(value)) delete object[key];
      else object[key] = value;
    }, 0, 'any');
  }

  function choices(options, value) {
    const control = make('select');
    for (const [id, label] of options) {
      const option = make('option', label);
      option.value = id;
      control.append(option);
    }
    control.value = value ?? control.options[0]?.value ?? '';
    return control;
  }

  function checkbox(title, checked, change) {
    const label = make('label', undefined, 'editor-checkbox');
    const control = make('input');
    control.type = 'checkbox';
    control.checked = checked;
    control.addEventListener('change', () => change(control.checked));
    label.append(control, document.createTextNode(title));
    return label;
  }

  function error(message = '') {
    const notice = byId('editor-error');
    notice.textContent = message;
    notice.hidden = !message;
    if (message) byId('editor-content').scrollTop = 0;
  }

  function updateEditorTheme() {
    const dark = document.documentElement.dataset.theme === 'dark';
    codeEditor?.setTheme(dark ? 'ace/theme/tomorrow_night' : 'ace/theme/textmate');
  }

  document.addEventListener('themechange', updateEditorTheme);

  function jsonText() {
    return codeEditor ? codeEditor.getValue() : json.value;
  }

  function writeJSON(text) {
    if (codeEditor) codeEditor.setValue(text, -1);
    else json.value = text;
  }

  function readJSON() {
    return compileDiagram(JSON.parse(jsonText()));
  }

  function setMode(next) {
    if (mode === next) return;
    if (mode === 'json') {
      try {
        draft = readJSON().source;
      } catch (exception) {
        error(exception.message);
        return;
      }
    }

    mode = next;
    error();
    for (const tab of modes) {
      byId(`${tab}-tab`).setAttribute('aria-pressed', tab === mode);
      byId(`${tab}-editor`).hidden = tab !== mode;
    }
    if (mode === 'json') {
      if (!codeEditor && globalThis.ace) {
        const container = byId('json-code');
        container.hidden = false;
        globalThis.ace.config.set('basePath', new URL('./vendor/ace/', import.meta.url).href);
        codeEditor = globalThis.ace.edit(container, {
          mode: 'ace/mode/json', tabSize: 2, useSoftTabs: true,
          fontSize: 14, showPrintMargin: false, showFoldWidgets: true
        });
        codeEditor.textInput.getElement().setAttribute('aria-label', 'Diagram JSON');
        json.hidden = true;
        updateEditorTheme();
      }
      writeJSON(JSON.stringify(draft, null, 2));
      codeEditor?.resize();
    } else if (mode === 'services') {
      if (!draft.nodes.some(node => node.id === selected)) selected = draft.nodes[0].id;
      name.value = draft.title;
      renderServices();
    } else {
      renderDefinitions();
    }
  }

  function uniqueId(prefix, entries) {
    let number = 1;
    while (entries.some(entry => entry.id === `${prefix}-${number}`)) number++;
    return `${prefix}-${number}`;
  }

  function definitionRow(list, index, canRemove) {
    const row = make('div', undefined, 'definition-row');
    const actions = make('div', undefined, 'definition-actions');
    for (const [label, offset] of [['Move up', -1], ['Move down', 1]]) {
      const next = index + offset;
      const move = button(label, () => {
        [list[index], list[next]] = [list[next], list[index]];
        renderDefinitions(next);
      });
      move.disabled = next < 0 || next >= list.length;
      actions.append(move);
    }
    const remove = button('Remove', () => {
      list.splice(index, 1);
      renderDefinitions(Math.min(index, list.length - 1));
    }, 'button quiet');
    remove.disabled = !canRemove;
    actions.append(remove);
    row.append(actions);
    return { row, actions };
  }

  function renderDefinitions(focusIndex) {
    const panel = byId(`${mode}-editor`);
    const isLayers = mode === 'layers';
    const isJourneys = mode === 'journeys';
    const items = isLayers ? draft.layers : isJourneys ? draft.journeys : (draft.presets ?? []);
    const serviceNames = new Map(draft.nodes.map(node => [node.id, node.label]));
    const operationOptions = draft.operations.map(op => [op.id, `${serviceNames.get(op.node)} · ${op.label}`]);
    const unusedOperations = isJourneys ? operationOptions.filter(([id]) => !items.some(journey => journeyEntry(journey) === id)) : [];
    const title = isLayers ? 'Layers' : isJourneys ? 'Journeys' : 'Scenarios';
    const singular = isLayers ? 'layer' : isJourneys ? 'journey' : 'scenario';
    const heading = make('div', undefined, 'definition-heading');
    const add = button(`Add ${singular}`, () => {
      if (isLayers) items.push({ id: uniqueId('layer', items), label: 'New layer' });
      else if (isJourneys) items.push(unusedOperations[0][0]);
      else {
        items.push({ label: 'New scenario', nodes: [draft.nodes[0].id], mode: 'down' });
        draft.presets = items;
      }
      renderDefinitions(items.length - 1);
    });
    add.disabled = isJourneys && !unusedOperations.length;
    heading.append(make('h3', title), add);
    const hint = isLayers ? 'Layers appear left to right in this order. Move services out of a layer before removing it.'
      : isJourneys ? 'Choose an entry operation and enter its expected transactions per minute. Leave the rate blank when unknown.'
        : 'Select one or more services. The same outage or delay applies to every selection.';
    const rows = items.map((item, index) => {
      const usedLayer = isLayers && draft.nodes.some(node => node.layer === item.id);
      const { row, actions } = definitionRow(items, index, !usedLayer && (!isJourneys || items.length > 1));
      const fields = make('div', undefined, 'definition-fields');
      if (isLayers) {
        fields.append(input('Layer name', 'text', item.label, value => { item.label = value; }));
      } else if (isJourneys) {
        const journey = typeof item === 'string' ? { operation: item } : item;
        const options = operationOptions.filter(([id]) => id === journey.operation || !items.some(entry => journeyEntry(entry) === id));
        const control = choices(options, journey.operation);
        control.addEventListener('change', () => {
          items[index] = { ...journey, operation: control.value };
          renderDefinitions(index);
        });
        const rate = rateField('Expected TPM', journey, 'expectedTpm');
        rate.querySelector('input').addEventListener('input', () => {
          items[index] = journey;
        });
        fields.append(field('Entry operation', control), rate);
      } else {
        const services = make('fieldset', undefined, 'scenario-services');
        services.append(make('legend', 'Affected services'));
        const checks = make('div', undefined, 'scenario-service-checks');
        for (const [id, label] of serviceNames) {
          checks.append(checkbox(label, presetNodes(item).includes(id), checked => {
            const selected = new Set(presetNodes(item));
            if (checked) selected.add(id);
            else selected.delete(id);
            item.nodes = [...selected];
            delete item.node;
          }));
        }
        services.append(checks);
        const condition = choices([['down', 'Outage'], ['delay', 'Add latency']], item.mode);
        const latency = input('Added latency (ms)', 'number', item.ms ?? 300, value => { item.ms = value; }, 1);
        latency.hidden = item.mode !== 'delay';
        latency.querySelector('input').max = 10000;
        condition.addEventListener('change', () => {
          item.mode = condition.value;
          if (item.mode === 'delay') item.ms = latency.querySelector('input').valueAsNumber;
          else delete item.ms;
          latency.hidden = item.mode !== 'delay';
        });
        fields.append(input('Scenario name', 'text', item.label, value => { item.label = value; }),
          field('Condition', condition), latency, services);
      }
      row.insertBefore(fields, actions);
      return row;
    });
    panel.replaceChildren(heading, make('p', hint, 'editor-hint'), ...rows);
    if (focusIndex !== undefined) (rows[focusIndex]?.querySelector('input, select') ?? add).focus();
  }

  function addService() {
    const current = draft.nodes.find(node => node.id === selected);
    const layer = current?.layer ?? draft.layers[0].id;
    let row = 1;
    while (draft.nodes.some(node => node.layer === layer && node.row === row)) row++;
    const id = uniqueId('service', draft.nodes);
    draft.nodes.push({ id, label: 'New service', layer, row });
    draft.operations.push({ id: uniqueId('operation', draft.operations), node: id, label: 'Handle request', baseMs: 25 });
    selected = id;
    renderServices();
    byId('service-label').focus();
    byId('service-label').select();
  }

  function renderList() {
    serviceList.replaceChildren(...draft.nodes.map(node => {
      const entry = button(node.label.trim() || 'Unnamed service', () => {
        selected = node.id;
        renderServices();
      }, 'service-list-item');
      entry.setAttribute('aria-pressed', node.id === selected);
      return entry;
    }));
  }

  function renderCache(container, property, label, hint) {
    const section = make('div', undefined, 'cache-editor');
    const legacy = property === 'fallbackCache' && container.warmFallbackMs !== undefined;
    const enabled = Boolean(container[property]) || legacy;
    const toggle = checkbox(label, enabled, checked => {
      if (checked) container[property] = { freshForSeconds: 300, serveStaleForSeconds: 0, readMs: legacy ? container.warmFallbackMs : 8 };
      else delete container[property];
      if (legacy) delete container.warmFallbackMs;
      const replacement = renderCache(container, property, label, hint);
      section.replaceWith(replacement);
      replacement.querySelector('input').focus();
    });
    section.append(toggle);
    if (!enabled) return section;

    const policy = container[property];
    const fields = make('div', undefined, 'editor-fields');
    if (policy) {
      fields.append(
        input('Fresh lifetime (sec)', 'number', policy.freshForSeconds, value => { policy.freshForSeconds = value; }, 0),
        input('Stale grace period (sec)', 'number', policy.serveStaleForSeconds, value => { policy.serveStaleForSeconds = value; }, 0),
        input('Age at scenario start (sec)', 'number', policy.initialAgeSeconds ?? 0, value => { policy.initialAgeSeconds = value; }, 0),
        input('Cache read latency (ms)', 'number', policy.readMs, value => { policy.readMs = value; }, 0, 'any')
      );
    } else {
      fields.append(input('Cache read latency (ms)', 'number', container.warmFallbackMs,
        value => { container.warmFallbackMs = value; }, 0, 'any'));
    }
    section.append(fields, make('p', legacy ? 'Imported fallback with no expiry.' : hint, 'editor-hint'));
    return section;
  }

  function renderOperations(node) {
    const section = make('section', undefined, 'editor-section');
    const header = make('div', undefined, 'operation-editor-header');
    const operations = draft.operations.filter(operation => operation.node === node.id);
    const active = operations.find(operation => operation.id === selectedOperation) ?? operations[0];
    const add = button('Add operation', () => {
      selectedOperation = uniqueId('operation', draft.operations);
      draft.operations.push({ id: selectedOperation, node: node.id, label: 'New operation', baseMs: 25 });
      renderServices();
      const control = byId('operation-name');
      control.focus();
      control.select();
    });
    header.append(make('h3', 'Operations'), add);
    section.append(header);
    if (!operations.length) section.append(make('p', 'No operations on this service.', 'editor-hint'));
    const list = make('div', undefined, 'editor-operation-list');
    const targetLabels = scope => {
      for (const select of scope.querySelectorAll('select[data-call-target]')) {
        for (const option of select.options) {
          const target = draft.operations.find(entry => entry.id === option.value);
          const service = draft.nodes.find(entry => entry.id === target.node);
          option.textContent = `${service.label} · ${target.label || 'Unnamed operation'}`;
        }
        select.closest('.editor-call')?.querySelector('summary')?.dispatchEvent(new Event('update-label'));
      }
    };
    for (const operation of operations) {
      const card = make('details', undefined, 'editor-operation');
      card.open = operation === active;
      const heading = make('summary', operation.label);
      const body = make('div', undefined, 'editor-operation-body');
      const fields = make('div', undefined, 'editor-fields');
      const label = input('Operation name', 'text', operation.label, value => {
        operation.label = value;
        heading.textContent = value.trim() || 'Unnamed operation';
        targetLabels(list);
      });
      if (operation === active) label.querySelector('input').id = 'operation-name';
      fields.append(label, input('Processing latency (ms)', 'number', operation.baseMs,
        value => { operation.baseMs = value; }, 0, 'any'), rateField('Legacy TPM', operation, 'legacyTpm'));
      body.append(fields, renderCache(operation, 'cache', 'Network cache', 'Serves fresh responses before contacting this service. Stale data can be used after a live failure.'),
        renderCalls(operation));
      card.append(heading, body);
      list.append(card);
    }
    section.append(list);
    return section;
  }

  function renderCalls(operation) {
    const section = make('div', undefined, 'editor-section editor-outgoing');
    section.append(make('h4', 'Outgoing calls'));
    const names = new Map(draft.nodes.map(entry => [entry.id, entry.label]));
    const destinations = draft.operations.filter(entry => entry.id !== operation.id);
    const options = destinations.map(entry => [entry.id, `${names.get(entry.node)} · ${entry.label}`]);
    const list = make('div', undefined, 'editor-call-list');
    function refreshCalls() {
      const replacement = renderCalls(operation);
      section.replaceWith(replacement);
      replacement.querySelector('.add-outgoing-call')?.focus();
    }
    for (const [step, group] of (operation.steps ?? []).entries()) {
      for (const [index, call] of group.entries()) {
        const details = make('details', undefined, 'editor-call');
        const target = choices(options, call.to);
        target.dataset.callTarget = '';
        const summary = make('summary');
        function updateSummary() {
          summary.textContent = `Step ${step + 1} · ${target.selectedOptions[0]?.textContent ?? call.to}`;
        }
        updateSummary();
        summary.addEventListener('update-label', updateSummary);
        target.addEventListener('change', () => {
          call.to = target.value;
          updateSummary();
        });
        const fields = make('div', undefined, 'editor-fields');
        const timeout = input('Timeout (ms)', 'number', call.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          value => { call.timeoutMs = value; }, Number.MIN_VALUE, 'any');
        fields.append(field('Destination operation', target), timeout,
          rateField('Calls per request', call, 'callsPerRequest', 1),
          checkbox('Optional', Boolean(call.optional), checked => { call.optional = checked; }),
          button('Remove call', () => {
            group.splice(index, 1);
            if (!group.length) operation.steps.splice(step, 1);
            refreshCalls();
          }, 'button quiet'));
        details.append(summary, fields, renderCache(call, 'fallbackCache', 'Local fallback cache',
          'Uses the caller’s cached response if this call fails or times out.'));
        list.append(details);
      }
    }
    section.append(list);
    if (!list.childElementCount) section.append(make('p', 'No outgoing calls.', 'editor-hint'));
    if (!options.length) return section;

    const add = button('Add outgoing call', () => {
      add.hidden = true;
      const form = make('form', undefined, 'editor-add-call');
      const to = choices(destinations.map(entry => [entry.id, `${names.get(entry.node)} · ${entry.label}`]));
      to.dataset.callTarget = '';
      const call = { to: to.value };
      to.addEventListener('change', () => { call.to = to.value; });
      const timeout = input('New call timeout (ms)', 'number', DEFAULT_TIMEOUT_MS,
        value => { call.timeoutMs = value; }, Number.MIN_VALUE, 'any');
      timeout.querySelector('input').required = true;
      const submit = make('button', 'Add sequential call', 'button');
      submit.type = 'submit';
      const actions = make('div', undefined, 'new-call-actions');
      actions.append(submit, button('Cancel new call', () => {
        form.remove();
        add.hidden = false;
        add.focus();
      }, 'button quiet'));
      form.append(field('New call destination', to), timeout,
        rateField('Calls per request', call, 'callsPerRequest', 1),
        checkbox('Optional', false, checked => { call.optional = checked; }),
        renderCache(call, 'fallbackCache', 'Local fallback cache',
          'Uses the caller’s cached response if this call fails or times out.'), actions);
      form.addEventListener('submit', event => {
        event.preventDefault();
        const steps = [...(operation.steps ?? []), [call]];
        const operations = draft.operations.map(entry => entry === operation ? { ...entry, steps } : entry);
        try {
          compileDiagram({ ...draft, operations });
        } catch (exception) {
          error(exception.message);
          return;
        }
        operation.steps = steps;
        error();
        refreshCalls();
      });
      section.append(form);
      to.focus();
    }, 'button add-outgoing-call');
    section.append(add);
    return section;
  }

  function removeService(node) {
    const operations = new Set(draft.operations.filter(operation => operation.node === node.id).map(operation => operation.id));
    if (!draft.journeys.some(journey => !operations.has(journeyEntry(journey)))) {
      error('Keep at least one customer journey in the diagram.');
      return;
    }
    if (!window.confirm(`Remove ${node.label} and its related calls, journeys, and presets from this draft?`)) return;
    draft.nodes = draft.nodes.filter(entry => entry.id !== node.id);
    draft.operations = draft.operations.filter(operation => !operations.has(operation.id));
    for (const operation of draft.operations) {
      if (operation.steps) {
        operation.steps = operation.steps.map(group => group.filter(call => !operations.has(call.to))).filter(group => group.length);
      }
    }
    draft.journeys = draft.journeys.filter(journey => !operations.has(journeyEntry(journey)));
    if (draft.presets) {
      draft.presets = draft.presets.flatMap(preset => {
        if (!presetNodes(preset).includes(node.id)) return [preset];
        const nodes = presetNodes(preset).filter(id => id !== node.id);
        const updated = { ...preset, nodes };
        delete updated.node;
        return nodes.length ? [updated] : [];
      });
    }
    selected = draft.nodes[0].id;
    renderServices();
  }

  function renderServices() {
    renderList();
    const node = draft.nodes.find(entry => entry.id === selected);
    const fields = make('div', undefined, 'editor-fields');
    const label = input('Service name', 'text', node.label, value => { node.label = value; renderList(); });
    label.querySelector('input').id = 'service-label';
    const layer = choices(draft.layers.map(entry => [entry.id, entry.label]), node.layer);
    layer.addEventListener('change', () => { node.layer = layer.value; });
    fields.append(label, field('Layer', layer),
      input('Description', 'text', node.detail ?? '', value => { node.detail = value; }),
      input('Row', 'number', node.row, value => { node.row = value; }, 1));
    serviceEditor.replaceChildren(fields, renderOperations(node),
      button('Remove service', () => removeService(node), 'button danger'));
  }

  function close() {
    const current = mode === 'json' ? jsonText() : JSON.stringify(draft, null, 2);
    if (current !== initial && !window.confirm('Discard unsaved diagram changes?')) return;
    dialog.close();
  }

  byId('close-editor').addEventListener('click', close);
  byId('cancel-editor').addEventListener('click', close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  name.addEventListener('input', () => { draft.title = name.value; });
  byId('add-service').addEventListener('click', addService);
  for (const tab of modes) byId(`${tab}-tab`).addEventListener('click', () => setMode(tab));
  byId('format-json').addEventListener('click', () => {
    try {
      writeJSON(JSON.stringify(JSON.parse(jsonText()), null, 2));
      error();
    } catch (exception) {
      error(exception.message);
    }
  });
  byId('save-diagram').addEventListener('click', () => {
    try {
      const model = mode === 'json' ? readJSON() : compileDiagram(draft);
      onSave(model);
      dialog.close();
    } catch (exception) {
      error(exception.message);
    }
  });

  return (model, serviceId, { focusService = false, operationId } = {}) => {
    draft = structuredClone(model);
    initial = JSON.stringify(draft, null, 2);
    selected = draft.nodes.some(node => node.id === serviceId) ? serviceId : draft.nodes[0].id;
    selectedOperation = operationId;
    mode = undefined;
    setMode('services');
    byId('editor-content').scrollTop = 0;
    dialog.showModal();
    const activeOperation = operationId && draft.operations.some(entry => entry.id === operationId && entry.node === selected);
    const target = activeOperation ? byId('operation-name') : focusService ? byId('service-label') : name;
    target.focus();
  };
}
