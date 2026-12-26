'use client';
// Light, dark, or Auto (follow the phone or computer). Remembered on this device only.
import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark' | 'auto';
const KEY = 'yardbook-theme';

/**
 * Runs before the page draws, so dark mode never flashes white first.
 * The page a customer opens from WhatsApp is the seller's document, so it always stays light.
 */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('${KEY}');if(location.pathname.indexOf('/doc')===0)t='light';`
  + `if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t);}catch(e){}})();`;

export function readTheme(): Theme {
  try { const t = localStorage.getItem(KEY); return t === 'light' || t === 'dark' ? t : 'auto'; } catch { return 'auto'; }
}

function applyTheme(theme: Theme) {
  try { if (theme === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, theme); } catch { /* still switch for this visit */ }
  if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', theme);
}

const CHOICES: { value: Theme; label: string }[] = [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'auto', label: 'Auto' }];

export function ThemeSwitch() {
  const [theme, setTheme] = useState<Theme>('auto');
  useEffect(() => setTheme(readTheme()), []);
  return (
    <div className="theme-switch">
      <span id="theme-label">Appearance</span>
      <div role="radiogroup" aria-labelledby="theme-label">
        {CHOICES.map((c) => (
          <button key={c.value} type="button" role="radio" aria-checked={theme === c.value}
            onClick={() => { applyTheme(c.value); setTheme(c.value); }}>{c.label}</button>
        ))}
      </div>
      {theme === 'auto' && <small>Follows your phone or computer.</small>}
    </div>
  );
}
