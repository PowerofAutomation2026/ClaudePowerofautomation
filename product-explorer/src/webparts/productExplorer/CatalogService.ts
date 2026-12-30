/* eslint-disable @rushstack/no-new-null -- SharePoint REST returns null for empty columns */
import { SPHttpClient, type SPHttpClientResponse } from '@microsoft/sp-http';
import { CatalogError, type ICatalog, type IFeature, type IProduct } from './model';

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

const PRODUCT_FIELDS: string = 'Id,Title,Category,Tagline,Description,License,Goals,IconText,IconUrl,Color,OpenUrl,LearnUrl,SortOrder,Active';
const FEATURE_FIELDS: string = 'Id,Title,ProductId,Description,HowTo,Status,License,Popular,ReleaseDate,LearnUrl,SortOrder,Active';
const ADD_LIST_ITEMS: number = 2;

/** List content is typed by people, so only real web links are allowed through. */
export function safeUrl(value: IUrlValue | null | undefined): string | undefined {
  const url: string = (value?.Url || '').trim();
  return /^https?:\/\//i.test(url) ? url : undefined;
}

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
    const [productRows, featureRows, canEdit] = await Promise.all([
      this._items<IProductRow>('MicrosoftProducts', PRODUCT_FIELDS),
      this._items<IFeatureRow>('MicrosoftProductFeatures', FEATURE_FIELDS),
      this._canEdit()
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
      color: /^#[0-9a-f]{6}$/i.test(r.Color || '') ? r.Color as string : '#4f6bed',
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
      products, features, canEdit,
      productsListUrl: `${this._siteUrl}/Lists/MicrosoftProducts`,
      featuresListUrl: `${this._siteUrl}/Lists/MicrosoftProductFeatures`
    };
  }

  private _listApi(name: string): string {
    const path: string = decodeURIComponent(new URL(this._siteUrl).pathname).replace(/\/+$/, '');
    const literal: string = encodeURIComponent(`${path}/Lists/${name}`.replace(/'/g, "''"));
    return `${this._siteUrl}/_api/web/GetList('${literal}')`;
  }

  private async _items<T>(list: string, fields: string): Promise<T[]> {
    const rows: T[] = [];
    let url: string | undefined = `${this._listApi(list)}/items?$select=${fields}&$top=1000`;
    while (url) {
      const page: IPage<T> = await this._get<IPage<T>>(url);
      rows.push(...page.value);
      url = page['@odata.nextLink'] || page['odata.nextLink'];
    }
    return rows;
  }

  private async _canEdit(): Promise<boolean> {
    try {
      const result: { Low?: string } = await this._get(`${this._listApi('MicrosoftProductFeatures')}/EffectiveBasePermissions`);
      return (Number(result.Low || 0) & ADD_LIST_ITEMS) !== 0;
    } catch {
      return false; // Only hides the edit buttons; SharePoint enforces the real permission.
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
