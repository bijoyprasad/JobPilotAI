import { readActivePageFields } from '../../page-reader/index.js';

/**
 * Build the read_page tool result (plain JSON).
 *
 * - Uses the SAME Read Page detection/injection code (readActivePageFields).
 * - Adds frame_id and a unique field_id ("f1", "f2", ...) to each field.
 * - Never includes field values / password values.
 */
export async function handleReadPageTool() {
  const readResult = await readActivePageFields();

  // Restricted pages and injection failures must return ok:false with page_unreadable.
  if (!readResult.ok) {
    const message = readResult.message || "Couldn't read this page.";
    return {
      ok: false,
      error: {
        code: 'page_unreadable',
        message,
      },
    };
  }

  const { page, fields } = readResult;

  // Convert detector fields to plain JSON fields for the tool result.
  // We add field_id/frame_id and STRIP any value-like properties defensively.
  const safeFields = (Array.isArray(fields) ? fields : []).map((field, index) => {
    // Start from the detector field (plain object) but never pass through a value.
    const {
      // Defensive strip: detector does not output these today, but we must never send them.
      value: _value,
      checked: _checked,
      selectedValue: _selectedValue,
      selectedOption: _selectedOption,
      files: _files,
      ...rest
    } = field && typeof field === 'object' ? field : {};

    return {
      ...rest,
      // Stable per-read id used to match LLM answers back to this field (Part 2+).
      field_id: `f${index + 1}`,
      // Frame id (numeric from chrome.scripting.executeScript). Main frame is 0.
      // The filler will later locate the element by frame_id + selector.
      frame_id: typeof rest.frameId === 'number' ? rest.frameId : 0,
    };
  });

  // JSON that goes back to Python as the tool_result "result".
  return {
    ok: true,
    result: {
      page: {
        url: page?.url || '',
        title: page?.title || '',
      },
      fields: safeFields,
    },
  };
}

/**
 * Route a tool_call (from Python) to the matching browser handler.
 * Returns { ok: true, result } or { ok: false, error }.
 */
export async function handleToolCall(toolCall) {
  const name = toolCall?.name;
  const args = toolCall?.arguments && typeof toolCall.arguments === 'object'
    ? toolCall.arguments
    : {};

  if (name === 'read_page') {
    // read_page takes no arguments.
    return handleReadPageTool(args);
  }

  return {
    ok: false,
    error: {
      code: 'unknown_tool',
      message: `Unknown tool: ${String(name)}`,
    },
  };
}
