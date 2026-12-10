(function () {
  'use strict';

  const PRESET_OFFSETS = [6, 3, 2, 1, 0];
  const PROVIDERS = { chatgpt: 'ChatGPT', deepseek: 'Deepseek' };
  const EFFORT_LABELS = {
    none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium',
    high: 'High', xhigh: 'Extra High',
  };
  let nextPickerId = 0;

  function entries(catalog) {
    const data = Array.isArray(catalog) ? catalog : catalog?.data;
    return Array.isArray(data)
      ? data.filter(model => typeof model?.id === 'string' && model.id)
      : [];
  }

  function effortOptions(model) {
    const supported = model?.supportedReasoningEfforts;
    return Array.isArray(supported)
      ? supported.map(value => typeof value === 'string' ? value : value?.reasoningEffort).filter(Boolean)
      : [];
  }

  function defaultEffort(model, supported = effortOptions(model)) {
    const effort = model?.defaultReasoningEffort;
    if (effort && (!supported.length || supported.includes(effort))) return effort;
    return supported[0] || null;
  }

  function buildPresets(models) {
    const catalog = entries(models);
    if (!catalog.length) return [];
    return PRESET_OFFSETS.map((offset, position) => {
      const model = catalog[Math.min(offset, catalog.length - 1)];
      const supported = effortOptions(model);
      return {
        modelId: model.id,
        effort: position === 0 && supported.includes('low') ? 'low'
          : position === PRESET_OFFSETS.length - 1 && supported.includes('high') ? 'high'
            : defaultEffort(model, supported),
      };
    });
  }

  function normalizeSelection(selection, models, deepseekModels) {
    const kind = selection?.kind === 'work' ? 'work' : 'chat';
    const provider = kind === 'chat' && selection?.provider === 'deepseek' ? 'deepseek' : 'chatgpt';
    const catalog = provider === 'deepseek' ? deepseekModels : models;
    const available = entries(catalog);
    const sameProvider = !selection?.provider || selection.provider === provider;
    const modelId = sameProvider && typeof selection?.modelId === 'string' ? selection.modelId : '';
    const model = modelId
      ? available.find(entry => entry.id === modelId)
      : available.find(entry => entry.id === (catalog?.defaultModel || catalog?.model))
        || available.find(entry => entry.isDefault) || available[0];
    const effort = sameProvider && typeof selection?.effort === 'string' ? selection.effort : null;
    return {
      kind, provider, modelId: modelId || model?.id || '',
      effort: provider === 'deepseek' ? null : effort || defaultEffort(model),
    };
  }

  function isSelectionAvailable(selection, models, deepseekModels) {
    if (!selection || !['chat', 'work'].includes(selection.kind)) return false;
    const { kind, provider, modelId, effort } = selection;
    if (provider === 'deepseek') {
      return kind === 'chat' && !effort && entries(deepseekModels).some(model => model.id === modelId);
    }
    if (provider !== 'chatgpt') return false;
    const model = entries(models).find(entry => entry.id === modelId);
    if (!model || !effort) return Boolean(model);
    const supported = effortOptions(model);
    return supported.length ? supported.includes(effort) : model.defaultReasoningEffort === effort;
  }

  function selectModel(kind, provider, modelId, models, deepseekModels) {
    if (!Object.hasOwn(PROVIDERS, provider) || (kind === 'work' && provider !== 'chatgpt')) return null;
    const catalog = provider === 'deepseek' ? deepseekModels : models;
    const model = entries(catalog).find(entry => entry.id === modelId);
    if (!model) return null;
    const preset = provider === 'chatgpt' && buildPresets(models).find(entry => entry.modelId === modelId);
    return normalizeSelection({ kind, provider, modelId, effort: preset?.effort }, models, deepseekModels);
  }

  function findPresetIndex(selection, presets, preferredIndex = -1) {
    if (selection?.provider !== 'chatgpt' || !selection.modelId) return -1;
    const matches = preset => preset?.modelId === selection.modelId && preset.effort === selection.effort;
    return matches(presets[preferredIndex]) ? preferredIndex : presets.findIndex(matches);
  }

  function icon(id) {
    return '<svg aria-hidden="true" focusable="false"><use href="#' + id + '"></use></svg>';
  }

  function effortLabel(effort) {
    return EFFORT_LABELS[effort] || effort || '默认';
  }

  function mount(host, initialOptions = {}) {
    const doc = host.ownerDocument;
    const win = doc.defaultView;
    const id = 'project-picker-' + ++nextPickerId;
    const root = doc.createElement('div');
    root.className = 'project-model-picker';
    root.innerHTML = `
      <button type="button" class="project-model-picker-trigger" aria-haspopup="dialog" aria-expanded="false"
        aria-controls="${id}" aria-label="选择模型和推理强度" data-picker-button="toggle">
        <span class="project-model-picker-trigger-model"></span>
        <span class="project-model-picker-trigger-effort"></span>${icon('i-chevron-down')}
      </button>
      <div id="${id}" class="project-model-picker-popover" role="dialog" aria-label="模型和推理强度" hidden>
        <div class="project-model-picker-compact">
          <div class="project-model-picker-heading">
            <span class="project-model-picker-heading-icon">${icon('i-bolt')}</span>
            <button type="button" class="project-model-picker-summary" aria-label="选择模式和模型" data-picker-button="details">
              <span class="project-model-picker-level"></span>
              <span class="project-model-picker-model-line"><span></span>${icon('i-chevron-right')}</span>
            </button>
            <button type="button" class="project-model-picker-reset" aria-label="恢复首档模型组合" data-picker-button="reset">
              ${icon('i-refresh')}
            </button>
          </div>
          <div class="project-model-picker-slider">
            <div class="project-model-picker-track" aria-hidden="true">
              <div class="project-model-picker-fill"></div>
              <div class="project-model-picker-ticks">${PRESET_OFFSETS.map(() => '<span></span>').join('')}</div>
            </div>
            <input type="range" class="project-model-picker-range" min="0" max="${PRESET_OFFSETS.length - 1}" step="1"
              aria-label="模型与推理强度组合">
          </div>
        </div>
        <div class="project-model-picker-details" hidden>
          <div class="project-model-picker-tabs" role="tablist" aria-label="对话模式">
            <button id="${id}-chat" type="button" role="tab" data-picker-kind="chat" aria-controls="${id}-providers">Chat</button>
            <button id="${id}-work" type="button" role="tab" data-picker-kind="work" aria-controls="${id}-providers">Work</button>
          </div>
          <div class="project-model-picker-providers" id="${id}-providers" role="tabpanel">
            ${Object.entries(PROVIDERS).map(([provider, label]) => `
              <div class="project-model-picker-group" data-picker-group="${provider}">
                <button type="button" class="project-model-picker-provider" data-picker-provider="${provider}"
                  id="${id}-${provider}" aria-controls="${id}-${provider}-models" aria-expanded="false">
                  <span><span class="project-model-picker-provider-icon">${icon(provider === 'chatgpt' ? 'i-bot' : 'i-message')}</span>${label}</span>
                  ${icon('i-chevron-right')}
                </button>
                <div class="project-model-picker-models" id="${id}-${provider}-models"
                  role="group" aria-labelledby="${id}-${provider}" hidden></div>
              </div>`).join('')}
          </div>
          <button type="button" class="project-model-picker-back" data-picker-button="back">返回</button>
        </div>
      </div>`;
    host.replaceChildren(root);

    const query = selector => root.querySelector(selector);
    const trigger = query('[data-picker-button="toggle"]');
    const summary = query('[data-picker-button="details"]');
    const reset = query('[data-picker-button="reset"]');
    const popover = query('.project-model-picker-popover');
    const compact = query('.project-model-picker-compact');
    const details = query('.project-model-picker-details');
    const providers = query('.project-model-picker-providers');
    const tabs = [...root.querySelectorAll('[data-picker-kind]')];
    const slider = query('.project-model-picker-slider');
    const range = query('.project-model-picker-range');

    let options = initialOptions;
    let selection;
    let presets;
    let presetIndex = -1;
    let expandedProvider = '';

    function position() {
      if (popover.hidden || !root.isConnected) return;
      const bounds = root.getBoundingClientRect();
      const left = bounds.right - popover.offsetWidth;
      popover.style.setProperty('--picker-shift', Math.max(0, 8 - left) + 'px');
      popover.style.setProperty('--picker-height', Math.max(110, bounds.top - 18) + 'px');
    }

    function render() {
      const { models, deepseekModels } = options;
      const available = isSelectionAvailable(selection, models, deepseekModels);
      const catalog = entries(selection.provider === 'deepseek' ? deepseekModels : models);
      const model = catalog.find(entry => entry.id === selection.modelId);
      const name = model?.name || selection.modelId;
      const label = available ? effortLabel(selection.effort) : (model ? '推理强度不可用' : '模型不可用');
      const kindLabel = selection.kind === 'work' ? 'Work' : 'Chat';
      const showSlider = selection.provider === 'chatgpt' && presets.length > 0;
      query('.project-model-picker-trigger-model').textContent = name || '选择模型';
      query('.project-model-picker-trigger-effort').textContent = available && !selection.effort ? '' : label;
      trigger.title = [kindLabel, PROVIDERS[selection.provider], name, label].filter(Boolean).join(' · ');
      query('.project-model-picker-level').textContent = label;
      query('.project-model-picker-model-line span').textContent = name || (kindLabel + ' · ' + PROVIDERS[selection.provider]);
      slider.hidden = !showSlider;
      reset.hidden = !showSlider;
      slider.classList.toggle('has-selection', presetIndex >= 0);
      slider.style.setProperty('--picker-progress', Math.max(0, presetIndex) / (PRESET_OFFSETS.length - 1));
      range.value = String(Math.max(0, presetIndex));
      const current = [name, label].filter(Boolean).join(' · ');
      range.setAttribute('aria-valuetext', presetIndex < 0 ? '手动选择 · ' + current : current);
      if (!details.hidden) renderDetails();
      position();
    }

    function renderDetails() {
      const focused = doc.activeElement;
      const focusedModel = focused?.dataset?.pickerModel;
      const focusedProvider = focused?.dataset?.pickerModelProvider;
      for (const tab of tabs) {
        const active = tab.dataset.pickerKind === selection.kind;
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
        if (active) providers.setAttribute('aria-labelledby', tab.id);
      }

      for (const provider of Object.keys(PROVIDERS)) {
        const group = query('[data-picker-group="' + provider + '"]');
        const button = group.querySelector('.project-model-picker-provider');
        const panel = group.querySelector('.project-model-picker-models');
        group.hidden = selection.kind === 'work' && provider === 'deepseek';
        const open = !group.hidden && expandedProvider === provider;
        button.dataset.current = String(selection.provider === provider);
        button.setAttribute('aria-expanded', String(open));
        panel.hidden = !open;
        panel.replaceChildren();
        if (!open) continue;

        const catalog = entries(provider === 'deepseek' ? options.deepseekModels : options.models);
        if (!catalog.length) {
          const empty = doc.createElement('p');
          empty.className = 'project-model-picker-empty';
          empty.textContent = '当前无可用模型';
          panel.append(empty);
        }
        let focusTarget;
        for (const model of catalog) {
          const preset = provider === 'chatgpt' && presets.find(entry => entry.modelId === model.id);
          const effort = provider === 'chatgpt' ? preset?.effort || defaultEffort(model) : null;
          const currentlySelected = selection.provider === provider && selection.modelId === model.id && selection.effort === effort;
          const item = doc.createElement('button');
          item.type = 'button';
          item.className = 'project-model-picker-option';
          item.dataset.pickerModel = model.id;
          item.dataset.pickerModelProvider = provider;
          item.setAttribute('aria-pressed', String(currentlySelected));
          item.innerHTML = '<span class="project-model-picker-option-name"></span>' +
            '<span class="project-model-picker-option-end"><span></span>' + icon('i-check') + '</span>';
          item.firstElementChild.textContent = model.name || model.id;
          item.lastElementChild.firstElementChild.textContent = effortLabel(effort);
          panel.append(item);
          if (model.id === focusedModel && provider === focusedProvider) focusTarget = item;
        }
        if (focusedProvider === provider) (focusTarget || button).focus({ preventScroll: true });
      }
    }

    function showDetails(show) {
      compact.hidden = show;
      details.hidden = !show;
      expandedProvider = '';
      render();
      (show ? tabs.find(tab => tab.dataset.pickerKind === selection.kind) : summary).focus({ preventScroll: true });
    }

    function close(restoreFocus = false) {
      if (popover.hidden) return;
      popover.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus({ preventScroll: true });
    }

    function commit(next, preferredPresetIndex = -1) {
      const previous = selection;
      selection = next;
      options = { ...options, selection: next };
      presetIndex = findPresetIndex(next, presets, preferredPresetIndex);
      render();
      if (next.kind !== previous.kind || next.provider !== previous.provider ||
          next.modelId !== previous.modelId || next.effort !== previous.effort) {
        options.onChange?.({ ...next });
      }
    }

    function choosePreset(index) {
      const preset = presets[index];
      if (preset) commit({ kind: selection.kind, provider: 'chatgpt', ...preset }, index);
    }

    function chooseKind(kind) {
      if (kind !== selection.kind) {
        expandedProvider = '';
        commit(normalizeSelection({ ...selection, kind }, options.models, options.deepseekModels), presetIndex);
      }
    }

    function onClick(event) {
      const button = event.target.closest?.('button');
      if (!root.contains(button)) return;
      const { pickerButton, pickerKind, pickerProvider, pickerModel, pickerModelProvider } = button.dataset;
      switch (pickerButton) {
        case 'toggle':
          if (!popover.hidden) close(true);
          else {
            popover.hidden = false;
            trigger.setAttribute('aria-expanded', 'true');
            showDetails(false);
          }
          return;
        case 'details': showDetails(true); return;
        case 'back': showDetails(false); return;
        case 'reset': choosePreset(0); return;
      }
      if (pickerKind) chooseKind(pickerKind);
      if (pickerProvider) {
        expandedProvider = expandedProvider === pickerProvider ? '' : pickerProvider;
        renderDetails();
      }
      if (pickerModel) {
        const next = selectModel(selection.kind, pickerModelProvider, pickerModel, options.models, options.deepseekModels);
        if (!next) return;
        showDetails(false);
        commit(next, presetIndex);
      }
    }

    function onKeyDown(event) {
      if (event.key === 'Escape' && !popover.hidden) {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
      if (event.target === range && event.key === 'Home' && presetIndex < 0) {
        event.preventDefault();
        event.stopPropagation();
        choosePreset(0);
        return;
      }
      if (!event.target.dataset?.pickerKind || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const active = tabs.indexOf(event.target);
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
        : (active + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      tabs[index].focus({ preventScroll: true });
      chooseKind(tabs[index].dataset.pickerKind);
    }

    function onOutside(event) {
      if (!root.contains(event.target)) close();
    }

    function onRangeInput() {
      choosePreset(Number(range.value));
    }

    function update(nextOptions = {}) {
      const previousKind = selection?.kind;
      options = { ...options, ...nextOptions };
      selection = normalizeSelection(options.selection, options.models, options.deepseekModels);
      presets = buildPresets(options.models);
      presetIndex = findPresetIndex(selection, presets, presetIndex);
      if (previousKind !== selection.kind) expandedProvider = '';
      render();
    }

    root.addEventListener('click', onClick);
    root.addEventListener('keydown', onKeyDown);
    range.addEventListener('input', onRangeInput);
    range.addEventListener('click', () => {
      if (presetIndex < 0) onRangeInput();
    });
    doc.addEventListener('pointerdown', onOutside, true);
    doc.addEventListener('focusin', onOutside, true);
    win.addEventListener('resize', position);
    update();

    return {
      update,
      destroy() {
        doc.removeEventListener('pointerdown', onOutside, true);
        doc.removeEventListener('focusin', onOutside, true);
        win.removeEventListener('resize', position);
        root.remove();
      },
    };
  }

  const picker = { mount, normalizeSelection, buildPresets, isSelectionAvailable, selectModel, findPresetIndex };
  if (typeof module !== 'undefined' && module.exports) module.exports = picker;
  if (typeof window !== 'undefined') window.ProjectModelPicker = picker;
})();
