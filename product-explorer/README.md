# Microsoft Product Explorer

A friendly SharePoint app that shows people what each Microsoft product does, which features it has and how to try them.
All content comes from SharePoint lists, so you update the app by editing a list.

**No premium license.** It is a SharePoint Framework web part that reads SharePoint lists as the signed-in user.
It does not use Power Apps, Dataverse or premium connectors. People only need SharePoint access from their Microsoft 365 plan.

## Deploy

Extract the whole ZIP file, then double-click `Deploy.cmd`, or run this in the extracted folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\Deploy-ProductExplorer.ps1 -Tenant contoso
```

`contoso` is the first part of your SharePoint address (`https://contoso.sharepoint.com`). The Entra tenant is found
automatically; pass `-EntraTenant <tenant id>` only if that fails.

**Who can run it:** a **SharePoint Administrator** who is also a site administrator of the app catalog (Apps) site.
The very first run also creates an app registration and asks to approve it, which needs a **Global Administrator**
or **(Cloud) Application Administrator**. If those are two people, let the second one run it once, or create the
app registration yourself and pass `-ClientId`.

The script:

1. installs PowerShell 7 (through winget) and PnP.PowerShell 3.1 or later if they are missing. An installed
   PnP.PowerShell 3.x is used as it is
2. creates one Entra app registration on the first run, so PnP.PowerShell can sign in as you. It has delegated
   `AllSites.FullControl` and no secret. Expect the browser to open three times on the first run (sign in, approve, sign in)
   and once on later runs
3. creates the site `/sites/microsoft-product-explorer`, or uses the existing one in `-SiteUrl`
4. creates four lists and fills them: 19 Microsoft products, 68 features, 18 third-party products and 6 sample requests.
   Site visitors get permission to add requests, but not to change or delete any
5. publishes the app to the tenant app catalog
6. creates and publishes the page `Product-Explorer` with the app on it (full width on a communication site).
   It becomes the home page only if the script created the site. A page of that name with your own content is
   never changed

**You can run it again at any time**, also after an error: it continues where it stopped, adds what is missing,
keeps your edits and never deletes anything. Every run writes a log file to the `logs` folder next to the script and
prints its name at the end. The log has no passwords or tokens in it; attach it when you ask for help.

| Option | What it does |
|---|---|
| `-SiteUrl` | Install on a site you already have (see below) |
| `-ShareWithEveryone` | Give everyone in the organization read access to the whole site. Without it, only people with access to the site can open the app |
| `-NoSampleRequests` | Create the request list empty |
| `-UpdateContent` | Reset the shipped rows to the text in `provisioning/content.json`. Rows you added stay |
| `-ClientId` | Use an existing Entra app instead of creating one. It is remembered in `.deploy-state` |
| `-EntraTenant` | Entra tenant id or domain, if it is not found automatically |
| `-Build` | Rebuild the package from source first (needs Node.js 22) |

A new app can take several minutes to become available. The script waits up to 10 minutes; if it stops there, run it again.

### Install on an existing site

```powershell
./Deploy-ProductExplorer.ps1 -SiteUrl https://contoso.sharepoint.com/sites/intranet
```

You can paste the address of any page or list in that site. You must be an owner of it. The script adds four lists, the
page `SitePages/Product-Explorer.aspx` and a permission level called *Submit Requests*. It does not create a site, and
it does not change the home page, the navigation or anything else. If the address is wrong, or the site already uses one
of the list names for something else, it stops before changing the site. Subsites are not supported.

Every site you install on gets its own lists, so products and requests are not shared between them.

### Troubleshooting

On an error the script names the step, shows the full message and says what to do. The most common ones:

