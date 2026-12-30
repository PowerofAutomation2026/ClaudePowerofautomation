export interface IProduct {
  id: number;
  title: string;
  category: string;
  tagline: string;
  description: string;
  license: string;
  goals: string[];
  iconText: string;
  iconUrl?: string;
  color: string;
  openUrl?: string;
  learnUrl?: string;
  sortOrder: number;
}

export interface IFeature {
  id: number;
  productId: number;
  title: string;
  description: string;
  howTo: string;
  status: string;
  license: string;
  popular: boolean;
  releaseDate?: Date;
  learnUrl?: string;
  sortOrder: number;
}

export interface IThirdPartyProduct {
  id: number;
  title: string;
  vendor: string;
  category: string;
  iconText: string;
  color: string;
  sortOrder: number;
}

export type ProductType = 'Microsoft' | 'Third party' | 'Other';
export const REQUEST_TYPES: string[] = ['New feature', 'Improvement', 'Access or license', 'Training'];
export const IMPACTS: string[] = ['Just me', 'My team', 'My department', 'The whole organization'];

export interface IRequestDraft {
  productType: ProductType;
  productName: string;
  requestType: string;
  title: string;
  description: string;
  impact: string;
}

export interface IFeatureRequest extends IRequestDraft {
  id: number;
  status: string;
  response: string;
  created: Date;
  mine: boolean;
}

export const newDraft = (): IRequestDraft =>
  ({ productType: 'Microsoft', productName: '', requestType: REQUEST_TYPES[0], title: '', description: '', impact: IMPACTS[1] });

export interface ICatalog {
  products: IProduct[];
  features: IFeature[];
  canEdit: boolean;
  thirdParty: IThirdPartyProduct[];
  /** Newest first: the latest of everyone plus all of the signed-in person. Undefined when the site has no request list, which hides the whole feature. */
  requests?: IFeatureRequest[];
  /** The signed-in person as SharePoint reports them for this site. Undefined when that could not be read. */
  user?: { id: number; name: string };
  siteUrl: string;
  canRequest: boolean;
  requestsListUrl: string;
  productsListUrl: string;
  featuresListUrl: string;
}

export type LoadErrorKind = 'missing' | 'denied' | 'other';

export class CatalogError extends Error {
  public readonly kind: LoadErrorKind;
  public constructor(kind: LoadErrorKind, message: string) {
    super(message);
    Object.setPrototypeOf(this, CatalogError.prototype); // instanceof needs this when compiled to ES5
    this.kind = kind;
  }
}

export const INCLUDED_PRODUCT: string = 'Included in Microsoft 365';
export const SEPARATE_LICENSE: string = 'Separate license';

const FILLER: string[] = ['a', 'an', 'and', 'can', 'do', 'for', 'how', 'i', 'in', 'is', 'my', 'of', 'the', 'to', 'want', 'what', 'with'];

/** Splits a query into the words worth searching for: "how to share a file" becomes "share", "file". */
export function toWords(query: string): string[] {
  const all: string[] = query.toLowerCase().split(/[\s,.?!]+/).filter(w => !!w);
  const useful: string[] = all.filter(w => FILLER.indexOf(w) === -1);
  return useful.length ? useful : all;
}

/** True when the words differ by at most one typed, missing, extra or swapped letter. */
export function isTypo(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i: number = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1)) return true;
  return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
}

/**
 * Relevance of some texts, most important first. 0 means no match; every word has to be found somewhere.
 * With `fuzzy`, words of four letters or more may contain one typing mistake.
 */
export function score(words: string[], texts: string[], fuzzy: boolean = false): number {
  let total: number = 0;
  for (const word of words) {
    let best: number = 0;
    texts.forEach((text, index) => {
      const lower: string = text.toLowerCase();
      const at: number = lower.indexOf(word);
      const weight: number = (texts.length - index) * 10;
      if (at !== -1) best = Math.max(best, weight + (at === 0 ? 6 : /\W/.test(lower[at - 1]) ? 4 : 0));
      else if (fuzzy && word.length > 3 && lower.split(/\W+/).some(w => isTypo(word, w) || isTypo(word, w.slice(0, word.length)))) best = Math.max(best, weight / 2);
    });
    if (!best) return 0;
    total += best;
  }
  return total;
}

/** News is anything marked Preview / Coming soon, or released in the last 90 days. */
export function isNews(feature: IFeature, now: number = Date.now()): boolean {
  if (feature.status === 'Preview' || feature.status === 'Coming soon') return true;
  if (feature.status === 'Retired' || !feature.releaseDate) return false;
  const age: number = now - feature.releaseDate.getTime();
  return age >= 0 && age <= 90 * 24 * 60 * 60 * 1000;
}

/** A request is open until it is done or declined. */
export const isOpen = (request: IFeatureRequest): boolean => request.status !== 'Done' && request.status !== 'Declined';

/**
 * The first name in a display name such as "Sam Rivera" or "Rivera, Sam". Returns '' when the name does not look like
 * a person's name (an account, an e-mail address), so the greeting can do without it.
 */
export function firstName(displayName: string): string {
  const parts: string[] = displayName.split(',');
  const first: string = (parts.length === 2 ? parts[1] : parts[0]).trim().split(/\s+/)[0];
  return first.length > 1 && first.length < 25 && !/[\d@\\/#|:_.()]/.test(first) && (first !== first.toUpperCase() || first === first.toLowerCase()) ? first : '';
}

/** A short fingerprint of what a requester would notice changing: the status and the answer. It holds no readable text. */
export function fingerprint(request: IFeatureRequest): string {
  const text: string = `${request.status}\n${request.response}`;
  let hash: number = 5381;
  for (let i: number = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}
