<div align="center">

<h1>🚇 Microsoft Product Explorer</h1>

<p><b>Microsoft 365 as a metro map, inside SharePoint.</b><br>
People find the right tool, learn what it can do and ask for what is missing.</p>

<p><kbd>&nbsp;No premium license&nbsp;</kbd> <kbd>&nbsp;One command to deploy&nbsp;</kbd> <kbd>&nbsp;Light and dark&nbsp;</kbd> <kbd>&nbsp;Accessible&nbsp;</kbd></p>

<table>
<tr>
<td align="center" width="180"><h2>19</h2>Microsoft products</td>
<td align="center" width="180"><h2>68</h2>features explained</td>
<td align="center" width="180"><h2>18</h2>products of other companies</td>
<td align="center" width="180"><h2>4</h2>SharePoint lists</td>
</tr>
</table>

<p><a href="#the-map">The map</a> · <a href="#a-look-inside">A look inside</a> · <a href="#how-it-works">How it works</a> · <a href="#deploy">Deploy</a> · <a href="#troubleshooting">Troubleshooting</a> · <a href="#run-it-day-to-day">Run it</a> · <a href="#develop">Develop</a></p>

</div>

> [!TIP]
> **See the real design:** download this folder and open [`docs/index.html`](docs/index.html) in a browser. It shows real
> pieces of the app as HTML, without a single image file. [`docs/demo.html`](docs/demo.html) is the app itself with sample
> content, ready to click through. GitHub shows only the source code of these two files.

## The map

Every category is a line and every product a stop. This is the content you start with.

```mermaid
%%{init: {'theme':'base','themeVariables':{'git0':'#e03a2f','git1':'#1668d6','git2':'#0c9460','git3':'#f0a202','git4':'#b83aa6','git5':'#12a5b8','gitBranchLabel0':'#ffffff','gitBranchLabel1':'#ffffff','gitBranchLabel2':'#ffffff','gitBranchLabel3':'#17203a','gitBranchLabel4':'#ffffff','gitBranchLabel5':'#17203a','commitLabelFontSize':'14px','commitLabelColor':'#17203a','commitLabelBackground':'#fffdf7'},'gitGraph':{'mainBranchName':'Communicate','rotateCommitLabel':true,'parallelCommits':true}}}%%
gitGraph LR:
  commit id: "Teams"
  branch "Store and share" order: 1
  branch "Create" order: 2
  branch "Plan and organize" order: 3
  branch "Automate and build" order: 4
  branch "AI" order: 5
  checkout "Communicate"
  commit id: "Outlook"
  commit id: "Viva Engage"
  checkout "Store and share"
  commit id: "SharePoint"
  commit id: "OneDrive"
  commit id: "Lists"
  checkout "Create"
  commit id: "Word"
  commit id: "Excel"
  commit id: "PowerPoint"
  commit id: "OneNote"
  commit id: "Loop"
  checkout "Plan and organize"
  commit id: "Planner"
  commit id: "Forms"
  commit id: "Bookings"
  checkout "Automate and build"
  commit id: "Power Automate"
  commit id: "Power Apps"
  commit id: "Power BI"
  checkout "AI"
  commit id: "Microsoft 365 Copilot"
  commit id: "Copilot Studio"
```

## A look inside

<sub>These are sketches in plain HTML, because GitHub does not show custom styling. The colors and icons are in the showcase page.</sub>

### 🔎 One search for everything

<table>
<tr><td colspan="3" width="800"><h3>What can Microsoft 365 do for you?</h3>🔎 &nbsp;<kbd>&nbsp;teams&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</kbd> &nbsp;<kbd>Ctrl</kbd> + <kbd>K</kbd></td></tr>
<tr><td>💬</td><td><b>Teams</b></td><td align="right"><sub>Product</sub></td></tr>
<tr><td>🤖</td><td>Publish to <b>Teams</b></td><td align="right"><sub>Feature in Copilot Studio</sub></td></tr>
<tr><td>🎫</td><td>Show Jira issues inside <b>Teams</b></td><td align="right"><sub>Request for Jira, under review</sub></td></tr>
<tr><td>💬</td><td>Hold an online meeting</td><td align="right"><sub>Goal in Teams</sub></td></tr>
</table>

Products, features, tasks and requests are suggested while you type. Search understands “how to share a file”, forgives a
typing mistake and lights up the matching stops on the map. Choosing a request takes you straight to it.

### 👋 It knows whose page it is

