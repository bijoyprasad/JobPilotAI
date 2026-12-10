/**
 * Resume relevance mapping rules (pure data, easy to extend).
 * Order matters: first match wins. Specific rules come before generic ones
 * ("fullName") so "Family Name" is last name, not full name.
 * Each rule: { key, autocomplete: [exact tokens], keywords: [whole words/phrases matched against title/name/id/placeholder] }
 */
export const RESUME_FIELD_RULES = [
  { key: 'email', autocomplete: ['email'], keywords: ['email', 'e mail'] },
  { key: 'phone', autocomplete: ['tel', 'tel-national', 'tel-local'], keywords: ['phone', 'mobile', 'telephone', 'tel'] },
  { key: 'firstName', autocomplete: ['given-name'], keywords: ['first name', 'firstname', 'given name', 'givenname', 'first'] },
  { key: 'lastName', autocomplete: ['family-name'], keywords: ['last name', 'lastname', 'family name', 'surname', 'familyname', 'last'] },
  { key: 'currentCompany', autocomplete: ['organization'], keywords: ['current company', 'company name', 'employer', 'company'] },
  { key: 'currentTitle', autocomplete: ['organization-title'], keywords: ['current title', 'job title', 'role', 'title'] },
  { key: 'fullName', autocomplete: ['name'], keywords: ['full name', 'fullname', 'your name', 'candidate name', 'legal name', 'name'] },
  { key: 'location', autocomplete: ['address-level2', 'address-level1', 'street-address', 'postal-code', 'country-name', 'country', 'address-line1'], keywords: ['location', 'city', 'state', 'country', 'address', 'zip', 'postal'] },
  { key: 'linkedin', autocomplete: ['url'], keywords: ['linkedin'] },
  { key: 'github', autocomplete: ['url'], keywords: ['github'] },
  { key: 'portfolio', autocomplete: ['url'], keywords: ['portfolio', 'website', 'personal site', 'personal url'] },
  { key: 'yearsExperience', autocomplete: [], keywords: ['years of experience', 'year of experience', 'years experience', 'experience years', 'yoe'] },
  { key: 'summary', autocomplete: [], keywords: ['summary', 'about you', 'about me', 'cover letter', 'introduction', 'bio'] },
  { key: 'skills', autocomplete: [], keywords: ['skill', 'skills', 'technologies', 'tech stack'] },
  { key: 'education', autocomplete: [], keywords: ['education', 'degree', 'university', 'college', 'school', 'gpa'] },
  { key: 'experience', autocomplete: [], keywords: ['work experience', 'employment', 'work history'] },
  { key: 'resumeFile', autocomplete: [], keywords: ['resume', 'cv', 'curriculum vitae'] },
];

function normalizeText(value) {
  return String(value || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2') // legalName -> legal Name
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasKeyword(haystack, keyword) {
  const needle = normalizeText(keyword);
  if (!needle) return false;
  // Whole word/phrase only: "name" must not match "company name" or "filename".
  return ` ${haystack} `.includes(` ${needle} `);
}

/**
 * Map a field to a resume data key.
 * @param {{ title?: string, name?: string, id?: string, placeholder?: string, autocomplete?: string, type?: string, options?: string[] }} field
 * @returns {string} resume key or '-'
 */
export function mapResumeField(field) {
  const autocomplete = normalizeText(field.autocomplete);
  const title = normalizeText(field.title);
  const name = normalizeText(field.name);
  const id = normalizeText(field.id);
  const placeholder = normalizeText(field.placeholder);
  const combined = [title, name, id, placeholder].filter(Boolean).join(' ');
  const type = String(field.type || '').toLowerCase();

  // File inputs asking for resume/CV.
  if (type === 'file') {
    if (hasKeyword(combined, 'resume') || hasKeyword(combined, 'cv') || hasKeyword(combined, 'curriculum vitae')) {
      return 'resumeFile';
    }
    return '-';
  }

  for (const rule of RESUME_FIELD_RULES) {
    if (rule.autocomplete && rule.autocomplete.length && autocomplete) {
      // autocomplete can contain multiple tokens; match any exact token.
      const tokens = autocomplete.split(/\s+/).filter(Boolean);
      if (rule.autocomplete.some((t) => tokens.includes(normalizeText(t)))) {
        // "url" autocomplete is ambiguous (linkedin/github/portfolio), so use keywords.
        if (normalizeText(rule.autocomplete[0]) !== 'url') {
          return rule.key;
        }
      }
    }
  }

  // Keyword pass. More specific rules are ordered earlier.
  for (const rule of RESUME_FIELD_RULES) {
    for (const keyword of rule.keywords || []) {
      if (hasKeyword(combined, keyword)) {
        return rule.key;
      }
    }
  }

  return '-';
}
