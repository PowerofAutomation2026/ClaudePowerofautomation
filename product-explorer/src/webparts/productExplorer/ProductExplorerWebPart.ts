import * as React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Version } from '@microsoft/sp-core-library';
import { type IPropertyPaneConfiguration, PropertyPaneSlider, PropertyPaneTextField } from '@microsoft/sp-property-pane';
import { BaseClientSideWebPart } from '@microsoft/sp-webpart-base';
import { type IReadonlyTheme } from '@microsoft/sp-component-base';

import * as strings from 'ProductExplorerWebPartStrings';
import ProductExplorer from './components/ProductExplorer';
import { CatalogService } from './CatalogService';

export interface IProductExplorerWebPartProps {
  heading: string;
  siteUrl: string;
  refreshMinutes: number;
}

export default class ProductExplorerWebPart extends BaseClientSideWebPart<IProductExplorerWebPartProps> {
  private _isDark: boolean = false;
  private _root: Root | undefined;
  private _service: CatalogService | undefined;
  private _serviceUrl: string = '';

  public render(): void {
    const siteUrl: string = this._siteUrl();
    if (!this._service || this._serviceUrl !== siteUrl) {
      this._service = new CatalogService(this.context.spHttpClient, siteUrl);
      this._serviceUrl = siteUrl;
    }
    if (!this._root) this._root = createRoot(this.domElement);
    this._root.render(React.createElement(ProductExplorer, {
      service: this._service,
      heading: this.properties.heading || strings.DefaultHeading,
      refreshMinutes: this.properties.refreshMinutes || 5,
      isDark: this._isDark
    }));
  }

  protected onThemeChanged(theme: IReadonlyTheme | undefined): void {
    this._isDark = !!theme?.isInverted;
    if (this._root) this.render();
  }

  protected onDispose(): void {
    this._root?.unmount();
    this._root = undefined;
  }

  protected get dataVersion(): Version {
    return Version.parse('1.0');
  }

  protected getPropertyPaneConfiguration(): IPropertyPaneConfiguration {
    return {
      pages: [{
        header: { description: strings.PaneDescription },
        groups: [{
          groupFields: [
            PropertyPaneTextField('heading', { label: strings.HeadingLabel }),
            PropertyPaneTextField('siteUrl', {
              label: strings.SiteLabel,
              description: strings.SiteDescription,
              deferredValidationTime: 800,
              onGetErrorMessage: value => !value || this._isTenantUrl(value) ? '' : strings.SiteError
            }),
            PropertyPaneSlider('refreshMinutes', { label: strings.RefreshLabel, min: 1, max: 60 })
          ]
        }]
      }]
    };
  }

  private _siteUrl(): string {
    const configured: string = (this.properties.siteUrl || '').trim();
    return configured && this._isTenantUrl(configured) ? configured : this.context.pageContext.web.absoluteUrl;
  }

  private _isTenantUrl(value: string): boolean {
    try {
      return new URL(value).origin === new URL(this.context.pageContext.web.absoluteUrl).origin;
    } catch {
      return false;
    }
  }
}
