import * as React from 'react';
import styles from './ProductExplorer.module.scss';
import type { IPreferences } from './preferences';

export interface IDisplayMenuProps {
  preferences: IPreferences;
  isDark: boolean;
  onChange: (change: Partial<IPreferences>) => void;
}

const THEMES: [IPreferences['theme'], string][] = [['auto', 'Match page'], ['light', 'Light'], ['dark', 'Dark']];
const SIZES: [IPreferences['size'], string][] = [['normal', 'Normal'], ['large', 'Large'], ['larger', 'Largest']];

/** Light/dark switch plus the accessibility options. */
export const DisplayMenu: React.FC<IDisplayMenuProps> = ({ preferences, isDark, onChange }) => {
  const [open, setOpen] = React.useState<boolean>(false);
  const box = React.useRef<HTMLDivElement>(null);
  const button = React.useRef<HTMLButtonElement>(null);
  const id: string = React.useId();

  React.useEffect(() => {
    if (!open) return undefined;
    const outside = (e: Event): void => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  return (
    <div
      className={styles.display}
      ref={box}
      onKeyDown={e => { if (e.key === 'Escape' && open) { setOpen(false); button.current?.focus(); } }}
    >
      <button type="button" className={styles.glass} onClick={() => onChange({ theme: isDark ? 'light' : 'dark' })}>
        {isDark
          ? <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="3.6" /><path d="M10 1.8v2M10 16.2v2M1.8 10h2M16.2 10h2M4.2 4.2l1.4 1.4M14.4 14.4l1.4 1.4M4.2 15.8l1.4-1.4M14.4 5.6l1.4-1.4" /></svg>
          : <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16.8 12.2A7.2 7.2 0 0 1 7.8 3.2a7.2 7.2 0 1 0 9 9z" /></svg>}
        {isDark ? 'Light mode' : 'Dark mode'}
      </button>
      <button type="button" className={styles.glass} ref={button} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="3.4" r="1.4" /><path d="M3.5 7.2l4.7 1.2h3.6l4.7-1.2M8.2 8.4v4L6.6 18M11.8 8.4v4l1.6 5.6M8.2 12.4h3.6" /></svg>
        Accessibility
      </button>
      <div id={id} className={styles.panel} role="group" aria-label="Accessibility options" hidden={!open}>
        <fieldset>
          <legend>Theme</legend>
          {THEMES.map(([value, label]) => (
            <label key={value}><input type="radio" name={`${id}-theme`} checked={preferences.theme === value} onChange={() => onChange({ theme: value })} /> {label}</label>
          ))}
        </fieldset>
        <fieldset>
          <legend>Text size</legend>
          {SIZES.map(([value, label]) => (
            <label key={value}><input type="radio" name={`${id}-size`} checked={preferences.size === value} onChange={() => onChange({ size: value })} /> {label}</label>
          ))}
        </fieldset>
        <label><input type="checkbox" checked={preferences.contrast} onChange={e => onChange({ contrast: e.target.checked })} /> High contrast</label>
        <label><input type="checkbox" checked={preferences.calm} onChange={e => onChange({ calm: e.target.checked })} /> Reduce motion</label>
      </div>
    </div>
  );
};
