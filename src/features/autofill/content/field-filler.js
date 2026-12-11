/**
 * JobPilot AI field filler (classic content script, no imports).
 *
 * Injected on demand into the frame that owns the fields. Exposes:
 *   window.__jobpilotFill(answers) -> Promise<report>
 *
 * Report: { filled: [field_id], low_confidence: [field_id],
 *           skipped: [{ field_id, reason }], failed: [{ field_id, error }] }
 *
 * It never submits a form, never touches password/file inputs, never
 * overwrites a field that already has a value, and never logs values.
 */
(() => {
  if (typeof window.__jobpilotFill === 'function') return;

  const AMBER_OUTLINE = '2px solid #f59e0b';

  function normalize(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function dispatch(el, type) {
    el.dispatchEvent(new Event(type, { bubbles: true }));
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getRegistry() {
    const registry = window.__jobpilotFields;
    return registry && typeof registry.get === 'function' ? registry : null;
  }

  function lookup(fieldId) {
    const registry = getRegistry();
    const entry = registry ? registry.get(fieldId) : null;
    let element = entry && entry.element;
    if (element && element.isConnected) return element;
    // The page re-rendered: fall back to the selector stored at read time.
    if (entry && entry.selector) {
      try {
        element = document.querySelector(entry.selector);
      } catch (_err) {
        element = null;
      }
      if (element) {
        entry.element = element;
        return element;
      }
    }
    return null;
  }

  // Native setter so React/Angular controlled inputs notice the change.
  function setNativeValue(el, value) {
    const proto = el.tagName === 'TEXTAREA'
      ? HTMLTextAreaElement.prototype
      : el.tagName === 'SELECT'
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && descriptor.set) descriptor.set.call(el, value);
    else el.value = value;
  }

  function rootOf(el) {
    try {
      return el.getRootNode();
    } catch (_err) {
      return document;
    }
  }

  function queryAll(root, selector) {
    return root && typeof root.querySelectorAll === 'function'
      ? Array.from(root.querySelectorAll(selector))
      : [];
  }

  function cssEscape(value) {
    return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(value) : String(value);
  }

  function optionLabel(el) {
    let label = '';
    if (el.id) {
      const node = rootOf(el).querySelector(`label[for="${cssEscape(el.id)}"]`);
      if (node) label = node.textContent || '';
    }
    if (!label) {
      const wrap = el.closest('label');
      if (wrap) label = wrap.textContent || '';
    }
    if (!label) label = el.getAttribute('aria-label') || '';
    return normalize(label);
  }

  function optionMatches(el, value) {
    const wanted = normalize(value);
    if (!wanted) return false;
    return optionLabel(el) === wanted || normalize(el.value) === wanted;
  }

  function toBoolean(value) {
    if (typeof value === 'boolean') return value;
    return ['true', 'yes', '1', 'on', 'checked', 'y'].includes(normalize(value));
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toDateValue(raw) {
    const text = String(raw == null ? '' : raw).trim();
    if (!text) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;

    const numeric = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (numeric) {
      let month = Number(numeric[1]);
      let day = Number(numeric[2]);
      const year = Number(numeric[3]);
      if (month > 12 && day <= 12) {
        const swap = month;
        month = day;
        day = swap;
      }
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return `${year}-${pad2(month)}-${pad2(day)}`;
      }
    }

    const parsed = new Date(text);
    if (!Number.isNaN(parsed.getTime())) {
      return `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())}`;
    }
    return '';
  }

  function highlight(el, reason) {
    el.style.outline = AMBER_OUTLINE;
    el.style.outlineOffset = '2px';
    if (reason) el.title = String(reason);
  }

  function record(report, id, confidence, reason, el) {
    report.filled.push(id);
    if (confidence === 'low') {
      report.low_confidence.push(id);
      if (el) highlight(el, reason);
    }
  }

  function skip(report, id, reason) {
    report.skipped.push({ field_id: id, reason });
  }

  function fail(report, id, error) {
    report.failed.push({ field_id: id, error });
  }

  function fillText(el, answer, report) {
    const id = answer.field_id;
    if (String(el.value || '').trim() !== '') {
      skip(report, id, 'already_filled');
      return;
    }
    el.focus();
    dispatch(el, 'focus');
    setNativeValue(el, String(answer.value == null ? '' : answer.value));
    dispatch(el, 'input');
    dispatch(el, 'change');
    dispatch(el, 'blur');
    record(report, id, answer.confidence, answer.reason, el);
  }

  function fillDate(el, answer, report) {
    const id = answer.field_id;
    if (String(el.value || '').trim() !== '') {
      skip(report, id, 'already_filled');
      return;
    }
    const value = toDateValue(answer.value);
    if (!value) {
      fail(report, id, 'bad_date');
      return;
    }
    el.focus();
    dispatch(el, 'focus');
    setNativeValue(el, value);
    dispatch(el, 'input');
    dispatch(el, 'change');
    dispatch(el, 'blur');
    record(report, id, answer.confidence, answer.reason, el);
  }

  function fillEditable(el, answer, report) {
    const id = answer.field_id;
    if (String(el.textContent || '').trim() !== '') {
      skip(report, id, 'already_filled');
      return;
    }
    el.focus();
    dispatch(el, 'focus');
    el.textContent = String(answer.value == null ? '' : answer.value);
    dispatch(el, 'input');
    dispatch(el, 'change');
    dispatch(el, 'blur');
    record(report, id, answer.confidence, answer.reason, el);
  }

  function fillSelect(el, answer, report) {
    const id = answer.field_id;

    if (el.multiple) {
      const current = Array.from(el.selectedOptions || []).filter((o) => String(o.value) !== '');
      if (current.length) {
        skip(report, id, 'already_filled');
        return;
      }
      const wanted = Array.isArray(answer.value)
        ? answer.value
        : String(answer.value == null ? '' : answer.value).split(',').map((v) => v.trim()).filter(Boolean);
      let matched = 0;
      for (const option of Array.from(el.options)) {
        if (wanted.some((v) => normalize(v) === normalize(option.textContent) || normalize(v) === normalize(option.value))) {
          option.selected = true;
          matched += 1;
        }
      }
      if (!matched) {
        fail(report, id, 'value_not_in_options');
        return;
      }
      dispatch(el, 'input');
      dispatch(el, 'change');
      record(report, id, answer.confidence, answer.reason, el);
      return;
    }

    if (String(el.value || '').trim() !== '') {
      skip(report, id, 'already_filled');
      return;
    }
    const wanted = normalize(answer.value);
    const option = Array.from(el.options).find(
      (o) => normalize(o.textContent) === wanted || normalize(o.value) === wanted
    );
    if (!option) {
      fail(report, id, 'value_not_in_options');
      return;
    }
    el.focus();
    dispatch(el, 'focus');
    setNativeValue(el, option.value);
    dispatch(el, 'input');
    dispatch(el, 'change');
    dispatch(el, 'blur');
    record(report, id, answer.confidence, answer.reason, el);
  }

  function fillRadio(el, answer, report) {
    const id = answer.field_id;
    const name = el.getAttribute('name');
    const group = name
      ? queryAll(rootOf(el), 'input[type="radio"]').filter((r) => r.name === name)
      : [el];
    const target = group.find((r) => optionMatches(r, answer.value));
    if (!target) {
      fail(report, id, 'value_not_in_options');
      return;
    }
    // Any checked radio means the group already has a value: never overwrite.
    if (group.some((r) => r.checked)) {
      skip(report, id, 'already_filled');
      return;
    }
    target.click();
    record(report, id, answer.confidence, answer.reason, target);
  }

  function fillCheckbox(el, answer, report) {
    const id = answer.field_id;
    const name = el.getAttribute('name');
    const group = name
      ? queryAll(rootOf(el), 'input[type="checkbox"]').filter((c) => c.name === name)
      : [el];

    if (group.length > 1) {
      // Multi-checkbox group: the answer names the option(s) to tick.
      const wanted = Array.isArray(answer.value)
        ? answer.value
        : String(answer.value == null ? '' : answer.value).split(',').map((v) => v.trim()).filter(Boolean);
      const targets = group.filter((c) => wanted.some((v) => optionMatches(c, v)));
      if (!targets.length) {
        fail(report, id, 'value_not_in_options');
        return;
      }
      const toCheck = targets.filter((c) => !c.checked);
      if (!toCheck.length) {
        skip(report, id, 'already_filled');
        return;
      }
      toCheck.forEach((c) => c.click());
      record(report, id, answer.confidence, answer.reason, targets[0]);
      return;
    }

    const desired = toBoolean(answer.value);
    if (el.checked === desired) {
      skip(report, id, 'already_filled');
      return;
    }
    el.click();
    record(report, id, answer.confidence, answer.reason, el);
  }

  function isCombobox(el) {
    const role = normalize(el.getAttribute('role'));
    const popup = normalize(el.getAttribute('aria-haspopup'));
    const autocomplete = normalize(el.getAttribute('aria-autocomplete'));
    return role === 'combobox'
      || popup === 'listbox'
      || popup === 'menu'
      || popup === 'true'
      || autocomplete === 'list'
      || autocomplete === 'both';
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function nextTick() {
    // Let the page render between fields so the tab never freezes.
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  async function fillCombobox(el, answer, report) {
    const id = answer.field_id;
    if (String(el.value || '').trim() !== '') {
      skip(report, id, 'already_filled');
      return;
    }

    const wanted = normalize(answer.value);
    el.focus();
    dispatch(el, 'focus');
    setNativeValue(el, String(answer.value == null ? '' : answer.value));
    dispatch(el, 'input');
    dispatch(el, 'change');

    const started = Date.now();
    let match = null;
    while (Date.now() - started < 1500) {
      const options = queryAll(document, '[role="option"]').filter(isVisible);
      match = options.find((o) => normalize(o.textContent) === wanted)
        || options.find((o) => normalize(o.getAttribute('aria-label')) === wanted);
      if (match) break;
      await sleep(100);
    }

    if (!match) {
      // Never leave half-typed text behind.
      setNativeValue(el, '');
      dispatch(el, 'input');
      fail(report, id, 'custom_widget_unfilled');
      return;
    }

    match.click();
    if (el.isConnected && normalize(el.value) !== wanted) {
      // Plain listbox markup (like our test page) does not update the input.
      setNativeValue(el, String(answer.value == null ? '' : answer.value));
      dispatch(el, 'input');
      dispatch(el, 'change');
    }
    dispatch(el, 'blur');
    record(report, id, answer.confidence, answer.reason, el);
  }

  async function fillOne(answer, report) {
    const id = answer && answer.field_id;
    const el = lookup(id);
    if (!el) {
      fail(report, id, 'element_not_found');
      return;
    }

    const raw = answer.value;
    if (raw == null || (typeof raw !== 'boolean' && String(raw).trim() === '')) {
      skip(report, id, 'not_in_resume');
      return;
    }
    if (el.disabled) {
      skip(report, id, 'disabled');
      return;
    }

    const tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'password' || type === 'file') {
        skip(report, id, 'unsupported_type');
        return;
      }
      if (type === 'radio') {
        fillRadio(el, answer, report);
        return;
      }
      if (type === 'checkbox') {
        fillCheckbox(el, answer, report);
        return;
      }
      if (type === 'date') {
        fillDate(el, answer, report);
        return;
      }
      if (isCombobox(el)) {
        await fillCombobox(el, answer, report);
        return;
      }
      fillText(el, answer, report);
      return;
    }

    if (tag === 'select') {
      fillSelect(el, answer, report);
      return;
    }
    if (tag === 'textarea') {
      fillText(el, answer, report);
      return;
    }
    if (el.isContentEditable) {
      fillEditable(el, answer, report);
      return;
    }

    fail(report, id, 'unsupported_type');
  }

  window.__jobpilotFill = async function (answers) {
    const report = { filled: [], low_confidence: [], skipped: [], failed: [] };
    const list = Array.isArray(answers) ? answers : [];
    for (const answer of list) {
      try {
        await fillOne(answer, report);
      } catch (err) {
        fail(report, answer && answer.field_id, err?.message || String(err) || 'fill_error');
      }
      await nextTick();
    }
    return report;
  };
})();
