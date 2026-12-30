import * as React from 'react';
import styles from './ProductExplorer.module.scss';
import type { IFeatureRequest } from '../model';
import { Badge, Glyph, Highlight } from './parts';
import { useSeen } from './updates';

export const statusTone = (status: string): 'good' | 'info' | 'warn' | undefined =>
  status === 'Done' ? 'good' : status === 'Planned' || status === 'Under review' ? 'info' : status === 'Declined' ? 'warn' : undefined;

/** The usual journey of a request. Other statuses, such as Declined, only show their badge. */
const JOURNEY: string[] = ['New', 'Under review', 'Planned', 'Done'];

/** Status badge plus how far the request has travelled. `onSeen` is given for a status the person has not seen yet. */
export const RequestStatus: React.FC<{ request: IFeatureRequest; plain?: boolean; onSeen?: () => void }> = ({ request, plain, onSeen }) => {
  const ref = useSeen(onSeen);
  return (
    <span className={styles.badges} ref={ref as React.RefObject<HTMLSpanElement>}>
      <Badge text={onSeen ? `${request.status}, updated` : request.status} tone={statusTone(request.status)} glyph={request.status} />
      {request.mine && !plain && <Badge text="Yours" />}
      {JOURNEY.indexOf(request.status) !== -1 && (
        <span className={styles.track} aria-hidden="true">{JOURNEY.map((step, i) => <i key={step} className={i <= JOURNEY.indexOf(request.status) ? styles.reached : ''} />)}</span>
      )}
    </span>
  );
};

export interface IRequestListProps {
  requests: IFeatureRequest[];
  words: string[];
  /** The request to bring into view and focus, for example after choosing it in the search box. */
  focusId?: number;
  onFocusDone: () => void;
  updated: number[];
  onSeen: (id: number) => void;
}

export const RequestList: React.FC<IRequestListProps> = ({ requests, words, focusId, onFocusDone, updated, onSeen }) => {
  const target = React.useRef<HTMLLIElement>(null);
  const shown: boolean = requests.some(r => r.id === focusId);
  React.useEffect(() => {
    if (!shown || !target.current) return;
    target.current.focus({ preventScroll: true });
    target.current.scrollIntoView({ block: 'center' });
  }, [focusId, shown]);

  return (
    <ul className={styles.featureGrid}>
      {requests.map(r => (
        <li
          key={r.id}
          className={`${styles.feature} ${r.id === focusId ? styles.arrived : ''}`}
          ref={r.id === focusId ? target : undefined}
          tabIndex={r.id === focusId ? -1 : undefined}
          onBlur={r.id === focusId ? onFocusDone : undefined}
        >
          <RequestStatus request={r} onSeen={updated.indexOf(r.id) !== -1 ? () => onSeen(r.id) : undefined} />
          <h3><Highlight text={r.title} words={words} /></h3>
          <p className={styles.meta}><Highlight text={r.productName} words={words} /> · <Glyph name={r.requestType} />{r.requestType} · {r.created.toLocaleDateString()}</p>
          <p><Highlight text={r.description} words={words} /></p>
          {r.response && <p className={styles.howTo}><b>Answer:</b> {r.response}</p>}
        </li>
      ))}
    </ul>
  );
};
