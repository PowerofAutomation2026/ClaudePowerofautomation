import * as React from 'react';
import styles from './ProductExplorer.module.scss';
import type { IFeatureRequest } from '../model';
import { Badge, Highlight } from './parts';

export const statusTone = (status: string): 'good' | 'info' | 'warn' | undefined =>
  status === 'Done' ? 'good' : status === 'Planned' || status === 'Under review' ? 'info' : status === 'Declined' ? 'warn' : undefined;

export const RequestList: React.FC<{ requests: IFeatureRequest[]; words: string[] }> = ({ requests, words }) => (
  <ul className={styles.featureGrid}>
    {requests.map(r => (
      <li key={r.id} className={styles.feature}>
        <div className={styles.badges}>
          <Badge text={r.status} tone={statusTone(r.status)} />
          {r.mine && <Badge text="Yours" />}
        </div>
        <h3><Highlight text={r.title} words={words} /></h3>
        <p className={styles.meta}><Highlight text={r.productName} words={words} /> · {r.requestType} · {r.created.toLocaleDateString()}</p>
        <p><Highlight text={r.description} words={words} /></p>
        {r.response && <p className={styles.howTo}><b>Answer:</b> {r.response}</p>}
      </li>
    ))}
  </ul>
);
