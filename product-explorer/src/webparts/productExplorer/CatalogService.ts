/* eslint-disable @rushstack/no-new-null -- SharePoint REST returns null for empty columns */
import { SPHttpClient, type SPHttpClientResponse } from '@microsoft/sp-http';
import { CatalogError, type ICatalog, type IFeature, type IFeatureRequest, type IProduct, type IRequestDraft, type IThirdPartyProduct, type ProductType } from './model';

interface IUrlValue { Url?: string }
interface IPage<T> { value: T[]; '@odata.nextLink'?: string; 'odata.nextLink'?: string }

interface IProductRow {
  Id: number; Title: string | null; Category: string | null; Tagline: string | null; Description: string | null;
  License: string | null; Goals: string | null; IconText: string | null; IconUrl: IUrlValue | null; Color: string | null;
  OpenUrl: IUrlValue | null; LearnUrl: IUrlValue | null; SortOrder: number | null; Active: boolean | null;
}
interface IFeatureRow {
  Id: number; Title: string | null; ProductId: number | null; Description: string | null; HowTo: string | null;
  Status: string | null; License: string | null; Popular: boolean | null; ReleaseDate: string | null;
  LearnUrl: IUrlValue | null; SortOrder: number | null; Active: boolean | null;
}
interface IThirdPartyRow {
  Id: number; Title: string | null; Vendor: string | null; Category: string | null; IconText: string | null; Color: string | null;
  SortOrder: number | null; Active: boolean | null;
}
interface IRequestRow {
  Id: number; Title: string | null; ProductName: string | null; ProductType: string | null; RequestType: string | null;
  Description: string | null; Impact: string | null; Status: string | null; Response: string | null; Created: string; AuthorId: number;
}

const THIRD_PARTY_FIELDS: string = 'Id,Title,Vendor,Category,IconText,Color,SortOrder,Active';
const REQUEST_FIELDS: string = 'Id,Title,ProductName,ProductType,RequestType,Description,Impact,Status,Response,Created,AuthorId';
const PRODUCT_FIELDS: string = 'Id,Title,Category,Tagline,Description,License,Goals,IconText,IconUrl,Color,OpenUrl,LearnUrl,SortOrder,Active';
const FEATURE_FIELDS: string = 'Id,Title,ProductId,Description,HowTo,Status,License,Popular,ReleaseDate,LearnUrl,SortOrder,Active';
const ADD_LIST_ITEMS: number = 2;

/** List content is typed by people, so only real web links are allowed through. */
export function safeUrl(value: IUrlValue | null | undefined): string | undefined {
  const url: string = (value?.Url || '').trim();
  return /^https?:\/\//i.test(url) ? url : undefined;
}

const safeColor = (value: string | null): string => /^#[0-9a-f]{6}$/i.test(value || '') ? value as string : '#4f6bed';

function byOrder(a: { sortOrder: number; title: string }, b: { sortOrder: number; title: string }): number {
  return a.sortOrder - b.sortOrder || a.title.localeCompare(b.title);
}

/** Reads the two lists over the SharePoint REST API as the signed-in user. No premium connectors are involved. */
export class CatalogService {
  private readonly _client: SPHttpClient;
  private readonly _siteUrl: string;

  public constructor(client: SPHttpClient, siteUrl: string) {
    this._client = client;
    this._siteUrl = siteUrl.replace(/\/+$/, '');
  }

  public async load(): Promise<ICatalog> {
    const [productRows, featureRows, canEdit, thirdParty, mine, canRequest] = await Promise.all([
      this._items<IProductRow>('MicrosoftProducts', PRODUCT_FIELDS),
      this._items<IFeatureRow>('MicrosoftProductFeatures', FEATURE_FIELDS),
      this._canAdd('MicrosoftProductFeatures'),
      this._thirdParty(),
      this._requests(),
      this._canAdd('FeatureRequests')
    ]);

    const products: IProduct[] = productRows.filter(r => r.Active !== false && !!r.Title).map(r => ({
      id: r.Id,
      title: r.Title || '',
      category: r.Category || 'Other',
      tagline: r.Tagline || '',
      description: r.Description || '',
      license: r.License || '',
      goals: (r.Goals || '').split(/\r?\n/).map(g => g.trim()).filter(g => !!g),
      iconText: (r.IconText || r.Title || '?').slice(0, 2),
      iconUrl: safeUrl(r.IconUrl),
      color: safeColor(r.Color),
      openUrl: safeUrl(r.OpenUrl),
      learnUrl: safeUrl(r.LearnUrl),
      sortOrder: r.SortOrder ?? 9999
    })).sort(byOrder);

    const visible: Set<number> = new Set(products.map(p => p.id));
    const features: IFeature[] = featureRows
      .filter(r => r.Active !== false && !!r.Title && r.ProductId !== null && visible.has(r.ProductId))
      .map(r => ({
        id: r.Id,
        productId: r.ProductId as number,
        title: r.Title || '',
        description: r.Description || '',
        howTo: r.HowTo || '',
        status: r.Status || 'Available',
        license: r.License || 'Included',
        popular: !!r.Popular,
        releaseDate: r.ReleaseDate ? new Date(r.ReleaseDate) : undefined,
        learnUrl: safeUrl(r.LearnUrl),
        sortOrder: r.SortOrder ?? 9999
      })).sort(byOrder);

    return {
      products, features, canEdit, thirdParty, canRequest,
      requests: mine?.requests,
      user: mine?.user,
      siteUrl: this._siteUrl,
      requestsListUrl: `${this._siteUrl}/Lists/FeatureRequests`,
      productsListUrl: `${this._siteUrl}/Lists/MicrosoftProducts`,
      featuresListUrl: `${this._siteUrl}/Lists/MicrosoftProductFeatures`
    };
  }

