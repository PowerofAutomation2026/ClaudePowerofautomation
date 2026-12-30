import * as React from 'react';

export interface IPreferences {
  theme: 'auto' | 'light' | 'dark';
  size: 'normal' | 'large' | 'larger';
  contrast: boolean;
  calm: boolean;
}

const KEY: string = 'microsoft-product-explorer.preferences';
const DEFAULTS: IPreferences = { theme: 'auto', size: 'normal', contrast: false, calm: false };

function read(): IPreferences {
  try {
    const saved: Partial<IPreferences> = JSON.parse(window.localStorage.getItem(KEY) || '{}');
    return {
      theme: saved.theme === 'light' || saved.theme === 'dark' ? saved.theme : 'auto',
      size: saved.size === 'large' || saved.size === 'larger' ? saved.size : 'normal',
      contrast: saved.contrast === true,
      calm: saved.calm === true
    };
  } catch {
    return DEFAULTS; // Storage can be blocked or damaged; the app works without it.
  }
}

/** Display choices, remembered in this browser. */
export function usePreferences(): [IPreferences, (change: Partial<IPreferences>) => void] {
  const [preferences, setPreferences] = React.useState<IPreferences>(read);
  const update = React.useCallback((change: Partial<IPreferences>): void => {
    setPreferences(current => {
      const next: IPreferences = { ...current, ...change };
      try { window.localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* not remembered, still applied */ }
      return next;
    });
  }, []);
  return [preferences, update];
}
