import * as React from 'react';
import styles from './ProductExplorer.module.scss';
import { score, toWords, type ICatalog, type IFeatureRequest, type IProduct } from '../model';
import { Glyph, Highlight, Icon } from './parts';

interface ISuggestion { key: string; kind: 'Goal' | 'Product' | 'Feature' | 'Request'; text: string; product?: IProduct; request?: IFeatureRequest; rank: number }

const SHOWN: number = 7;
const REQUESTS_KEPT: number = 2;

export interface ISearchBoxProps {
  catalog: ICatalog;
  value: string;
  onChange: (value: string) => void;
  onOpen: (productId: number) => void;
  onOpenRequest: (requestId: number) => void;
}

const POPULAR: string[] = ['share a file', 'survey', 'approval', 'take notes'];

function suggest(catalog: ICatalog, words: string[]): ISuggestion[] {
  if (!words.length) return [];
  const find = (fuzzy: boolean): ISuggestion[] => {
    const all: ISuggestion[] = [];
    catalog.products.forEach(product => {
      all.push({ key: `p${product.id}`, kind: 'Product', text: product.title, product, rank: 1.3 * score(words, [product.title, product.tagline], fuzzy) });
      product.goals.forEach(goal => all.push({ key: `g${product.id}-${goal}`, kind: 'Goal', text: goal, product, rank: 1.1 * score(words, [goal, product.title], fuzzy) }));
      catalog.features.filter(f => f.productId === product.id).forEach(f =>
        all.push({ key: `f${f.id}`, kind: 'Feature', text: f.title, product, rank: score(words, [f.title, f.description], fuzzy) }));
    });
    (catalog.requests || []).forEach(request =>
      all.push({ key: `r${request.id}`, kind: 'Request', text: request.title, request, rank: 0.45 * score(words, [request.title, request.productName, request.description, request.status], fuzzy) })); // four texts score twice as high as two
    // Best first. Requests never take more than their share while products and features match, and are never crowded out entirely.
    const hits: ISuggestion[] = all.filter(s => s.rank > 0).sort((a, b) => b.rank - a.rank);
    const requests: ISuggestion[] = hits.filter(s => s.kind === 'Request');
    const others: ISuggestion[] = hits.filter(s => s.kind !== 'Request').slice(0, SHOWN - Math.min(requests.length, REQUESTS_KEPT));
    return others.concat(requests.slice(0, SHOWN - others.length)).sort((a, b) => b.rank - a.rank);
  };
  const exact: ISuggestion[] = find(false);
  return exact.length ? exact : find(true);
}

/** Search field with live suggestions, following the ARIA combobox pattern. */
export const SearchBox: React.FC<ISearchBoxProps> = ({ catalog, value, onChange, onOpen, onOpenRequest }) => {
  const [open, setOpen] = React.useState<boolean>(false);
  const [active, setActive] = React.useState<number>(-1);
  const input = React.useRef<HTMLInputElement>(null);
  const id: string = React.useId();
  const words: string[] = React.useMemo(() => toWords(value), [value]);
  const suggestions: ISuggestion[] = React.useMemo(() => suggest(catalog, words), [catalog, words]);
  const expanded: boolean = open && suggestions.length > 0;
  const current: number = active < suggestions.length ? active : -1;

  // Ctrl+K jumps to the search field, unless the person is typing somewhere else.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target: HTMLElement | null = e.target instanceof HTMLElement ? e.target : null;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k' || document.querySelector('dialog[open]')) return;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      e.preventDefault();
      input.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const change = (next: string): void => { onChange(next); setActive(-1); setOpen(true); };
  const choose = (s: ISuggestion): void => {
    setOpen(false);
    setActive(-1);
    if (s.request) onOpenRequest(s.request.id); else if (s.product) onOpen(s.product.id);
  };

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!suggestions.length) return;
      e.preventDefault();
      const step: number = e.key === 'ArrowDown' ? 1 : -1;
      setActive(expanded ? (current + step + suggestions.length + (current === -1 && step === -1 ? 1 : 0)) % suggestions.length : 0);
      setOpen(true);
    } else if (e.key === 'Enter') {
      e.preventDefault(); // SharePoint pages can sit inside a form
      if (expanded && current !== -1) choose(suggestions[current]); else setOpen(false);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (expanded) setOpen(false); else change('');
    }
  };

  return (
    <div className={styles.search} role="search">
      <div className={styles.searchField}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="M13 13l4.5 4.5" /></svg>
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label={catalog.requests ? 'Search products, features, tasks and requests' : 'Search products, features and tasks'}
          aria-expanded={expanded}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={expanded && current !== -1 ? `${id}-${current}` : undefined}
          autoComplete="off"
          placeholder="What do you want to do?"
          value={value}
          onChange={e => change(e.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
        {value ? (
          <button type="button" className={styles.clear} aria-label="Clear search" onClick={() => { change(''); input.current?.focus(); }}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" /></svg>
          </button>
        ) : <kbd>Ctrl K</kbd>}
      </div>
      <ul id={`${id}-list`} role="listbox" aria-label="Suggestions" className={styles.suggestions} hidden={!expanded}>
        {expanded && suggestions.map((s, i) => (
          // Keyboard use goes through the input, as the combobox pattern prescribes.
          <li
            key={s.key}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === current}
            onMouseDown={e => e.preventDefault()}
            onMouseEnter={() => setActive(i)}
            onClick={() => choose(s)}
          >
            {s.product ? <Icon product={s.product} /> : <span className={styles.ticketIcon} aria-hidden="true"><Glyph name="ticket" /></span>}
            <span className={styles.suggestionText}><Highlight text={s.text} words={words} /></span>
            <span className={styles.suggestionKind}>
              {s.request ? `Request for ${s.request.productName}, ${s.request.status.toLowerCase()}` : s.kind === 'Product' ? 'Product' : `${s.kind} in ${s.product?.title}`}
            </span>
          </li>
        ))}
      </ul>
      <div className={styles.popular}>
        <span>Popular:</span>
        {POPULAR.map(p => <button type="button" key={p} onClick={() => { onChange(p); setOpen(false); }}>{p}</button>)}
      </div>
    </div>
  );
};