  /** Saves a request as the signed-in user and returns its number. */
  public async submit(draft: IRequestDraft): Promise<number> {
    const response: SPHttpClientResponse = await this._client.post(`${this._listApi('FeatureRequests')}/items`, SPHttpClient.configurations.v1, {
      headers: { 'Content-Type': 'application/json;charset=utf-8', Accept: 'application/json' },
      body: JSON.stringify({
        Title: draft.title.trim(),
        ProductName: draft.productName.trim(),
        ProductType: draft.productType,
        RequestType: draft.requestType,
        Description: draft.description.trim(),
        Impact: draft.impact
      })
    });
    if (response.ok) return (await response.json()).Id;
    throw response.status === 401 || response.status === 403
      ? new CatalogError('denied', 'You do not have permission to send requests. Ask the site owner.')
      : new CatalogError('other', `SharePoint could not save the request (${response.status}). Your text is still here, so please try again.`);
  }

  private async _thirdParty(): Promise<IThirdPartyProduct[]> {
    const rows: IThirdPartyRow[] = await this._optional(() => this._items<IThirdPartyRow>('ThirdPartyProducts', THIRD_PARTY_FIELDS)) || [];
    return rows.filter(r => r.Active !== false && !!r.Title).map(r => ({
      id: r.Id,
      title: r.Title || '',
      vendor: r.Vendor || '',
      category: r.Category || 'Other',
      iconText: (r.IconText || r.Title || '?').slice(0, 2),
      color: safeColor(r.Color),
      sortOrder: r.SortOrder ?? 9999
    })).sort(byOrder);
  }

  /**
   * The newest requests of everyone, plus every request of the signed-in person, however old.
   * Who that is always comes from SharePoint, for this site, because user ids differ per site.
   */
  private async _requests(): Promise<{ requests: IFeatureRequest[]; user?: { id: number; name: string } } | undefined> {
    return this._optional(async () => {
      const items: string = `${this._listApi('FeatureRequests')}/items?$select=${REQUEST_FIELDS}&$orderby=Id desc`;
      const [page, me] = await Promise.all([
        this._get<IPage<IRequestRow>>(`${items}&$top=200`),
        this._get<{ Id: number; Title?: string | null }>(`${this._siteUrl}/_api/web/currentuser?$select=Id,Title`).catch(() => undefined)
      ]);
      const rows: Map<number, IRequestRow> = new Map(page.value.map(r => [r.Id, r]));
      if (me) {
        // Extra, so a failure (for example a very large list without an index) only costs the older own requests.
        const own: IRequestRow[] = await this._pages<IRequestRow>(`${items}&$filter=AuthorId eq ${Number(me.Id)}&$top=200`).catch(() => []);
        own.forEach(r => rows.set(r.Id, r));
      }
      const requests: IFeatureRequest[] = Array.from(rows.values()).sort((a, b) => b.Id - a.Id).map(r => ({
        id: r.Id,
        title: r.Title || '',
        productName: r.ProductName || '',
        productType: (r.ProductType || 'Other') as ProductType,
        requestType: r.RequestType || '',
        description: r.Description || '',
        impact: r.Impact || '',
        status: r.Status || 'New',
        response: r.Response || '',
        created: new Date(r.Created),
        mine: !!me && r.AuthorId === me.Id
      }));
      return { requests, user: me && { id: me.Id, name: me.Title || '' } };
    });
  }

  /** Request lists are an extra: without them, or without access to them, the rest of the app keeps working. */
  private async _optional<T>(load: () => Promise<T>): Promise<T | undefined> {
    try {
      return await load();
    } catch (e) {
      if (e instanceof CatalogError && e.kind !== 'other') return undefined;
      throw e;
    }
  }

  private _listApi(name: string): string {
    const path: string = decodeURIComponent(new URL(this._siteUrl).pathname).replace(/\/+$/, '');
    const literal: string = encodeURIComponent(`${path}/Lists/${name}`.replace(/'/g, "''"));
    return `${this._siteUrl}/_api/web/GetList('${literal}')`;
  }

  private _items<T>(list: string, fields: string): Promise<T[]> {
    return this._pages<T>(`${this._listApi(list)}/items?$select=${fields}&$top=1000`);
  }

  /** Reads a query to the end, following the links to the next page. */
  private async _pages<T>(first: string): Promise<T[]> {
    const rows: T[] = [];
    let url: string | undefined = first;
    while (url) {
      const page: IPage<T> = await this._get<IPage<T>>(url);
      rows.push(...page.value);
      url = page['@odata.nextLink'] || page['odata.nextLink'];
    }
    return rows;
  }

  private async _canAdd(list: string): Promise<boolean> {
    try {
      const result: { Low?: string } = await this._get(`${this._listApi(list)}/EffectiveBasePermissions`);
      return (Number(result.Low || 0) & ADD_LIST_ITEMS) !== 0;
    } catch {
      return false; // Only hides buttons; SharePoint enforces the real permission.
    }
  }

  private async _get<T>(url: string): Promise<T> {
    const response: SPHttpClientResponse = await this._client.get(url, SPHttpClient.configurations.v1);
    if (response.ok) return response.json();
    if (response.status === 404) throw new CatalogError('missing', 'The product lists were not found on this site.');
    if (response.status === 401 || response.status === 403) throw new CatalogError('denied', 'You do not have access to the product lists.');
    throw new CatalogError('other', `SharePoint returned an error (${response.status}).`);
  }
}
