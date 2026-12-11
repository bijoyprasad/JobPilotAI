import { readActivePageFields } from '../../page-reader/index.js';
import {
  getResume,
  getAllParsedResumes,
  getParsedResume,
  saveParsedResume,
} from '../../resume/index.js';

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

// SHA-256 of the file bytes, as lowercase hex. Identifies the same file even
// when it is uploaded twice under different resume ids.
async function sha256Hex(blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(reader.error || new Error('Could not read the file'));
    reader.readAsDataURL(blob);
  });
}

function fileType(name) {
  const dot = String(name || '').lastIndexOf('.');
  return dot >= 0 ? String(name).slice(dot + 1).toLowerCase() : '';
}

function isUsableRecord(record, parserVersion) {
  return Boolean(
    record
      && record.parserVersion === parserVersion
      && record.parsed
      && typeof record.parsed === 'object'
  );
}

function parsedHit(record, resumeId) {
  return {
    found: true,
    resume_id: resumeId,
    content_hash: record.contentHash || '',
    parser_version: record.parserVersion,
    model: record.model || '',
    parsed: record.parsed,
  };
}

/**
 * Cache lookup for the resume step.
 *
 * Order: parsed record for this resume id, then any parsed record with the same
 * file hash (same file uploaded under another id). On a miss we return the file
 * itself so Python can extract text and call the LLM.
 */
async function handleLookupParsedResume(args) {
  const resumeId = args.resume_id;
  if (typeof resumeId !== 'string' || !resumeId) {
    return { ok: false, error: { code: 'resume_not_found', message: 'resume_id is missing' } };
  }
  const parserVersion = typeof args.parser_version === 'string' ? args.parser_version : '';
  const forceReparse = args.force_reparse === true;

  const cached = await getParsedResume(resumeId);
  if (!forceReparse && isUsableRecord(cached, parserVersion)) {
    return { ok: true, result: parsedHit(cached, resumeId) };
  }

  const resume = await getResume(resumeId);
  if (!resume || !resume.blob) {
    return { ok: true, result: { found: false, resume_id: resumeId } };
  }

  const contentHash = await sha256Hex(resume.blob);

  if (!forceReparse) {
    const sameFile = (await getAllParsedResumes()).find(
      (record) => record.contentHash === contentHash && isUsableRecord(record, parserVersion)
    );
    if (sameFile) {
      // Same bytes uploaded under another resume id: copy the cached parse so
      // the tile stays "Parsed" after a reload, and key it by this resume id.
      try {
        await saveParsedResume({ ...sameFile, resumeId, parsedAt: Date.now() });
      } catch (err) {
        console.error('JobPilot AI: could not copy the cached parse', err);
      }
      return { ok: true, result: parsedHit(sameFile, resumeId) };
    }
  }

  return {
    ok: true,
    result: {
      found: false,
      resume_id: resumeId,
      file_name: resume.name || '',
      file_type: fileType(resume.name),
      content_hash: contentHash,
      file_base64: await blobToBase64(resume.blob),
    },
  };
}

async function handleSaveParsedResume(args) {
  const resumeId = args.resume_id;
  const parsed = args.parsed;
  if (typeof resumeId !== 'string' || !resumeId || !parsed || typeof parsed !== 'object') {
    return {
      ok: false,
      error: { code: 'server_error', message: 'save_parsed_resume needs resume_id and parsed' },
    };
  }

  try {
    await saveParsedResume({
      resumeId,
      contentHash: typeof args.content_hash === 'string' ? args.content_hash : '',
      parserVersion: typeof args.parser_version === 'string' ? args.parser_version : '',
      model: typeof args.model === 'string' ? args.model : '',
      parsedAt: Date.now(),
      parsed,
    });
    return { ok: true, result: { saved: true } };
  } catch (err) {
    // A storage failure must not throw away a valid parse; the panel will
    // notice the missing record and offer Retry.
    console.error('JobPilot AI: could not save the parsed resume', err);
    return { ok: true, result: { saved: false } };
  }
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

  if (name === 'lookup_parsed_resume') {
    return handleLookupParsedResume(args);
  }

  if (name === 'save_parsed_resume') {
    return handleSaveParsedResume(args);
  }

  return {
    ok: false,
    error: {
      code: 'unknown_tool',
      message: `Unknown tool: ${String(name)}`,
    },
  };
}
