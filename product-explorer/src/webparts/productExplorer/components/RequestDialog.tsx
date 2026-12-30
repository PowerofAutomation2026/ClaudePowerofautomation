import * as React from 'react';
import styles from './ProductExplorer.module.scss';
import { IMPACTS, REQUEST_TYPES, score, toWords, type ICatalog, type IFeatureRequest, type IRequestDraft, type ProductType } from '../model';
import { Badge, colorOf, Dialog, Icon } from './parts';
import { statusTone } from './RequestList';

export interface IRequestDialogProps {
  catalog: ICatalog;
  draft: IRequestDraft;
  onChange: (change: Partial<IRequestDraft>) => void;
  onSubmit: () => Promise<number>;
  onClose: () => void;
  onFollow: () => void;
}

const SOURCES: { type: ProductType; label: string }[] = [
  { type: 'Microsoft', label: 'Microsoft' },
  { type: 'Third party', label: 'Other companies' },
  { type: 'Other', label: 'Not listed' }
];

/** Two short steps: pick the product, then describe the wish. The draft lives in the parent, so closing loses nothing. */
export const RequestDialog: React.FC<IRequestDialogProps> = ({ catalog, draft, onChange, onSubmit, onClose, onFollow }) => {
  const [step, setStep] = React.useState<1 | 2 | 3>(draft.productName ? 2 : 1);
  const [filter, setFilter] = React.useState<string>('');
  const [problem, setProblem] = React.useState<{ field: 'product' | 'title' | 'description' | 'send'; text: string }>();
  const [sending, setSending] = React.useState<boolean>(false);
  const [sent, setSent] = React.useState<{ id: number; product: string }>();
  const heading = React.useRef<HTMLHeadingElement>(null);
  const id: string = React.useId();
  const firstStep = React.useRef<number>(step);

  // Move focus with the step, so keyboard and screen reader users follow along.
  React.useEffect(() => {
    if (step !== firstStep.current) { firstStep.current = 0; heading.current?.focus(); }
  }, [step]);

  const words: string[] = toWords(filter);
  const choices: { key: string; title: string; note: string; iconText: string; iconUrl?: string; color: string }[] =
    (draft.productType === 'Microsoft'
      ? catalog.products.map(p => ({ key: `m${p.id}`, title: p.title, note: p.category, iconText: p.iconText, iconUrl: p.iconUrl, color: p.color }))
      : catalog.thirdParty.map(p => ({ key: `t${p.id}`, title: p.title, note: p.vendor, iconText: p.iconText, color: p.color })))
      .filter(c => !words.length || score(words, [c.title, c.note], true) > 0);

  const wanted: string[] = toWords(draft.title);
  const similar: IFeatureRequest[] = (catalog.requests || [])
    .filter(r => r.productName.toLowerCase() === draft.productName.trim().toLowerCase() && r.status !== 'Declined')
    .map(r => ({ r, hits: wanted.filter(w => w.length > 2 && r.title.toLowerCase().indexOf(w) !== -1).length }))
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 3)
    .map(x => x.r);

  const next = (): void => {
    if (!draft.productName.trim()) {
      setProblem({ field: 'product', text: draft.productType === 'Other' ? 'Enter the name of the product.' : 'Choose a product to continue.' });
      document.getElementById(draft.productType === 'Other' ? `${id}-name` : `${id}-filter`)?.focus();
      return;
    }
    setProblem(undefined);
    setStep(2);
  };

  const send = async (): Promise<void> => {
    if (sending) return;
    const missing: 'title' | 'description' | undefined = !draft.title.trim() ? 'title' : !draft.description.trim() ? 'description' : undefined;
    if (missing) {
      setProblem({ field: missing, text: missing === 'title' ? 'Give your request a short title.' : 'Tell us what you would like to do.' });
      document.getElementById(`${id}-${missing}`)?.focus();
      return;
    }
    setProblem(undefined);
    setSending(true);
    const product: string = draft.productName.trim();
    try {
      setSent({ id: await onSubmit(), product });
      setStep(3);
    } catch (e) {
      setProblem({ field: 'send', text: e instanceof Error ? e.message : 'The request could not be sent. Please try again.' });
    }
    setSending(false);
  };

  const errorFor = (field: string): React.ReactNode =>
    problem?.field === field && <p className={styles.error} id={`${id}-error`} role="alert">{problem.text}</p>;
  const invalid = (field: string): { 'aria-invalid'?: true; 'aria-describedby'?: string } =>
    problem?.field === field ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } : {};

  return (
    <Dialog label="Request a feature" onClose={onClose}>
      {step < 3 && (
        <div className={styles.progress} aria-hidden="true"><i className={styles.reached} /><i className={step === 2 ? styles.reached : ''} /><i /></div>
      )}

      {step === 1 && (
        <div className={styles.form}>
          <h2 ref={heading} tabIndex={-1}><span className={styles.hiddenText}>Step 1 of 2: </span>Which product is it about?</h2>
          <div className={styles.tabs} role="group" aria-label="Product source">
            {SOURCES.map(s => (
              <button
                type="button"
                key={s.type}
                aria-pressed={draft.productType === s.type}
                onClick={() => { if (draft.productType !== s.type) { onChange({ productType: s.type, productName: '' }); setFilter(''); setProblem(undefined); } }}
              >{s.label}</button>
            ))}
          </div>
          {draft.productType === 'Other' ? (
            <div>
              <label htmlFor={`${id}-name`}>Product name</label>
              <input id={`${id}-name`} type="text" maxLength={100} value={draft.productName} onChange={e => onChange({ productName: e.target.value })} {...invalid('product')} />
            </div>
          ) : (
            <>
              <div>
                <label htmlFor={`${id}-filter`}>Find a product</label>
                <input id={`${id}-filter`} type="text" autoComplete="off" value={filter} onChange={e => setFilter(e.target.value)} {...invalid('product')} />
              </div>
              <fieldset className={styles.picker}>
                <legend className={styles.hiddenText}>Products</legend>
                {choices.map(c => (
                  <label key={c.key} style={colorOf(c)}>
                    <input type="radio" name={`${id}-product`} checked={draft.productName === c.title} onChange={() => { onChange({ productName: c.title }); setProblem(undefined); }} />
                    <Icon product={c} />
                    <span><b>{c.title}</b><small>{c.note}</small></span>
                  </label>
                ))}
              </fieldset>
              {!choices.length && <p>No product with that name. <button type="button" className={styles.linkButton} onClick={() => onChange({ productType: 'Other', productName: filter.trim() })}>Use “{filter.trim()}” anyway</button></p>}
            </>
          )}
          {errorFor('product')}
          <div className={styles.formFoot}><button type="button" className={styles.primary} onClick={next}>Continue</button></div>
        </div>
      )}

      {step === 2 && (
        <form className={styles.form} noValidate onSubmit={e => { e.preventDefault(); e.stopPropagation(); send().catch(() => undefined); }}>
          <h2 ref={heading} tabIndex={-1}><span className={styles.hiddenText}>Step 2 of 2: </span>What would you like for {draft.productName.trim()}?</h2>
          <fieldset className={styles.options}>
            <legend>Kind of request</legend>
            {REQUEST_TYPES.map(t => (
              <label key={t}><input type="radio" name={`${id}-type`} checked={draft.requestType === t} onChange={() => onChange({ requestType: t })} /> {t}</label>
            ))}
          </fieldset>
          <div>
            <label htmlFor={`${id}-title`}>Short title</label>
            <input id={`${id}-title`} type="text" maxLength={120} required value={draft.title} onChange={e => onChange({ title: e.target.value })} {...invalid('title')} />
            {errorFor('title')}
          </div>
          <div>
            <label htmlFor={`${id}-description`}>What would you like to do, and how would it help?</label>
            <textarea id={`${id}-description`} rows={4} maxLength={4000} required value={draft.description} onChange={e => onChange({ description: e.target.value })} {...invalid('description')} />
            {errorFor('description')}
          </div>
          <fieldset className={styles.options}>
            <legend>Who would benefit?</legend>
            {IMPACTS.map(t => (
              <label key={t}><input type="radio" name={`${id}-impact`} checked={draft.impact === t} onChange={() => onChange({ impact: t })} /> {t}</label>
            ))}
          </fieldset>
          {similar.length > 0 && (
            <div className={styles.similar}>
              <h3>Already requested for {draft.productName.trim()}</h3>
              <ul>{similar.map(r => <li key={r.id}><span>{r.title}</span><Badge text={r.status} tone={statusTone(r.status)} /></li>)}</ul>
            </div>
          )}
          <p className={styles.meta}>Your colleagues can see requests in this app, so leave out private details.</p>
          {errorFor('send')}
          <div className={styles.formFoot}>
            <button type="button" className={styles.quiet} disabled={sending} onClick={() => { setProblem(undefined); setStep(1); }}>Back</button>
            <button type="submit" className={styles.primary} disabled={sending}>{sending ? 'Sending…' : 'Send request'}</button>
          </div>
        </form>
      )}

      {step === 3 && (
        <div className={styles.thanks}>
          <div className={styles.ticket} aria-hidden="true"><span>Request</span><b>No. {sent?.id}</b><span>{sent?.product}</span></div>
          <h2 ref={heading} tabIndex={-1}>Thank you, your request was sent</h2>
          <p>It has number {sent?.id}. You can follow its status under Requests.</p>
          <div className={styles.center}>
            <button type="button" className={styles.primary} onClick={onFollow}>See my requests</button>
            <button type="button" className={styles.quiet} onClick={onClose}>Done</button>
          </div>
        </div>
      )}
    </Dialog>
  );
};