<table>
<tr>
<td width="240" valign="top"><b>Hi Sam, you have 2 open requests and 1 update</b><br><br><ins>See all 2 of mine</ins></td>
<td width="280" valign="top"><b>Approval template for purchase requests</b><br><kbd>📅 Planned, updated</kbd> &nbsp;●━●━●━○<br><sub>Answer: Good idea. We start in spring.</sub></td>
<td width="280" valign="top"><b>Sign contracts online</b><br><kbd>◎ New</kbd> &nbsp;●━○━○━○<br><sub>Waiting for an answer</sub></td>
</tr>
</table>

People who sent requests see their own first, as soon as the page opens. What changed since their last visit is marked *updated*.

### 🗺️ Browse line by line

<h4>🟥 Communicate line</h4>
<table>
<tr>
<td valign="top" width="200"><b>◉ Teams</b><br>Chat, meet and work together<br><br><sub>✅ Included · 4 features</sub></td>
<td valign="top" width="200"><b>◉ Outlook</b><br>Email and calendar<br><br><sub>✅ Included · 4 features</sub></td>
<td valign="top" width="200"><b>◉ Viva Engage</b><br>Communities across the company<br><br><sub>✅ Included · 3 features</sub></td>
</tr>
</table>

<h4>🟦 Store and share line</h4>
<table>
<tr>
<td valign="top" width="200"><b>◉ SharePoint</b><br>Team sites, pages and documents<br><br><sub>✅ Included · 4 features</sub></td>
<td valign="top" width="200"><b>◉ OneDrive</b><br>Your own work files, anywhere<br><br><sub>✅ Included · 4 features</sub></td>
<td valign="top" width="200"><b>◉ Lists</b><br>Track information as a team<br><br><sub>✅ Included · 4 features</sub></td>
</tr>
</table>

<h4>🟩 Create line</h4>
<table>
<tr>
<td valign="top" width="200"><b>◉ Word</b><br>Write professional documents<br><br><sub>✅ Included · 4 features</sub></td>
<td valign="top" width="200"><b>◉ Excel</b><br>Work with numbers and tables<br><br><sub>✅ Included · 4 features</sub></td>
<td valign="top" width="200"><b>◉ PowerPoint</b><br>Tell your story in slides<br><br><sub>✅ Included · 3 features</sub></td>
<td valign="top" width="200"><b>◉ OneNote</b><br>Your digital notebook<br><br><sub>✅ Included · 3 features</sub></td>
<td valign="top" width="200"><b>◉ Loop</b><br>Content that stays in sync<br><br><sub>✅ Included · 3 features</sub></td>
</tr>
</table>

<h4>🟨 Plan and organize line</h4>
<table>
<tr>
<td valign="top" width="200"><b>◉ Planner</b><br>Plan work and track tasks<br><br><sub>🟠 Partly premium · 4 features</sub></td>
<td valign="top" width="200"><b>◉ Forms</b><br>Surveys and quizzes in minutes<br><br><sub>✅ Included · 3 features</sub></td>
<td valign="top" width="200"><b>◉ Bookings</b><br>Let people book time with you<br><br><sub>✅ Included · 3 features</sub></td>
</tr>
</table>

<h4>🟪 Automate and build line</h4>
<table>
<tr>
<td valign="top" width="200"><b>◉ Power Automate</b><br>Let repetitive work do itself<br><br><sub>🟠 Partly premium · 5 features</sub></td>
<td valign="top" width="200"><b>◉ Power Apps</b><br>Build apps without heavy coding<br><br><sub>🟠 Partly premium · 4 features</sub></td>
<td valign="top" width="200"><b>◉ Power BI</b><br>Turn data into interactive reports<br><br><sub>🔶 Separate license · 3 features</sub></td>
</tr>
</table>

<h4>🔷 AI line</h4>
<table>
<tr>
<td valign="top" width="200"><b>◉ Microsoft 365 Copilot</b><br>Your AI assistant at work<br><br><sub>🔶 Separate license · 3 features</sub></td>
<td valign="top" width="200"><b>◉ Copilot Studio</b><br>Build your own AI agents<br><br><sub>🔶 Separate license · 3 features</sub></td>
</tr>
</table>

Prefer to start from a task? **I want to…** lists goals such as “share a file” instead of product names. **Compare** puts up to
three products side by side.

### ✋ Request a feature

