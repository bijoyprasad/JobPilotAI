/**
 * Dev-only manual test helpers (no Python needed).
 *
 * Only mounted when DEV_MODE is true. In the side panel DevTools console:
 *   await jobpilotDebug.readPage()
 *   await jobpilotDebug.fill([{ field_id: 'f1a2_3', value: 'Ada', confidence: 'high', source: 'derived' }])
 *   await jobpilotDebug.fillByTitle({ 'full name': 'Ada Lovelace', country: 'India' })
 *
 * Before release: set DEV_MODE to false and delete this folder.
 */
import { DEV_MODE } from './config.js';
import { handleFillFormTool, handleReadPageTool } from '../domain/tool-handlers.js';

function print(label, value) {
  console.log(`JobPilot AI dev | ${label}`, value);
}

export function initDebugTools() {
  if (!DEV_MODE) return;

  window.jobpilotDebug = {
    async readPage() {
      const result = await handleReadPageTool();
      print('readPage', result);
      return result;
    },

    async fill(answers) {
      const result = await handleFillFormTool({ answers });
      print('fill', result);
      return result;
    },

    async fillByTitle(map) {
      const read = await handleReadPageTool();
      if (!read.ok) {
        print('fillByTitle: read failed', read);
        return read;
      }
      const fields = read.result.fields;
      const answers = [];
      for (const [key, value] of Object.entries(map || {})) {
        const field = fields.find((f) => String(f.title || '').toLowerCase().includes(String(key).toLowerCase()));
        if (!field) {
          console.warn(`JobPilot AI dev | no field title contains "${key}"`);
          continue;
        }
        answers.push({
          field_id: field.field_id,
          value,
          confidence: 'high',
          source: 'derived',
        });
      }
      const result = await handleFillFormTool({ answers });
      print('fillByTitle', result);
      return result;
    },
  };

  console.log('JobPilot AI dev tools ready: jobpilotDebug (DEV_MODE is on).');
}