| Message contains | Cause | What to do |
|---|---|---|
| `AADSTS65001`, "Need admin approval" | The app registration is not approved | A Global or (Cloud) Application Administrator opens Entra admin center > App registrations > *Product Explorer Deployment (PnP PowerShell)* > API permissions > **Grant admin consent**. Run again |
| `application with name ... already exists` | An earlier run created the app registration but stopped before saving its id | Copy its *Application (client) ID* from Entra admin center > App registrations and run again with `-ClientId <id>` |
| `AADSTS700016` | The app registration is brand new, or the remembered id is wrong | Wait a few minutes and run again. If it stays, delete the `.clientid` file in `.deploy-state` or pass `-ClientId` |
| `AADSTS90002`, tenant not found | Wrong tenant name or id, or signed in with an account of another tenant | Check `-Tenant`; pass `-EntraTenant <tenant id>` (Entra admin center > Overview) |
| `no app catalog` | The tenant never used the Apps site | Open SharePoint admin center > More features > Apps > Open once, wait a few minutes, run again |
| "app catalog did not accept the package" | You are not a site administrator of the Apps site, or you answered No to the question about scripts | SharePoint admin center > Active sites > Apps site > Membership: add yourself as site admin. Answer **Y** if asked to temporarily allow scripts |
| `Access denied`, `401`, `403`, `unauthorized` | Not a SharePoint Administrator, or no owner of the site in `-SiteUrl` | Sign in with the right account |
| `Could not load file or assembly`, "already loaded" | Another PnP.PowerShell version is loaded in the same window | Close all PowerShell windows and start `Deploy.cmd` |
| `You cannot host text controls inside a one column full width section` | An older copy of the script published the page in a way PnP.PowerShell refuses | Run the current script again: it publishes the page it left behind and makes it the home page |
| "The app could not be put on the page" | SharePoint refused both page layouts | The app itself is installed. Open the page, choose Edit, select **+**, pick *Microsoft Product Explorer*, then Publish |
| "SharePoint is still activating the app" | The app needs longer than 10 minutes to appear | Run again; the script finishes the page it started |

## What people get

- **Search** with live suggestions across products, features, tasks and feature requests. It understands phrases such
  as "how to share a file", forgives a typing mistake and puts the best match first. `Ctrl+K` jumps to it. Choosing a
  request takes you straight to it, and every tab offers the requests that match what you typed.
- **A map of your tools**: every category is a colored line and every product a stop on it. The map lights up the
  matches while you search or filter, and inside a product you can hop to the other stops on its line.
- **I want to…**: start from a task instead of a product name.
- **Request a feature**: pick a Microsoft product, a product from another company or type one that is not listed, then
  describe the wish in a short form. Similar requests are shown first, and the *Requests* tab shows status and answers.
- **Your own requests, up front**: people who have sent requests are greeted with their open ones, the status and the
  answer, as soon as the page opens. A request whose status or answer changed since their last visit is marked
  *updated*. The *Requests* tab opens on their own requests; one click shows everyone's.
- **Icons that say what a tool does**: a chat bubble, a spreadsheet grid, a ticket. The app picks one from the product
  name, or else from its category, tagline and goals, so new and renamed products get a fitting icon too.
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
- **Icon image** (products): link to an official product icon. Otherwise the app draws an icon in the product's color
  that fits its name or description; if nothing fits, it shows the letters from **Icon text**.

To hide a shipped row, use *Show in app*. If you delete it, the next run of the script adds it again.

### Handle requests

Select **Manage requests** in the app, or open the *Feature Requests* list. Set **Status** and write an **Answer**; people see
both in the app. Everyone who can open the site can read all requests: the personal summary only decides what is shown
first, it does not hide anything. The app shows no names with requests. It always loads a person's own requests, however
old, plus the newest 200 of everyone. To mark what changed, the browser remembers the request numbers a person has seen
with a short checksum, per site and person; no request text is stored. To be notified about new ones, open the list and choose
*Automate > Rules*. The sample requests are marked in their answer; delete them when you go live.

License labels are a general guide. Check them against your own plan and correct them in the lists.

## Develop

```bash
npm ci
npm run package   # build, and refresh package/microsoft-product-explorer.sppkg
npm run preview   # writes preview/preview.html, the real web part with sample content
```

Raise the version in `package.json` and `config/package-solution.json` before you publish a change.
