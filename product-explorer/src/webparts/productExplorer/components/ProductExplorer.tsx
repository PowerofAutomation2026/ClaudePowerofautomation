import * as React from 'react';
import styles from './ProductExplorer.module.scss';
import type { CatalogService } from '../CatalogService';
import { CatalogError, INCLUDED_PRODUCT, SEPARATE_LICENSE, firstName, isNews, newDraft, score, toWords, type ICatalog, type IFeature, type IFeatureRequest, type IProduct, type IRequestDraft } from '../model';
import { Badge, colorOf, Dialog, FeatureItem, Glyph, Highlight, Icon, lineOf } from './parts';
import { glyphFor } from './glyphs';
import { MyRequests } from './MyRequests';
import { useUpdates } from './updates';
import { DisplayMenu } from './DisplayMenu';
import { RequestDialog } from './RequestDialog';
import { RequestList } from './RequestList';
import { SearchBox } from './SearchBox';
import { usePreferences } from './preferences';
import { WorkMap } from './WorkMap';

export interface IProductExplorerProps {
  service: CatalogService;
  heading: string;
  refreshMinutes: number;
  isDark: boolean;
}

type Tab = 'products' | 'goals' | 'features' | 'requests';
const TABS: { key: Tab; label: string }[] = [
  { key: 'products', label: 'Products' },
  { key: 'goals', label: 'I want to…' },
  { key: 'features', label: 'All features' },
  { key: 'requests', label: 'Requests' }
];
const MAX_COMPARE: number = 3;

const licenseTone = (license: string): 'good' | 'warn' => license === INCLUDED_PRODUCT ? 'good' : 'warn';

/** Where the map stops: shown when there is nothing to show. The dashed part hints at asking for a new stop. */
const EndOfLine: React.FC = () => (
  <svg className={styles.endOfLine} viewBox="0 0 240 56" aria-hidden="true">
    <path d="M8 28H132" /><path d="M146 28H206" /><path d="M134 12V44" />
    <circle cx="34" cy="28" r="8" /><circle cx="86" cy="28" r="8" /><circle cx="222" cy="28" r="9" />
  </svg>
);

