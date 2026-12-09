import { getSetting, setSetting } from '../../core/storage/settings.js';

const STORAGE_KEY = 'theme';

function getSystemTheme() {
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export function applyTheme(theme) {
  const safeTheme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', safeTheme);

  const toggle = document.getElementById('themeToggle');
  if (toggle) {
    const label = safeTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    toggle.setAttribute('aria-label', label);
    toggle.title = safeTheme === 'dark' ? 'Light mode' : 'Dark mode';
  }
  return safeTheme;
}

export async function loadInitialTheme() {
  const stored = await getSetting(STORAGE_KEY);
  const initial = stored === 'dark' || stored === 'light' ? stored : getSystemTheme();
  applyTheme(initial);
  return initial;
}

export async function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  await setSetting(STORAGE_KEY, next);
  return next;
}
