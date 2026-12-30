import * as React from 'react';
import styles from './ProductExplorer.module.scss';
import type { IFeature, IProduct } from '../model';
import { GLYPHS, glyphFor, NAMED } from './glyphs';

/** Exposes a product's color to the stylesheet as --c. */
export const colorOf = (product: { color: string }): React.CSSProperties => ({ ['--c' as string]: product.color });

/** Exposes the color of a category's line to the stylesheet as --l. The palette itself lives in the stylesheet. */
export const lineOf = (index: number): React.CSSProperties => ({ ['--l' as string]: `var(--l${Math.max(index, 0) % 8})` });

/** One glyph of the icon family, by name. Renders nothing for an unknown name. Always decoration next to a text. */
export const Glyph: React.FC<{ name?: string }> = ({ name }) => {
  const glyph: [string, string?] | undefined = name ? GLYPHS[NAMED[name] || name] : undefined;
  return glyph ? (
    <svg className={styles.glyph} viewBox="0 0 24 24" aria-hidden="true">
      <path d={glyph[0]} pathLength={1} />
      {glyph[1] && <path d={`M${glyph[1].split(',').join('h.01M')}h.01`} />}
    </svg>
  ) : null;
};

export interface IIconSource { iconText: string; color: string; iconUrl?: string; title?: string; category?: string; tagline?: string; goals?: string[] }

/**
 * The sign of a product: its own image when the list has one, otherwise a glyph that shows what the product is for,
 * otherwise its letters. `glyph` names one directly.
 */
export const Icon: React.FC<{ product: IIconSource; glyph?: string }> = ({ product, glyph }) => {
  const name: string | undefined = glyph || glyphFor(product.title || '', product.category || '', product.tagline || '', (product.goals || []).join(' '));
  const kind: string = product.iconUrl ? 'image' : name || 'letters';
  return (
    <span className={`${styles.icon} ${product.iconUrl ? styles.image : ''}`} style={colorOf(product)} data-glyph={kind} aria-hidden="true">
      {product.iconUrl ? <img src={product.iconUrl} alt="" /> : name ? <Glyph name={name} /> : product.iconText}
    </span>
  );
};

export const Badge: React.FC<{ text: string; tone?: 'good' | 'info' | 'warn'; glyph?: string }> = ({ text, tone, glyph }) => (
  <span className={`${styles.badge} ${tone ? styles[tone] : ''}`}><Glyph name={glyph} />{text}</span>
);

/** Marks the searched words inside a text. */
export const Highlight: React.FC<{ text: string; words: string[] }> = ({ text, words }) => {
  if (!words.length) return <>{text}</>;
  const pattern: string = words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  // The words are escaped above, so the pattern can only match literally.
  // eslint-disable-next-line @rushstack/security/no-unsafe-regexp
  return <>{text.split(new RegExp(`(${pattern})`, 'ig')).map((part, i) => i % 2 ? <mark key={i}>{part}</mark> : part)}</>;
};

export const Dialog: React.FC<React.PropsWithChildren<{ label: string; wide?: boolean; style?: React.CSSProperties; onClose: () => void }>> = ({ label, wide, style, onClose, children }) => {
  const ref = React.useRef<HTMLDialogElement>(null);
  React.useEffect(() => {
    const dialog: HTMLDialogElement | null = ref.current;
    const opener: Element | null = document.activeElement;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`${styles.dialog} ${wide ? styles.wide : ''}`}
      style={style}
      aria-label={label}
      onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className={styles.dialogBody}>
        <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" /></svg>
        </button>
        {children}
      </div>
    </dialog>
  );
};

export const FeatureItem: React.FC<{ feature: IFeature; level: 'h3' | 'h4'; words?: string[]; product?: IProduct; line?: number; onOpen?: () => void }> =
  ({ feature, level: Heading, words = [], product, line, onOpen }) => (
    <li className={styles.feature} style={line === undefined ? undefined : lineOf(line)}>
      {product && (
        <button type="button" className={styles.featureProduct} onClick={onOpen}>
          <Icon product={product} />{product.title}
        </button>
      )}
      <Heading><Highlight text={feature.title} words={words} /></Heading>
      <div className={styles.badges}>
        {feature.popular && <Badge text="Popular" tone="info" />}
        {feature.status !== 'Available' && <Badge text={feature.status} tone="info" />}
        {feature.license !== 'Included' && <Badge text={feature.license} tone="warn" />}
      </div>
      <p><Highlight text={feature.description} words={words} /></p>
      {feature.howTo && <p className={styles.howTo}><b>Try it:</b> <Highlight text={feature.howTo} words={words} /></p>}
      {feature.learnUrl && <a href={feature.learnUrl} target="_blank" rel="noopener noreferrer">Learn more about {feature.title}</a>}
    </li>
  );
