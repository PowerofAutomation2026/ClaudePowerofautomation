# Microsoft Product Explorer

A friendly SharePoint app that shows people what each Microsoft product does, which features it has and how to try them.
All content comes from SharePoint lists, so you update the app by editing a list.

**No premium license.** It is a SharePoint Framework web part that reads SharePoint lists as the signed-in user.
It does not use Power Apps, Dataverse or premium connectors. People only need SharePoint access from their Microsoft 365 plan.

## Deploy

```powershell
./Deploy-ProductExplorer.ps1 -Tenant contoso
```

On Windows you can also double-click `Deploy.cmd`. Run it as a **SharePoint Administrator**. The script:

1. installs PowerShell 7 (through winget) and PnP.PowerShell if they are missing
2. creates one Entra app registration on the first run, so PnP.PowerShell can sign in as you. It has delegated
   `AllSites.FullControl` and no secret. An administrator has to accept it. Use `-ClientId` if you already have one
3. creates the site `/sites/microsoft-product-explorer`, or uses the one in `-SiteUrl`
4. creates four lists and fills them: 19 Microsoft products, 68 features, 18 third-party products and 6 sample requests.
   Site visitors get permission to add requests, but not to change or delete any
5. publishes the app to the tenant app catalog
6. creates the page `Product-Explorer`. It becomes the home page only if the script created the site

You can run it again at any time. It adds what is missing, keeps your edits and never deletes anything.

| Option | What it does |
|---|---|
| `-SiteUrl` | Use another site |
| `-ShareWithEveryone` | Give everyone in the organization read access. Without it, only people with access to the site can open the app |
| `-NoSampleRequests` | Create the request list empty |
| `-UpdateContent` | Reset the shipped rows to the text in `provisioning/content.json`. Rows you added stay |
| `-ClientId`, `-EntraTenant` | Use an existing Entra app, or a tenant whose domain is not `<tenant>.onmicrosoft.com` |
| `-Build` | Rebuild the package from source first (needs Node.js 22) |

A new app can take several minutes to become available. The script waits up to 10 minutes; if it stops there, run it again.

## What people get

- **Search** with live suggestions across products, features and tasks. It understands phrases such as "how to share a
  file", forgives a typing mistake and puts the best match first. `Ctrl+K` jumps to it.
- **I want to…**: start from a task instead of a product name.
- **Request a feature**: pick a Microsoft product, a product from another company or type one that is not listed, then
  describe the wish in a short form. Similar requests are shown first, and the *Requests* tab shows status and answers.
- **Compare** up to three products side by side.
- **Light and dark mode**. It matches the page until someone chooses, and remembers the choice in that browser.
- **Accessibility menu**: high contrast, larger text and reduced motion. The app works fully with a keyboard, announces
  results to screen readers and respects the reduced motion and high contrast settings of Windows.

## Change the content

People who can edit the lists see **Edit products** and **Edit features** in the app. The app checks the lists when it
opens, every 5 minutes and when someone selects **Refresh**.

- **Goals** (products): one per line. They fill the *I want to…* tab.
- **Status** (features): *Preview* and *Coming soon* appear under *What's new*.
- **Release date** (features): appears under *What's new* for 90 days.
- **Show in app**: turn it off to hide a row without deleting it.
- **Icon image** (products): link to an official product icon. Otherwise a colored letter is shown.

To hide a shipped row, use *Show in app*. If you delete it, the next run of the script adds it again.

### Handle requests

Select **Manage requests** in the app, or open the *Feature Requests* list. Set **Status** and write an **Answer**; people see
both in the app. Everyone who can open the site can read all requests. To be notified about new ones, open the list and choose
*Automate > Rules*. The sample requests are marked in their answer; delete them when you go live.

License labels are a general guide. Check them against your own plan and correct them in the lists.

## Develop

```bash
npm ci
npm run package   # build, and refresh package/microsoft-product-explorer.sppkg
npm run preview   # writes preview/preview.html, the real web part with sample content
```

Raise the version in `package.json` and `config/package-solution.json` before you publish a change.
