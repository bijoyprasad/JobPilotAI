import { loadInitialTheme, toggleTheme } from './theme.service.js';

export async function initThemeToggle() {
  await loadInitialTheme();
  const toggle = document.getElementById('themeToggle');
  if (!toggle) return;
  toggle.addEventListener('click', async () => {
    await toggleTheme();
  });
}