const ProductExplorer: React.FC<IProductExplorerProps> = ({ service, heading, refreshMinutes, isDark }) => {
  const [catalog, setCatalog] = React.useState<ICatalog>();
  const [error, setError] = React.useState<CatalogError>();
  const [syncedAt, setSyncedAt] = React.useState<Date>();
  const [busy, setBusy] = React.useState<boolean>(false);
  const [tab, setTab] = React.useState<Tab>('products');
  const [query, setQuery] = React.useState<string>('');
  const [category, setCategory] = React.useState<string>('');
  const [includedOnly, setIncludedOnly] = React.useState<boolean>(false);
  const [openId, setOpenId] = React.useState<number>();
  const [compareIds, setCompareIds] = React.useState<number[]>([]);
  const [comparing, setComparing] = React.useState<boolean>(false);
  const [preferences, setPreferences] = usePreferences();
  const [draft, setDraft] = React.useState<IRequestDraft>(newDraft);
  const [requesting, setRequesting] = React.useState<boolean>(false);
  // Which requests to list: undefined follows the person (their own if they have any), a choice wins for the rest of the visit.
  const [mineChoice, setMineChoice] = React.useState<boolean>();
  const [focusRequest, setFocusRequest] = React.useState<number>();
  const resultsId: string = React.useId();
  const request = React.useRef<number>(0);
  const lastTry = React.useRef<number>(0);

  const sync = React.useCallback(async (): Promise<void> => {
    const current: number = ++request.current;
    lastTry.current = Date.now();
    setBusy(true);
    try {
      const next: ICatalog = await service.load();
      if (current !== request.current) return;
      setCatalog(next);
      setSyncedAt(new Date());
      setError(undefined);
    } catch (e) {
      if (current !== request.current) return;
      setError(e instanceof CatalogError ? e : new CatalogError('other', 'SharePoint could not be reached.'));
    }
    setBusy(false);
  }, [service]);

  // Keep in step with the lists: on load, on a timer while visible, and when the user comes back to the tab.
  React.useEffect(() => {
    setCatalog(undefined);
    const interval: number = refreshMinutes * 60000;
    const syncIfDue = (): void => {
      if (!document.hidden && Date.now() - lastTry.current >= interval) sync().catch(() => undefined);
    };
    sync().catch(() => undefined);
    const timer: number = window.setInterval(syncIfDue, 15000);
    document.addEventListener('visibilitychange', syncIfDue);
    return () => {
      request.current++;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', syncIfDue);
    };
  }, [sync, refreshMinutes]);

  const dark: boolean = preferences.theme === 'auto' ? isDark : preferences.theme === 'dark';
  const rootClass: string = [
    styles.explorer, dark && styles.dark, preferences.contrast && styles.contrast, preferences.calm && styles.calm,
    preferences.size !== 'normal' && styles[preferences.size]
  ].filter(c => !!c).join(' ');

  const own: IFeatureRequest[] = React.useMemo(() => (catalog?.requests || []).filter(r => r.mine), [catalog]);
  const { updated, markSeen } = useUpdates(catalog?.user && `productExplorer.seen:${catalog.siteUrl}:${catalog.user.id}`, own);

  if (!catalog) {
    return (
      <section className={rootClass}>
        {error ? (
          <div className={styles.empty} role="alert">
            <EndOfLine />
            <h2>{error.kind === 'missing' ? 'Almost ready' : error.kind === 'denied' ? 'You need access' : 'Something went wrong'}</h2>
            <p>{error.message}</p>
            {error.kind === 'missing' && <p>Run <code>Deploy-ProductExplorer.ps1</code> for this site, or choose the right site in the web part settings.</p>}
            {error.kind === 'denied' && <p>Ask the site owner to give you read access.</p>}
            <button type="button" className={styles.primary} onClick={sync} disabled={busy}>Try again</button>
          </div>
        ) : (
          <div className={styles.empty} role="status">
            <svg className={styles.loader} viewBox="0 0 120 56" aria-hidden="true">
              <path d="M10 42H42L66 16H110" pathLength={1} /><circle cx="10" cy="42" r="6" /><circle cx="54" cy="29" r="6" /><circle cx="110" cy="16" r="6" />
            </svg>
            Drawing the map…
          </div>
        )}
      </section>
    );
  }

  const { products, features, requests = [] } = catalog;
  const words: string[] = toWords(query);
  const productById: Map<number, IProduct> = new Map(products.map(p => [p.id, p]));
  const featuresOf = (id: number): IFeature[] => features.filter(f => f.productId === id);
  const categories: string[] = products.map(p => p.category).filter((c, i, all) => all.indexOf(c) === i);
  const activeCategory: string = categories.indexOf(category) === -1 ? '' : category;
  const lineIndex = (p: IProduct): number => categories.indexOf(p.category);
  const inScope = (p: IProduct): boolean => !activeCategory || p.category === activeCategory;

  const usable = (p: IProduct): boolean => inScope(p) && (!includedOnly || p.license !== SEPARATE_LICENSE);

  // Best matches first. When nothing matches exactly, allow one typing mistake per word.
  const pick = <T,>(items: T[], texts: (item: T) => string[]): { items: T[]; fuzzy: boolean } => {
    if (!words.length) return { items, fuzzy: false };
    const rank = (fuzzy: boolean): T[] => items
      .map((item, index) => ({ item, index, rank: score(words, texts(item), fuzzy) }))
      .filter(r => r.rank > 0)
      .sort((a, b) => b.rank - a.rank || a.index - b.index)
      .map(r => r.item);
    const exact: T[] = rank(false);
    return exact.length ? { items: exact, fuzzy: false } : { items: rank(true), fuzzy: true };
  };
  const productHits = pick(products.filter(usable), p =>
    [p.title, p.goals.join(' '), p.tagline, `${p.description} ${p.category}`, featuresOf(p.id).map(f => `${f.title} ${f.description}`).join(' ')]);
  const goalHits = pick(
    products.filter(usable).reduce<{ goal: string; product: IProduct }[]>((all, product) => all.concat(product.goals.map(goal => ({ goal, product }))), []),
    g => [g.goal, g.product.title]);
  const featureHits = pick(
    features.filter(f => inScope(productById.get(f.productId) as IProduct) && (!includedOnly || f.license === 'Included')),
    f => [f.title, f.description, f.howTo, (productById.get(f.productId) as IProduct).title]);
  const shownProducts: IProduct[] = productHits.items;
  const shownGoals: { goal: string; product: IProduct }[] = goalHits.items;
  const shownFeatures: IFeature[] = featureHits.items;
  const requestTexts = (r: IFeatureRequest): string[] => [r.title, r.productName, r.description, r.status, r.requestType];
  const mineOnly: boolean = mineChoice ?? own.length > 0;
  const everyHits = pick(requests, requestTexts);
  const mineHits = pick(own, requestTexts);
  const requestHits = mineOnly ? mineHits : everyHits;
  const shownRequests: IFeatureRequest[] = requestHits.items;
  const news: IFeature[] = features.filter(f => isNews(f)).slice(0, 6);
  const counts: Record<Tab, number> = { products: shownProducts.length, goals: shownGoals.length, features: shownFeatures.length, requests: shownRequests.length };
  const fuzzy: boolean = { products: productHits, goals: goalHits, features: featureHits, requests: requestHits }[tab].fuzzy && counts[tab] > 0;
  const nouns: Record<Tab, string> = { products: 'products', goals: 'tasks', features: 'features', requests: 'requests' };
  const tabCounts: Record<Tab, number> = { ...counts, requests: everyHits.items.length };
  const filtered: boolean = !!words.length || (tab !== 'requests' && (!!activeCategory || includedOnly));

  // Without a search, products hang on the line of their category. A search puts the best match first instead.
  const lines: { name: string; stops: IProduct[] }[] = words.length ? [{ name: '', stops: shownProducts }]
    : categories.map(name => ({ name, stops: shownProducts.filter(p => p.category === name) })).filter(l => l.stops.length > 0);
  let cardIndex: number = 0;

  const opened: IProduct | undefined = openId === undefined ? undefined : productById.get(openId);
  const compared: IProduct[] = compareIds.map(id => productById.get(id)).filter((p): p is IProduct => !!p);
  const toggleCompare = (id: number): void =>
    setCompareIds(ids => ids.indexOf(id) !== -1 ? ids.filter(i => i !== id) : ids.length < MAX_COMPARE ? [...ids, id] : ids);
  const clearFilters = (): void => { setQuery(''); setCategory(''); setIncludedOnly(false); setMineChoice(false); };
  /** Goes to one request and makes sure no search or filter hides it. */
  const openRequest = (id: number, mine: boolean): void => {
    if (!(mine ? mineHits : everyHits).items.some(r => r.id === id)) setQuery('');
    setMineChoice(mine);
    setTab('requests');
    setFocusRequest(id);
  };
  const seeRequests = (mine: boolean): void => { setMineChoice(mine); setTab('requests'); };
  const alsoRequested: React.ReactNode = words.length > 0 && tab !== 'requests' && everyHits.items.length > 0 && (
    <button type="button" className={styles.also} onClick={() => seeRequests(false)}>
      <Glyph name="ticket" />See {everyHits.items.length} matching {everyHits.items.length === 1 ? 'request' : 'requests'}
    </button>
  );
  const startRequest = (start: Partial<IRequestDraft> = {}): void => {
    setOpenId(undefined);
    setDraft(current => ({ ...current, ...start }));
    setRequesting(true);
  };

  return (
    <section className={rootClass}>
      <a className={styles.skip} href={`#${resultsId}`} onClick={e => { e.preventDefault(); document.getElementById(resultsId)?.focus(); }}>Skip to results</a>
      <header className={styles.hero}>
        <div className={styles.heroTop}>
          <p className={styles.eyebrow}>
            <svg viewBox="0 0 28 16" aria-hidden="true"><path d="M3 12h8l6-8h8" /><circle cx="3" cy="12" r="2" /><circle cx="25" cy="4" r="2" /></svg>
            Your map of work tools
          </p>
          <DisplayMenu preferences={preferences} isDark={dark} onChange={setPreferences} />
        </div>
        <div className={styles.heroText}>
          <h2>{heading}</h2>
          <p>Find your way around {products.length} products and {features.length} features, in plain language.</p>
          <SearchBox catalog={catalog} value={query} onChange={setQuery} onOpen={setOpenId} onOpenRequest={id => openRequest(id, false)} />
          {catalog.canRequest && (
            <div className={styles.callout}>
              <i aria-hidden="true" />
              <span>Not on the map yet?</span>
              <button type="button" className={styles.bright} onClick={() => startRequest()}>Request a feature</button>
            </div>
          )}
        </div>
        <WorkMap products={products} categories={categories} lit={filtered && tab !== 'requests' ? shownProducts.map(p => p.id) : undefined} onOpen={setOpenId} />
        <div className={styles.rails} aria-hidden="true">{categories.slice(0, 8).map((c, i) => <i key={c} style={lineOf(i)} />)}</div>
      </header>

      {own.length > 0 && tab !== 'requests' && !words.length && (
        <MyRequests name={firstName(catalog.user?.name || '')} requests={own} updated={updated} onSeen={markSeen} onOpen={id => openRequest(id, true)} onAll={() => seeRequests(true)} />
      )}

      <div className={styles.bar}>
        <div className={styles.tabs} role="group" aria-label="View">
          {TABS.filter(t => t.key !== 'requests' || catalog.requests).map(t => (
            <button type="button" key={t.key} aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>
              <Glyph name={t.key} />{t.label} <span>{tabCounts[t.key]}</span>
            </button>
          ))}
        </div>
        <div className={styles.sync}>
          <span role="status">
            {busy ? 'Syncing…' : error ? 'Could not sync. Showing the last copy.' : syncedAt ? `Synced ${syncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
          </span>
          <button type="button" className={styles.quiet} onClick={sync} disabled={busy}>Refresh</button>
          {catalog.canEdit && <a href={catalog.productsListUrl} target="_blank" rel="noopener noreferrer">Edit products</a>}
          {catalog.canEdit && <a href={catalog.featuresListUrl} target="_blank" rel="noopener noreferrer">Edit features</a>}
          {catalog.canEdit && catalog.requests && <a href={catalog.requestsListUrl} target="_blank" rel="noopener noreferrer">Manage requests</a>}
        </div>
      </div>

      {tab === 'requests' ? (
        <div className={styles.chips} role="group" aria-label="Filters">
          <button type="button" aria-pressed={!mineOnly} onClick={() => setMineChoice(false)}>Everyone’s requests <span>{everyHits.items.length}</span></button>
          <button type="button" aria-pressed={mineOnly} onClick={() => setMineChoice(true)}>My requests <span>{mineHits.items.length}</span></button>
        </div>
      ) : <div className={styles.chips} role="group" aria-label="Filters">
        <button type="button" aria-pressed={!activeCategory} onClick={() => setCategory('')}>Everything</button>
        {categories.map((c, i) => (
          <button type="button" key={c} style={lineOf(i)} aria-pressed={activeCategory === c} onClick={() => setCategory(activeCategory === c ? '' : c)}>
            {glyphFor(c) ? <Glyph name={glyphFor(c)} /> : <i aria-hidden="true" />}{c}
          </button>
        ))}
        <label><input type="checkbox" checked={includedOnly} onChange={e => setIncludedOnly(e.target.checked)} /> No extra license</label>
      </div>}

      <p id={resultsId} tabIndex={-1} role="status" className={filtered ? styles.summary : styles.hiddenText}>
        {counts[tab]} {counts[tab] === 1 ? nouns[tab].slice(0, -1) : nouns[tab]} found{fuzzy ? '. No exact match, so these are close ones.' : ''}
      </p>
      {counts[tab] > 0 && alsoRequested}

      {tab === 'products' && !filtered && news.length > 0 && (
        <div className={styles.news}>
          <h3><i aria-hidden="true" />What’s new</h3>
          <ul className={styles.featureGrid}>
            {news.map(f => <FeatureItem key={f.id} level="h4" feature={f} product={productById.get(f.productId)} line={lineIndex(productById.get(f.productId) as IProduct)} onOpen={() => setOpenId(f.productId)} />)}
          </ul>
        </div>
      )}

      {counts[tab] === 0 && (
        <div className={styles.empty}>
          <EndOfLine />
          <h3>Nothing matches</h3>
          <p>The map ends here. Try a simpler word, or clear the filters.{alsoRequested ? ' Someone has asked for something like it, though.' : ''}</p>
          <div className={styles.center}>
            {alsoRequested}
            <button type="button" className={styles.primary} onClick={clearFilters}>Clear filters</button>
            {catalog.canRequest && <button type="button" className={styles.quiet} onClick={() => startRequest(query.trim() ? { title: query.trim() } : {})}>Request it instead</button>}
          </div>
        </div>
      )}

      {tab === 'products' && <div className={styles.lines}>{lines.map((line, index) => (
        <div key={line.name} className={styles.line} style={line.name ? { ...lineOf(categories.indexOf(line.name)), ['--n' as string]: line.stops.length } : { ['--l' as string]: 'var(--text)', ['--n' as string]: 99 }}>
          {line.name && (
            <p className={styles.lineName} id={`${resultsId}-${index}`}>
              <i aria-hidden="true" /><Glyph name={glyphFor(line.name)} />{line.name} line <span>{line.stops.length} {line.stops.length === 1 ? 'product' : 'products'}</span>
            </p>
          )}
          <ul className={styles.grid} aria-labelledby={line.name ? `${resultsId}-${index}` : undefined} aria-label={line.name ? undefined : 'Products'}>
            {line.stops.map(p => {
              const selected: boolean = compareIds.indexOf(p.id) !== -1;
              return (
                <li
                  key={p.id}
                  className={`${styles.card} ${selected ? styles.selected : ''}`}
                  style={{ ...colorOf(p), animationDelay: `${Math.min(cardIndex++, 14) * 35}ms` }}
                >
                  <i className={styles.stop} aria-hidden="true" />
                  <div className={styles.cardMain}>
                    <Icon product={p} />
                    <h3><button type="button" onClick={() => setOpenId(p.id)}><Highlight text={p.title} words={words} /></button></h3>
                    <p><Highlight text={p.tagline} words={words} /></p>
                    <Badge text={p.license} tone={licenseTone(p.license)} />
                  </div>
                  <div className={styles.cardFoot}>
                    <span>{featuresOf(p.id).length} features</span>
                    <label>
                      <input
                        type="checkbox"
                        checked={selected}
                        disabled={!selected && compared.length >= MAX_COMPARE}
                        onChange={() => toggleCompare(p.id)}
                        aria-label={`Compare ${p.title}`}
                      /> Compare
                    </label>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ))}</div>}

      {tab === 'goals' && (
        <ul className={styles.goals}>
          {shownGoals.map(({ goal, product }) => (
            <li key={`${product.id}-${goal}`} style={lineOf(lineIndex(product))}>
              <button type="button" onClick={() => setOpenId(product.id)}>
                <span className={styles.goal}><Highlight text={goal} words={words} /></span>
                <i aria-hidden="true" />
                <span className={styles.goalProduct}><Icon product={product} />{product.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {tab === 'features' && (
        <ul className={styles.featureGrid}>
          {shownFeatures.map(f => <FeatureItem key={f.id} level="h3" words={words} feature={f} product={productById.get(f.productId)} line={lineIndex(productById.get(f.productId) as IProduct)} onOpen={() => setOpenId(f.productId)} />)}
        </ul>
      )}

      {tab === 'requests' && <RequestList requests={shownRequests} words={words} focusId={focusRequest} onFocusDone={() => setFocusRequest(undefined)} updated={updated} onSeen={markSeen} />}

      <p className={styles.note}>What you can use depends on your organization’s Microsoft 365 plan. Ask IT if you are unsure.</p>

      {compared.length > 0 && (
        <div className={styles.compareBar} role="region" aria-label="Compare products">
          <span>{compared.map(p => <span key={p.id}><Icon product={p} />{p.title}</span>)}</span>
          <button type="button" className={styles.quiet} onClick={() => setCompareIds([])}>Clear</button>
          <button type="button" className={styles.primary} disabled={compared.length < 2} onClick={() => setComparing(true)}>
            {compared.length < 2 ? 'Pick one more' : 'Compare'}
          </button>
        </div>
      )}

      {comparing && compared.length > 1 && (
        <Dialog label="Compare products" wide onClose={() => setComparing(false)}>
          <h2>Compare products</h2>
          <div className={styles.tableWrap}>
            <table>
              <thead><tr><td aria-label="Aspect" />{compared.map(p => <th key={p.id} scope="col"><Icon product={p} />{p.title}</th>)}</tr></thead>
              <tbody>
                <tr><th scope="row">In short</th>{compared.map(p => <td key={p.id}>{p.description}</td>)}</tr>
                <tr><th scope="row">Use it to</th>{compared.map(p => <td key={p.id}>{p.goals.join('; ')}</td>)}</tr>
                <tr><th scope="row">License</th>{compared.map(p => <td key={p.id}>{p.license}</td>)}</tr>
                <tr><th scope="row">Features</th>{compared.map(p => <td key={p.id}><ul>{featuresOf(p.id).map(f => <li key={f.id}>{f.title}</li>)}</ul></td>)}</tr>
              </tbody>
            </table>
          </div>
        </Dialog>
      )}

      {opened && (
        <Dialog label={opened.title} style={{ ...colorOf(opened), ...lineOf(lineIndex(opened)) }} onClose={() => setOpenId(undefined)}>
          <div className={styles.detailHead}>
            <Icon product={opened} />
            <div><p>{opened.category} line</p><h2>{opened.title}</h2><p>{opened.tagline}</p></div>
          </div>
          {products.filter(p => p.category === opened.category).length > 1 && (
            <div className={styles.hop} role="group" aria-label={`Products on the ${opened.category} line`}>
              {products.filter(p => p.category === opened.category).map(p => (
                <button type="button" key={p.id} aria-current={p.id === opened.id ? 'true' : undefined} onClick={() => setOpenId(p.id)}>{p.title}</button>
              ))}
            </div>
          )}
          <p className={styles.lead}>{opened.description}</p>
          {opened.license && <Badge text={opened.license} tone={licenseTone(opened.license)} />}
          <div className={styles.actions}>
            {opened.openUrl && <a className={styles.primary} href={opened.openUrl} target="_blank" rel="noopener noreferrer">Open {opened.title}</a>}
            {opened.learnUrl && <a className={styles.quiet} href={opened.learnUrl} target="_blank" rel="noopener noreferrer">Help and training</a>}
            {catalog.canRequest && <button type="button" className={styles.quiet} onClick={() => startRequest({ productType: 'Microsoft', productName: opened.title })}>Request a feature</button>}
          </div>
          <h3>What you can do</h3>
          <ul className={styles.featureList}>{featuresOf(opened.id).map(f => <FeatureItem key={f.id} level="h4" feature={f} />)}</ul>
          {featuresOf(opened.id).length === 0 && <p>No features have been added yet.</p>}
        </Dialog>
      )}

      {requesting && (
        <RequestDialog
          catalog={catalog}
          draft={draft}
          onChange={change => setDraft(current => ({ ...current, ...change }))}
          onSubmit={async () => {
            const id: number = await service.submit(draft);
            setDraft(newDraft());
            sync().catch(() => undefined);
            return id;
          }}
          onClose={() => setRequesting(false)}
          onFollow={() => { setRequesting(false); clearFilters(); seeRequests(true); }}
        />
      )}
    </section>
  );
};

export default ProductExplorer;
