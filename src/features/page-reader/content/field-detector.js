/**
 * Field detection for Read Page (content script).
 * Finds visible, fillable form controls including open shadow roots.
 */

const SKIP_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'image', 'reset', 'password']);
// Credential/payment hints: never read these fields, so their metadata can't reach
// the backend or a future LLM. Matches the spec's "no password values" rule.
const SKIP_AUTOCOMPLETE = /^(cc-|current-password$|new-password$)/;

export function isVisibleElement(el) {
  if (!el || !(el instanceof Element)) return false;
  if (el.closest('[hidden]')) return false;

  const tag = el.tagName.toLowerCase();
  if (tag === 'input' && (el.getAttribute('type') || '').toLowerCase() === 'hidden') return false;

  const style = window.getComputedStyle(el);
  if (!style) return false;
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const opacity = parseFloat(style.opacity || '1');
  if (Number.isFinite(opacity) && opacity === 0) {
    // opacity 0 is sometimes used accessibly; but visually hidden. Treat as invisible for this tool.
    return false;
  }

  const rect = el.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return false;
  return true;
}

function normalizeText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function getElementLabelText(el) {
  return normalizeText(el?.textContent || '');
}

function getLabelForElement(el, root = document) {
  const labels = [];

  // 1) <label for="id">
  if (el.id) {
    try {
      const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(el.id) : el.id.replace(/"/g, '\\"');
      const forLabels = root.querySelectorAll(`label[for="${escaped}"]`);
      forLabels.forEach((l) => labels.push(l));
    } catch (_err) {
      // ignore selector issues
    }
  }

  // 2) wrapping label
  const wrapping = el.closest('label');
  if (wrapping) labels.push(wrapping);

  // Deduplicate
  const seen = new Set();
  const unique = [];
  for (const l of labels) {
    if (!seen.has(l)) {
      seen.add(l);
      unique.push(l);
    }
  }
  return unique;
}

function getAriaLabelledByText(el, root = document) {
  const ids = normalizeText(el.getAttribute('aria-labelledby'));
  if (!ids) return '';
  const parts = ids.split(/\s+/).map((id) => {
    try {
      const node = root.getElementById ? root.getElementById(id) : document.getElementById(id);
      return node ? getElementLabelText(node) : '';
    } catch (_err) {
      return '';
    }
  }).filter(Boolean);
  return normalizeText(parts.join(' '));
}

function isGoodNearbyText(text) {
  const t = normalizeText(text);
  if (!t) return false;
  if (t.length > 120) return false;
  // avoid giant blocks / script-y junk
  if (/^[\W_]+$/.test(t)) return false;
  return true;
}

function getNearestPrecedingText(el) {
  // Look for nearby visible text above the field in same container.
  // Strategy: walk up a few ancestors and scan previous siblings / preceding elements.
  const maxAncestors = 4;
  let ancestor = el;
  for (let depth = 0; depth < maxAncestors && ancestor; depth++) {
    // Check previous siblings of this ancestor.
    let sib = ancestor.previousElementSibling;
    let hops = 0;
    while (sib && hops < 6) {
      hops += 1;
      if (isVisibleElement(sib)) {
        // Prefer explicit label-like elements.
        const labelLike = sib.matches('label, h1,h2,h3,h4,h5,h6,p,span,div,strong,small,dt,td,th')
          ? sib
          : sib.querySelector('label, h1,h2,h3,h4,h5,h6, p, span, strong, small');
        const candidate = normalizeText((labelLike || sib).textContent || '');
        if (isGoodNearbyText(candidate)) return candidate;
      }
      sib = sib.previousElementSibling;
    }

    // Also check parent's heading/label children before this ancestor.
    const parent = ancestor.parentElement;
    if (parent) {
      const children = Array.from(parent.children);
      const idx = children.indexOf(ancestor);
      for (let i = idx - 1; i >= 0 && i >= idx - 4; i--) {
        const node = children[i];
        if (!node || !isVisibleElement(node)) continue;
        if (node.matches('label,h1,h2,h3,h4,h5,h6,p,span,strong,small')) {
          const text = getElementLabelText(node);
          if (isGoodNearbyText(text)) return text;
        }
      }
    }

    ancestor = ancestor.parentElement;
  }

  // Fallback: nearby text node in parent. Skip big containers: cloning a form with
  // many controls once per field is O(n^2) on large application pages.
  const parent = el.parentElement;
  if (parent && parent.children.length <= 20) {
    const clone = parent.cloneNode(true);
    // remove the field itself text noise
    const controls = clone.querySelectorAll('input,textarea,select,button');
    controls.forEach((n) => n.remove());
    const text = normalizeText(clone.textContent || '');
    if (isGoodNearbyText(text) && text.length <= 80) return text;
  }
  return '';
}

function humanizeName(name) {
  const raw = normalizeText(String(name || '').replace(/[\[\]]/g, ' ').replace(/[_\-\.]+/g, ' '));
  if (!raw) return '';
  return raw
    .split(' ')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function cleanTitle(raw) {
  let text = normalizeText(raw);
  if (!text) return { title: '', requiredFromTitle: false };
  let requiredFromTitle = false;
  // Drop trailing required markers.
  if (/\*\s*$/.test(text)) {
    requiredFromTitle = true;
    text = text.replace(/\*\s*$/, '').trim();
  }
  if (/[:：]\s*$/.test(text)) {
    text = text.replace(/[:：]\s*$/, '').trim();
  }
  // If marker was in middle like "Name *"
  if (/\s\*\s/.test(` ${text} `)) {
    requiredFromTitle = true;
    text = text.replace(/\s\*/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return { title: text, requiredFromTitle };
}

export function getFieldLabelInfo(el, root = document) {
  // 1) label[for] / wrapping label
  const labels = getLabelForElement(el, root);
  for (const label of labels) {
    const t = getElementLabelText(label);
    if (t) return { raw: t, source: 'label' };
  }

  // 2) aria-labelledby
  const labelledBy = getAriaLabelledByText(el, root);
  if (labelledBy) return { raw: labelledBy, source: 'aria-labelledby' };

  // 3) aria-label
  const aria = normalizeText(el.getAttribute('aria-label'));
  if (aria) return { raw: aria, source: 'aria-label' };

  // 4) nearest preceding visible text.
  // Fieldset legends are intentionally not used here: the legend names the whole
  // group, so using it per input would give every field in a fieldset the same title.
  // Radio/checkbox groups get their legend in extractField instead.
  const nearby = getNearestPrecedingText(el);
  if (nearby) return { raw: nearby, source: 'nearby' };

  // 5b) Workday/SPAs: data-automation-id is often human-readable enough as a fallback label source.
  const automationId = normalizeText(el.getAttribute('data-automation-id'));
  if (automationId) return { raw: automationId, source: 'data-automation-id' };

  // 6) placeholder
  const placeholder = normalizeText(el.getAttribute('placeholder'));
  if (placeholder) return { raw: placeholder, source: 'placeholder' };

  // 7) humanized name/id
  const human = humanizeName(el.getAttribute('name') || el.id || '');
  if (human) return { raw: human, source: 'name' };

  return { raw: '(untitled)', source: 'fallback' };
}

export function normalizeInputType(el) {
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea') return { type: 'textarea', rawType: 'textarea' };
  if (tag === 'select') return { type: 'select', rawType: 'select' };
  if (el.isContentEditable) {
    const role = normalizeText(el.getAttribute('role')).toLowerCase();
    if (role === 'textbox' || el.getAttribute('contenteditable') === 'true') {
      return { type: 'rich-text', rawType: 'contenteditable' };
    }
  }
  const raw = (el.getAttribute('type') || 'text').toLowerCase();
  const allowed = new Set(['text', 'email', 'tel', 'url', 'number', 'date', 'password', 'file', 'radio', 'checkbox', 'search', 'datetime-local', 'month', 'week', 'time']);
  // Normalize some text-like types to text for the main type, keep raw.
  if (raw === 'textarea') return { type: 'textarea', rawType: raw };
  if (raw === 'radio') return { type: 'radio', rawType: raw };
  if (raw === 'checkbox') return { type: 'checkbox', rawType: raw };
  if (raw === 'file') return { type: 'file', rawType: raw };
  if (['email', 'tel', 'url', 'number', 'date', 'password'].includes(raw)) return { type: raw, rawType: raw };
  if (allowed.has(raw)) return { type: 'text', rawType: raw };
  return { type: 'text', rawType: raw || 'text' };
}

export function shouldSkipInput(el) {
  if (!el || el.tagName.toLowerCase() !== 'input') return false;
  const type = (el.getAttribute('type') || 'text').toLowerCase();
  if (SKIP_INPUT_TYPES.has(type)) return true;
  const autocomplete = normalizeText(el.getAttribute('autocomplete')).toLowerCase();
  return SKIP_AUTOCOMPLETE.test(autocomplete);
}

function isContentEditableTextbox(el) {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (!el.isContentEditable) return false;
  const role = normalizeText(el.getAttribute('role')).toLowerCase();
  // spec: contenteditable elements with role textbox
  return role === 'textbox' || el.getAttribute('contenteditable') === 'true';
}

function collectShadowRoots(root, out = []) {
  const walkerRoot = root.nodeType === 9 ? root.body || root.documentElement : root;
  if (!walkerRoot || !walkerRoot.querySelectorAll) return out;
  const all = walkerRoot.querySelectorAll('*');
  for (const el of all) {
    if (el.shadowRoot) {
      out.push(el.shadowRoot);
      collectShadowRoots(el.shadowRoot, out);
    }
  }
  return out;
}

export function collectCandidateFields(root = document) {
  const roots = [root, ...collectShadowRoots(root)];
  const candidates = [];
  const seen = new Set();

  for (const r of roots) {
    const scope = r.querySelectorAll ? r : null;
    if (!scope) continue;
    const nodes = scope.querySelectorAll('input, textarea, select, [contenteditable="true"], [role="textbox"]');
    for (const el of nodes) {
      if (seen.has(el)) continue;
      seen.add(el);

      const tag = el.tagName.toLowerCase();
      if (tag === 'input' && shouldSkipInput(el)) continue;
      if (tag !== 'input' && tag !== 'textarea' && tag !== 'select' && !isContentEditableTextbox(el)) continue;
      // For role=textbox non-contenteditable divs, skip (spec says contenteditable elements with role textbox).
      if (tag !== 'input' && tag !== 'textarea' && tag !== 'select' && !(el instanceof HTMLElement && el.isContentEditable)) continue;

      candidates.push({ el, root: r });
    }
  }

  return candidates;
}

export function getGroupKey(el) {
  const tag = el.tagName.toLowerCase();
  if (tag !== 'input') return null;
  const type = (el.getAttribute('type') || '').toLowerCase();
  if (type !== 'radio' && type !== 'checkbox') return null;
  const name = el.getAttribute('name');
  if (!name) return null;
  // Group by name + type within same form/root context.
  const form = el.form ? el.form.id || el.form.name || 'form' : 'noform';
  return `${type}::${name}::${form}`;
}

export function collectRadioCheckboxGroups(candidates) {
  const groups = new Map();
  const singles = [];

  for (const item of candidates) {
    const key = getGroupKey(item.el);
    if (!key) {
      singles.push(item);
      continue;
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  // Keep groups (one entry per group) + non-grouped fields.
  const groupedEntries = [];
  for (const [key, items] of groups.entries()) {
    if (!items.length) continue;
    // Use first visible item as representative for position/title detection, but keep all options.
    const representative = items.find((i) => isVisibleElement(i.el)) || items[0];
    groupedEntries.push({ ...representative, groupKey: key, groupItems: items });
  }

  return { groupedEntries, singles };
}
