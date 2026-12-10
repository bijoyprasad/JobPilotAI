import test from 'node:test';
import assert from 'node:assert/strict';

import { mapResumeField } from '../src/features/page-reader/domain/resume-field-rules.js';

// The rules must pick the most specific key. These are the exact cases that were
// wrong before: generic "name" matched before first/last/company rules.
const cases = [
  [{ title: 'Family Name' }, 'lastName'],
  [{ title: 'Last Name' }, 'lastName'],
  [{ title: 'Given Name(s)' }, 'firstName'],
  [{ title: 'First Name' }, 'firstName'],
  [{ title: 'Company Name' }, 'currentCompany'],
  [{ title: 'Job Title' }, 'currentTitle'],
  [{ title: 'Your Name' }, 'fullName'],
  [{ name: 'legalName' }, 'fullName'],
  [{ title: 'Email' }, 'email'],
  [{ title: 'Phone Number' }, 'phone'],
  [{ title: 'Hotel' }, '-'],
  [{ title: 'Microphone preference' }, '-'],
  [{ title: 'Skills' }, 'skills'],
  [{ title: 'Resume', type: 'file' }, 'resumeFile'],
  [{ title: 'Resume', type: 'text' }, 'resumeFile'],
  [{ title: 'How Did You Hear About Us?' }, '-'],
];

for (const [field, expected] of cases) {
  test(`mapResumeField(${JSON.stringify(field)}) -> ${expected}`, () => {
    assert.equal(mapResumeField(field), expected);
  });
}
