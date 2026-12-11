import { collectCandidateFields, collectRadioCheckboxGroups, getFieldLabelInfo, isVisibleElement, normalizeInputType } from './field-detector.js';

function normalizeText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function isRequired(el, titleRequiredFromMarker = false) {
  if (!el) return Boolean(titleRequiredFromMarker);
  const ariaRequired = normalizeText(el.getAttribute('aria-required')).toLowerCase();
  return Boolean(
    el.required ||
    ariaRequired === 'true' ||
    el.getAttribute('required') !== null ||
    titleRequiredFromMarker
  );
}

function getOptionText(optionEl) {
  if (!optionEl) return '';
  return normalizeText(optionEl.textContent || optionEl.label || optionEl.value || '');
}

function getSelectOptions(el) {
  if (!el || el.tagName.toLowerCase() !== 'select') return [];
  return Array.from(el.options || [])
    .map(getOptionText)
    .filter((t, i, arr) => t && arr.indexOf(t) === i)
    .slice(0, 30);
}

function getGroupOptions(groupItems, root) {
  const options = [];
  for (const item of groupItems || []) {
    const el = item.el;
    const inputId = el.id;
    let label = '';
    if (inputId) {
      try {
        const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(inputId) : inputId;
        const l = (root || item.root || document).querySelector(`label[for="${escaped}"]`);
        if (l) label = normalizeText(l.textContent || '');
      } catch (_err) { /* ignore */ }
    }
    if (!label) {
      const wrap = el.closest('label');
      if (wrap) label = normalizeText(wrap.textContent || '');
    }
    if (!label) label = normalizeText(el.getAttribute('value') || '');
    if (label && !options.includes(label)) options.push(label);
    if (options.length >= 30) break;
  }
  return options;
}

function cssEscape(value) {
  if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(value);
  return String(value).replace(/[^a-zA-Z0-9_\-]/g, (m) => `\\${m}`);
}

function buildSelector(el) {
  if (!el || !(el instanceof Element)) return '-';
  const tag = el.tagName.toLowerCase();
  if (el.id) return `#${cssEscape(el.id)}`;

  const name = el.getAttribute('name');
  if (name) {
    const type = tag === 'input' ? (el.getAttribute('type') || '').toLowerCase() : '';
    if (type && ['radio', 'checkbox'].includes(type)) {
      return `${tag}[type="${type}"][name="${String(name).replace(/"/g, '\\"')}"]`;
    }
    return `${tag}[name="${String(name).replace(/"/g, '\\"')}"]`;
  }

  const parts = [];
  let node = el;
  let depth = 0;
  while (node && node.nodeType === 1 && depth < 4) {
    const nodeTag = node.tagName.toLowerCase();
    if (nodeTag === 'html' || nodeTag === 'body') { parts.unshift(nodeTag); break; }
    let part = nodeTag;
    if (node.id) { parts.unshift(`${nodeTag}#${cssEscape(node.id)}`); break; }
    const parent = node.parentElement;
    if (parent) {
      const sameTag = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
      if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(node) + 1})`;
    }
    parts.unshift(part);
    node = node.parentElement;
    depth += 1;
  }
  return parts.join(' > ') || tag;
}

function cleanTitle(raw) {
  let text = normalizeText(raw);
  if (!text) return { title: '(untitled)', requiredFromTitle: false };
  let req = false;
  if (/\*\s*$/.test(text)) { req = true; text = text.replace(/\*\s*$/, '').trim(); }
  if (/[:：]\s*$/.test(text)) { text = text.replace(/[:：]\s*$/, '').trim(); }
  if (/\s\*/.test(text)) { req = true; text = text.replace(/\*/g, '').replace(/\s+/g, ' ').trim(); }
  return { title: text || '(untitled)', requiredFromTitle: req };
}

function getFrameUrl() {
  try { return window.location.href; } catch (_err) { return ''; }
}

function isInShadowDom(el) {
  try { return el.getRootNode() instanceof ShadowRoot; } catch (_err) { return false; }
}

export function extractField(item) {
  const el = item.el;
  const root = item.root || document;
  if (!el || !isVisibleElement(el)) return null;

  const { type, rawType } = normalizeInputType(el);
  const groupItems = item.groupItems || null;
  const isGroup = Boolean(groupItems && groupItems.length > 0);

  let titleRaw = getFieldLabelInfo(el, root).raw;
  if (isGroup) {
    const legend = el.closest('fieldset')?.querySelector('legend');
    const legendText = legend ? normalizeText(legend.textContent || '') : '';
    if (legendText) titleRaw = legendText;
  }

  const cleaned = cleanTitle(titleRaw);
  const required = isGroup
    ? groupItems.some((g) => isRequired(g.el, cleaned.requiredFromTitle)) || cleaned.requiredFromTitle
    : isRequired(el, cleaned.requiredFromTitle);

  const options = type === 'select' ? getSelectOptions(el) : (isGroup ? getGroupOptions(groupItems, root) : []);

  return {
    title: cleaned.title || '(untitled)',
    type,
    rawType,
    required,
    name: el.getAttribute('name') || '',
    id: el.id || '',
    autocomplete: el.getAttribute('autocomplete') || '',
    placeholder: el.getAttribute('placeholder') || '',
    options,
    selector: buildSelector(el),
    disabled: Boolean(el.disabled),
    readOnly: Boolean(el.readOnly),
    tagName: el.tagName.toLowerCase(),
    frameUrl: getFrameUrl(),
    inShadowDom: isInShadowDom(el),
    groupKey: item.groupKey || null,
  };
}

export function collectPageFields(root = document) {
  // One stable key per frame. A content script cannot see Chrome's frameId, so
  // field ids are "f<key>_<n>" and the side panel maps them to the real frame.
  let frameKey = 'main';
  const registry = new Map();
  try {
    if (!window.__jobpilotFrameKey) {
      window.__jobpilotFrameKey = (Math.random().toString(36) + '0000').slice(2, 6);
    }
    frameKey = window.__jobpilotFrameKey;
    // field_id -> { element, selector } for the filler in this frame.
    window.__jobpilotFields = registry;
  } catch (_err) {
    // Non-window context (unit tests): ids stay local-only.
  }

  const candidates = collectCandidateFields(root);
  const { groupedEntries, singles } = collectRadioCheckboxGroups(candidates);
  const all = [...singles, ...groupedEntries];

  all.sort((a, b) => {
    try {
      const ra = a.el.getBoundingClientRect();
      const rb = b.el.getBoundingClientRect();
      if (Math.abs(ra.top - rb.top) > 2) return ra.top - rb.top;
      return ra.left - rb.left;
    } catch (_err) {
      return 0;
    }
  });

  const seenKeys = new Set();
  const fields = [];
  for (const item of all) {
    const extracted = extractField(item);
    if (!extracted) continue;
    const key = extracted.groupKey ? `group:${extracted.groupKey}` : `field:${extracted.selector}|${extracted.name}|${extracted.id}|${extracted.type}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    // Assigned here (not in the side panel) so every read sees the same ids.
    const fieldId = `f${frameKey}_${fields.length + 1}`;
    extracted.field_id = fieldId;
    try {
      registry.set(fieldId, { element: item.el, selector: extracted.selector });
    } catch (_err) {
      // ignore
    }
    fields.push(extracted);
  }

  return {
    title: root.title || document.title || '',
    url: getFrameUrl(),
    capturedAt: new Date().toISOString(),
    fields,
  };
}
