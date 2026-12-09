import { mapResumeField } from './resume-field-rules.js';

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatLocalIso(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = pad2(d.getMonth() + 1);
  const dd = pad2(d.getDate());
  const hh = pad2(d.getHours());
  const min = pad2(d.getMinutes());
  const ss = pad2(d.getSeconds());

  // Timezone offset like +05:30
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const offH = pad2(Math.floor(abs / 60));
  const offM = pad2(abs % 60);
  return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}${sign}${offH}:${offM}`;
}

function cleanCell(value, maxLen = 120) {
  if (value === null || value === undefined) return '-';
  let text = String(value);
  // Replace newlines/tabs with spaces and collapse whitespace.
  text = text.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return '-';
  // Escape markdown table pipes.
  text = text.replace(/\|/g, '\\|');
  if (text.length > maxLen) {
    text = text.slice(0, Math.max(0, maxLen - 1)).trimEnd() + '…';
  }
  return text;
}

function normalizeOptions(options) {
  if (!Array.isArray(options) || options.length === 0) return '-';
  const joined = options
    .map((o) => String(o || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 30)
    .join('; ');
  return joined || '-';
}

function buildNameId(field) {
  const parts = [];
  const rawType = field.rawType && field.rawType !== field.type ? `type=${field.rawType}` : '';
  if (field.name) parts.push(`name=${field.name}`);
  if (field.id) parts.push(`id=${field.id}`);
  if (rawType) parts.push(rawType);
  if (field.autocomplete) parts.push(`autocomplete=${field.autocomplete}`);
  if (field.tagName && field.tagName.toLowerCase() === 'contenteditable') parts.push('contenteditable=true');
  if (field.frameUrl) parts.push(`frame=${field.frameUrl}`);
  return parts.join(', ') || '-';
}

function buildNotesAndRequired(field) {
  // Required is its own column; disabled/readonly go into selector/notes? The spec says mark them in Notes column.
  // But the exact table has no Notes column. We'll include the info in the Selector column suffix? 
  // Wait - spec says: "Include disabled and readonly fields but mark them in the Notes column."
  // And gives exact table columns: # | Title | Type | Required | Resume data | Name/ID | Options | Selector
  // No Notes column. To satisfy both, append note markers to Selector cell (least disruptive) while keeping columns exact.
  // We'll keep it compact.
  const notes = [];
  if (field.disabled) notes.push('disabled');
  if (field.readOnly) notes.push('readonly');
  if (field.inShadowDom) notes.push('shadow-dom');
  return notes;
}

export function buildMarkdown(pageData) {
  const title = pageData?.title || '(untitled page)';
  const url = pageData?.url || '-';
  const captured = formatLocalIso(pageData?.capturedAt || new Date());
  const fields = Array.isArray(pageData?.fields) ? pageData.fields : [];

  const mappedFields = fields.map((field) => {
    const resumeData = mapResumeField({
      title: field.title,
      name: field.name,
      id: field.id,
      placeholder: field.placeholder,
      autocomplete: field.autocomplete,
      type: field.type,
      options: field.options,
    });
    return { ...field, resumeData };
  });

  const relevantCount = mappedFields.filter((f) => f.resumeData && f.resumeData !== '-').length;

  const lines = [];
  lines.push('# Read Page result');
  lines.push(`- Page: ${cleanCell(title, 300)}`);
  lines.push(`- URL: ${cleanCell(url, 500)}`);
  lines.push(`- Captured: ${captured}`);
  lines.push(`- Fields found: ${mappedFields.length} (resume-relevant: ${relevantCount})`);
  lines.push('- Note: this file is overwritten on every Read Page click.');
  lines.push('');

  if (mappedFields.length === 0) {
    lines.push('No form fields found on this page.');
    lines.push('');
    return lines.join('\n');
  }

  lines.push('| # | Title | Type | Required | Resume data | Name/ID | Options | Selector |');
  lines.push('|---|-------|------|----------|-------------|---------|---------|----------|');

  mappedFields.forEach((field, index) => {
    const notes = buildNotesAndRequired(field);
    const selectorBase = field.selector || '-';
    const selector = notes.length ? `${selectorBase} (${notes.join(', ')})` : selectorBase;
    const row = [
      String(index + 1),
      cleanCell(field.title),
      cleanCell(field.type || 'text'),
      field.required ? 'yes' : 'no',
      cleanCell(field.resumeData || '-'),
      cleanCell(buildNameId(field)),
      cleanCell(normalizeOptions(field.options)),
      cleanCell(selector),
    ];
    lines.push(`| ${row.join(' | ')} |`);
  });

  lines.push('');
  return lines.join('\n');
}