<table>
<tr>
<td valign="top" width="400"><b>① Which product is it about?</b><br><br><kbd>Microsoft</kbd> <kbd><b>▣ Other companies</b></kbd> <kbd>Not listed</kbd><br><br><kbd>Adobe Acrobat</kbd> <kbd>Adobe Creative Cloud</kbd> <kbd>Canva</kbd> <kbd>Figma</kbd> <kbd>Miro</kbd> <kbd>DocuSign</kbd> <kbd>Zoom</kbd> <kbd>Slack</kbd> <kbd>Webex</kbd> <kbd>Jira</kbd> <kbd>Confluence</kbd> <kbd>Asana</kbd> <kbd>ServiceNow</kbd> <kbd>Zendesk</kbd> <kbd>Salesforce</kbd> <kbd>SAP</kbd> <kbd>Workday</kbd> <kbd>Tableau</kbd></td>
<td valign="top" width="400"><b>② What would help you?</b><br><br><kbd>＋ New feature</kbd> <kbd>↑ Improvement</kbd> <kbd>🔑 Access or license</kbd> <kbd>📖 Training</kbd><br><br>Short title, description and who benefits. Similar requests are shown first, so people do not ask twice.</td>
</tr>
<tr><td colspan="2" align="center"><br><b>New</b> ●━━━━━ <b>Under review</b> ●━━━━━ <b>Planned</b> ●━━━━━ <b>Done</b> ◎<br><br></td></tr>
</table>

You set the status and write the answer in a SharePoint list. People see both in the app.

### ♿ Readable for everyone

<table>
<tr><td align="center" width="200">☀️<br><b>Light</b></td><td align="center" width="200">🌙<br><b>Dark</b></td><td align="center" width="200">◐<br><b>High contrast</b><br><sub>light and dark</sub></td><td align="center" width="200">🔠<br><b>Larger text</b><br><sub>two sizes</sub></td></tr>
</table>

The app works fully with a keyboard, announces results to screen readers and can reduce motion. It respects the motion and
contrast settings of Windows, and remembers each person's choices in their browser.

## How it works

```mermaid
flowchart LR
  A["Content owners"] -->|edit| L
  subgraph S["Your SharePoint site"]
    L[("4 lists<br/>products, features,<br/>other products, requests")]
    P["Product-Explorer page<br/>with the app"]
  end
  L <-->|"on open, every 5 minutes,<br/>on Refresh"| P
  P --> U["Everyone<br/>search, compare, request"]
  D["Deploy script"] -.->|creates| S
```

**No premium license.** The app is a SharePoint Framework web part that reads SharePoint lists as the signed-in person. It does
not use Power Apps, Dataverse or premium connectors. People only need SharePoint access from their Microsoft 365 plan.

## Deploy

<table>
<tr><th width="400">On a new, separate site</th><th width="400">On a site you already have</th></tr>
<tr><td valign="top">The script creates <code>/sites/microsoft-product-explorer</code> and makes the app its home page.</td><td valign="top">The script adds the lists and one page. The home page and the menu stay as they are.</td></tr>
</table>

Download or clone the `product-explorer` folder and open PowerShell in it.

**New site**

```powershell
powershell -ExecutionPolicy Bypass -File .\Deploy-ProductExplorer.ps1 -Tenant contoso
```

**Existing site**

```powershell
powershell -ExecutionPolicy Bypass -File .\Deploy-ProductExplorer.ps1 -SiteUrl https://contoso.sharepoint.com/sites/intranet
```

`contoso` is the first part of your SharePoint address (`https://contoso.sharepoint.com`). You can also double-click
`Deploy.cmd`; it asks for the address. The Entra tenant is found automatically; pass `-EntraTenant <tenant id>` only if that fails.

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

<details>
<summary><b>What exactly happens on an existing site</b></summary>

<br>

You can paste the address of any page or list in that site. You must be an owner of it. The script adds four lists, the
page `SitePages/Product-Explorer.aspx` and a permission level called *Submit Requests*. It does not create a site, and
it does not change the home page, the navigation or anything else. If the address is wrong, or the site already uses one
of the list names for something else, it stops before changing the site. Subsites are not supported.

Every site you install on gets its own lists, so products and requests are not shared between them.

</details>

### Troubleshooting

<details>
<summary><b>Show common errors and what to do</b></summary>

<br>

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

</details>

## Run it day to day

### Change the content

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
npm run docs      # refreshes docs/index.html and docs/demo.html (needs Playwright with Chromium)
```

Raise the version in `package.json` and `config/package-solution.json` before you publish a change.

<div align="center">
<br>
<sub>This project is not affiliated with Microsoft. Product names belong to their owners.</sub>
</div>
