import * as React from 'react';
import styles from './ProductExplorer.module.scss';
import { isOpen, type IFeatureRequest } from '../model';
import { Glyph } from './parts';
import { RequestStatus } from './RequestList';

export interface IMyRequestsProps {
  /** First name for the greeting, or '' to greet without one. */
  name: string;
  /** The person's own requests, newest first. Never anyone else's. */
  requests: IFeatureRequest[];
  updated: number[];
  onSeen: (id: number) => void;
  onOpen: (requestId: number) => void;
  onAll: () => void;
}

const SHOWN: number = 3;

/** A short personal summary above the catalog: what changed, then what is still open. */
export const MyRequests: React.FC<IMyRequestsProps> = ({ name, requests, updated, onSeen, onOpen, onAll }) => {
  const id: string = React.useId();
  const open: number = requests.filter(isOpen).length;
  const order = (r: IFeatureRequest): number => updated.indexOf(r.id) !== -1 ? 0 : isOpen(r) ? 1 : 2;
  const top: IFeatureRequest[] = requests.slice().sort((a, b) => order(a) - order(b) || b.id - a.id).slice(0, SHOWN);
  const news: string = updated.length ? ` and ${updated.length} ${updated.length === 1 ? 'update' : 'updates'}` : '';

  return (
    <section className={styles.mine} aria-labelledby={id}>
      <div className={styles.mineHead}>
        <h3 id={id}>
          <Glyph name="ticket" />
          {open
            ? `${name ? `Hi ${name}, you have` : 'You have'} ${open} open ${open === 1 ? 'request' : 'requests'}${news}`
            : `${name ? `Hi ${name}, your` : 'Your'} requests are all closed${news}`}
        </h3>
        <button type="button" className={styles.linkButton} onClick={onAll}>{requests.length === 1 ? 'Open my request' : `See all ${requests.length} of mine`}</button>
      </div>
      <ul>
        {top.map(r => (
          <li key={r.id}>
            <button type="button" onClick={() => onOpen(r.id)}>
              <b>{r.title}</b>
              <RequestStatus request={r} plain onSeen={updated.indexOf(r.id) !== -1 ? () => onSeen(r.id) : undefined} />
              {r.response && <span className={styles.mineAnswer}>Answer: {r.response}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};
