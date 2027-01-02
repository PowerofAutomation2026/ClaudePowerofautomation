# Ownership Command Center

A Power Apps **code app** (React + TypeScript) for Power Platform admins:
enter a user's email → see every canvas/model app and cloud flow they own **across all environments** →
transfer ownership of selected items, or everything, to a new owner.

**No Azure app registration.** It runs on the signed-in admin's own connector connections:
Power Apps for Admins, Power Platform for Admins, Power Automate Management (+ optional Power Automate for Admins), Office 365 Users.

**Free and open source (MIT). No keys, no fee for this tool.** Since v1.20.0 the default setup uses only free sources and asks for no API key.
Microsoft's own licences still apply: Power Apps Premium for everybody who opens a code app, and premium or custom connectors in Power Automate for the alert flow.
Older sections below that speak of a key describe the [optional extras](#optional-extras-with-your-own-key). See also `LICENSE`, `SECURITY.md`, `THIRD-PARTY.md`.

## Deploy (zero touch)

```powershell
./scripts/Deploy-OwnershipCommandCenter.ps1                 # prompts for environment ID
./scripts/Deploy-OwnershipCommandCenter.ps1 -EnvironmentId <guid>
```
It installs Node/`pac` if missing, signs you in, wires the three connectors (opens the Connections page if one is missing), builds and runs `pac code push`.

Requirements: Power Apps premium licence for the admin users (code apps + premium connectors) and code apps enabled on the target environment.

## Features
- Email → user → inventory across all (or one) environment, with scan progress and recent-user chips
- Stats dashboard, per-environment bars (click to filter), search / type / state filters, sorting
- Select individual rows, all visible, all apps, all flows, or stale items (>6 months) — or transfer everything
- **Replace owner** or **add as co-owner** (flows), optionally remove previous owner
- **Dry run** (default on), typed confirmation for big batches, per-item status, **retry failed**, **undo last batch**
- Risk flags: solution-aware items, flows with connections tied to the old owner, stopped/suspended flows
- **Generate the equivalent PowerShell** for change tickets
- Audit history (CSV export), inventory export (CSV/JSON)
- Dark/light theme, Ctrl+K command palette, `/` to focus search, Demo mode with a sample tenant

## Develop
```bash
npm install
npm run dev      # Demo mode in the browser
npm run build
```

## Fallback without the UI (still no app registration)
In the transfer panel click **⬇ Plan CSV** (put the new owner's *object id* in `NewOwnerId`), then run
`./scripts/Invoke-OwnershipPlan.ps1 -PlanCsv plan.csv -WhatIf` and again without `-WhatIf`. It uses Microsoft's own admin
module with interactive sign-in.

## Important: verify the connector bindings
The app calls connectors through the code-apps SDK (`getClient().executeAsync`) using the operations in the generated
`.power/schemas/appschemas/dataSourcesInfo.ts`. `src/services/live.ts` finds each operation by its REST path and verb
(e.g. `POST …/modifyAppOwner`), so generated method names don't matter. After deploying, open **🩺 Diagnostics**:
every operation should say *bound*. If one is missing, adjust its path pattern in `OPS`. This could not be tested
against a live tenant while building, so treat the first Live run as a pilot: use **Dry run**, then try one item.

Notes: Power Apps have a single owner (co-owner mode applies to flows only). Solution flows may need their
connection references re-pointed after transfer.

## Connectors needed (create each once in the target environment)
| Connector | Id | Used for |
|---|---|---|
| Power Apps for Admins | `shared_powerappsforadmins` | list apps, change app owner |
| Power Platform for Admins | `shared_powerplatformforadmins` | list all environments |
| Power Automate Management | `shared_flowmanagement` | list flows, change flow owner as admin |
| Office 365 Users | `shared_office365users` | email → user object id |
| Power Automate for Admins *(optional)* | `shared_microsoftflowforadmins` | flow list with creator, flow owner lookups |
| Power Platform for Admins V2 | `shared_powerplatformadminv2` | **Copilot Studio agents**: tenant-wide inventory query + *Reassign the owner of the bot* |

## Troubleshooting
* **"Connector operation … not found"** → open 🩺 Diagnostics, click *Copy diagnostics*; each connector's real operations are listed.
  Re-run the deploy script to add the missing connector, then redeploy.
* Re-running the script on an existing folder reuses `power.config.json` (same app, updated in place). Extract new versions *over* the old folder.
* **Build fails inside `src/generated/...` (e.g. `api-version?: string`)** → a `pac` code-generation bug; the app doesn't use `src/generated`
  (it reads `.power/schemas/appschemas/dataSourcesInfo.ts`). `tsconfig.json` excludes that folder and the deploy script falls back to a plain `vite build`.
* **`ApplicationDisplayNameIsInUse` on publish** → `power.config.json` was lost/recreated. The deploy script now binds to the existing app automatically
  (sets `appId` in `power.config.json`) and updates it in place. Keep `power.config.json` between runs.
* **`power.config.json is required to push an app`** → the file was missing/unreadable (a UTF-8 BOM from Windows PowerShell breaks `pac`). The deploy script
  now edits it without a BOM, keeps a copy in `.deploy-state/`, restores it if `pac` removes it, and as a last resort publishes under a new dated name.
* **`InvalidApiVersion`** → the connectors list `api-version` as optional but the service requires it. The app always sends it and, if rejected, reads the accepted versions from the error and retries.

## Copilot Studio agents (experimental)
**This app's own environment** is read through the app's built-in Dataverse access: the deploy script runs `pac code add-data-source -a dataverse -t bot` and `-t systemuser`
(no extra connection). **Other environments** need the optional *Microsoft Dataverse (legacy)* connector.
Agents are Dataverse `bot` rows. With the optional *Microsoft Dataverse (legacy)* connector the app finds the user's Dataverse record in each
environment that has a database, lists `bots` owned by them and transfers ownership with `ownerid@odata.bind`. The new owner must already be a user in
that environment. Agents have a single owner. Verify with a dry run, then one agent, first.

## Scan report
After every scan the *Scan report* card lists, per environment, how many apps / flows / agents were listed and how many belong to the user, plus any
warnings (for example "not an admin in this environment"). Use *Copy* to share it when something looks missing.

* **Browser tab crashes with "Out of Memory"** → fixed in v1.3.0: one SDK client for the whole session, environments scanned one at a time, owner lookups
  capped (400 flows/environment) and limited to 4 at once. If it still happens, scan one environment at a time (pick it in the dropdown) and close other tabs.

* **Crash breadcrumb** → if a tab dies, the next load shows "Last time this page stopped unexpectedly while …" naming the environment/phase it was scanning.
* Large environments are read page by page (max 10 pages / 20,000 items per list) and the report tells you if a list was cut off.
* **Agents show 0 although the Dataverse tables were added** → `pac` names the data sources by display name (`agents`, `users`); v1.4.1 identifies them by primary key / entity set instead. 🩺 shows which data source each table mapped to.
* **Transfer "does nothing"** → the new owner's email must be entered first. v1.5.0 explains this inline, accepts Enter, and shows the result (dry-run or real) in the drawer.
* **Agents in other environments** → agents are read from the environment the app is deployed in. Run the deploy script again with that environment's ID (state is kept per environment in `.deploy-state/<envId>`).

## Copilot Studio agents (v1.6.0 – tenant-wide)
Discovery uses the **Power Platform inventory** (action *Query Power Platform resources*, type `microsoft.copilotstudio/agents`, property `ownerId`) so agents in **every environment**
show up from one deployment. Transfer uses *Reassign the owner of the bot* (`ReassignCopilotAgent`, body `NewOwnerAadUserId`).
Requirements: the connection's account must be a tenant/Power Platform admin and hold **System Administrator** in the agent's environment; the new owner needs the
**System Customizer** role there (temporarily) and a Microsoft 365 Copilot licence. Classic chatbots are not supported by the reassign API (HTTP 405).
If discovery shows 0, open the Scan report: it prints the owner ids it saw so the id format can be compared.

## v1.7.0 – only real Copilot Studio agents + new look
* The tenant inventory type `microsoft.copilotstudio/agents` also contains Agent Builder agents, CLI-harness agents and tool / MCP style entries. Every item is
  classified (`agent`, `agentbuilder`, `tool`, `mcp`, `cli`, `other`) from its inventory properties. **Only `agent` is shown and transferable by default**; the rest are
  counted in a banner ("N other inventory items are hidden") with a *Show them* toggle. The Scan report prints the classification counts and the property values it saw,
  so the rules can be tuned from real data.
* New interface: animated aurora background, profile hero with type-mix bar (blue = apps, orange = flows, aqua = agents – validated colour slots 1-3 with direct labels),
  icon stat tiles with count-up, tabs with counts, type chips, status dots, shimmer skeleton while scanning. Dark and light themes.

## v1.7.1 – agent transfer failures
* A failed transfer no longer clears the item list: the error stays on screen (full service text, HTTP status) with a plain-language "Why this usually fails" box and **Retry**.
* Agent transfer first calls *Reassign the owner of the bot*; if that fails and the agent lives in the app's own environment it falls back to a Dataverse assign.
* Known causes (Microsoft docs / community): the **new owner needs the System Customizer role** in the agent's environment (temporarily) and a Microsoft 365 Copilot licence;
  the connection account needs System Administrator there; **managed-solution** agents can be blocked (make an unmanaged edit or use the admin center *Change owner*);
  **classic chatbots** return HTTP 405.

## v1.7.2 – "HTTP 502 … only partially updated" when transferring an agent
That is the Copilot Studio reassign API refusing to finish. Documented cause: the **new owner lacks the System Customizer security role in the agent's environment**
(or isn't a user there / has no licence). The connector only shows a generic *"The response is not in a JSON format"*; the real reason is in `innerError`, which the app now shows.
1. Admin center → Environments → *(agent's environment)* → Users → new owner → Manage security roles → tick **System Customizer** → Save (wait 1-2 min).
2. Click **Retry** in the transfer panel. If a failed attempt left the agent half-updated, **↩ Restore original owner** puts it back.

## v1.7.3 – transferring an agent WITHOUT System Customizer
Microsoft's documented requirements for the new owner of a reassigned agent are only: a **Copilot Studio / Microsoft 365 Copilot licence** and **membership of the agent's environment**; the service
then grants *Environment Maker* itself. (System Customizer appears only in a community fix, most likely because adding any role creates the environment user record.)
* Add the new owner as a **member** of the environment first (admin center → Environments → *env* → Users → Add user, lowest role), wait 1-2 min, transfer.
* The app now asks you to confirm the checklist before a real agent transfer, and for agents in the app's own environment it **checks the new owner's user record first** and stops *before* calling the service (no half-updated agents).
* Only if it still fails: temporarily add System Customizer, retry, remove.

## v1.7.4 – built-in "add new owner to the environment" step (no roles)
Before a real agent transfer the app calls the Power Platform for Admins operation **Add Admin Power Apps Sync User** for each agent environment, which makes the new owner a
member (Dataverse user record) of that environment without assigning any security role – Microsoft's documented requirement for a reassign. Untick it in the panel to skip. If it fails
(for example the connection account lacks rights) the error is shown and the transfer still proceeds. Wait ~1 min and Retry if the reassign reports "partially updated".

## v1.7.5 – recovering agents left half-updated
* **History → "↩ Restore to <original owner>"** appears on every failed agent transfer and works after a page reload (the audit log is kept in the browser).
* Re-running a reassignment for the **same owner** is allowed for agents (repair mode): scan the new owner, select the agent, enter the same email, transfer.
* Failure tips now include the discriminating test (same agent → a different fully licensed user) and verification (open the agent in Copilot Studio as its owner).

## v1.7.6
Agent reassign retries once automatically (after 8 s) when the service answers HTTP 502 / "partially updated" – Microsoft's own error text says another reassignment is the repair.
Advisor findings (see chat): the most likely cause is the **new owner has no Copilot Studio licence / no enabled environment user**; check licence and sign-in first, or reassign to a healthy licensed admin.

## v1.8.0 – safe agent transfer protocol (no more corrupted agents from a batch)
Found by code review + an independent advisor review + a simulated Copilot Studio service (9 scenarios, `src/transferPlan.ts`):
* **Pilot / stop-on-first-failure:** agents are reassigned strictly one at a time; the first service failure STOPS the batch (remaining agents are `skipped`, untouched). Before, 3 parallel workers kept going and one click could half-update every selected agent.
* **Membership gate:** the new owner is added to each environment (Add Admin Power Apps Sync User) and, where checkable, confirmed; any failure blocks that environment's agents ("Not attempted – nothing was changed"). "user does not exist" is no longer mistaken for "already a member".
* **No automatic retry, no Dataverse fallback after a failed reassign** (both could worsen/hide a half-updated agent). Retry is manual, after fixing the cause.
* **Only real Copilot Studio agents** can be sent to the reassign API; tool / MCP / Agent Builder / CLI rows are refused. Classification no longer looks at display names.
* **Verification:** after a successful reassign the inventory is queried; the result is shown per agent (inventory may lag 5–15 min).
* **Restore / Undo** are audited, appear only for genuine "partially updated" failures, stop at the first failure, and use the options of the original batch.
Residual risk: the app cannot read licences. An unlicensed new owner can still half-update the *first* (pilot) agent – check the licence first; use History → Restore if it happens.

## v1.9.0 – "moved" now means CONFIRMED at the source
Audit result: every transfer is a real server-side admin API call (agents: `ReassignCopilotAgent`; apps: `Set-AdminAppOwner`; flows: `modifyPermissions` Owner role). The UI never changes ownership by itself.
But "success" used to mean only "the service answered 2xx". Now, after each transfer the owner is **read back from the source** (agents: Dataverse `bot.ownerid` in the app's own environment, otherwise the tenant inventory, re-read after 12 s;
apps: Get Admin App; flows: owner roles) and each row shows **Verified at the source** or **⚠ NOT confirmed**. Only confirmed rows leave the table; unconfirmed rows stay with a **🔄 Re-check at the source** button.
* Flows keep an immutable *creator*; a rescan now also checks the Owner role, so a transferred flow is no longer listed under the old owner.
* Membership settle time before an agent reassign raised from 4 s to 8 s.
* Where to look as the new owner: Copilot Studio → pick the SAME environment as the agent (e.g. *microsoft (default)*) → Agents. Admin center / inventory can lag 5–15 min.

## v1.9.1 – live agent count (deleted agents no longer listed)
The tenant inventory keeps showing deleted agents for a while. After the inventory read, every agent is now checked against the Dataverse `bot` table of its own environment: deleted agents and agents whose owner already changed are dropped, name/state are refreshed. The Scan report says how many were confirmed, how many deleted ones were removed, and how many could not be live-checked (environments this app cannot reach).

## v1.9.2 – accurate live agents, real operation log, auto-refresh
- **CLI / GitHub-Copilot-powered agents** (e.g. `copilotowner26`, `TESTOWNERTRANSFER`) are real Copilot Studio agents and are now listed (tagged "GitHub Copilot") instead of hidden.
- **Live check**: agents are confirmed against Dataverse; rows show `✓ live` or `⚠ not live-checked`. The inventory can still list DELETED agents, so for the exact count deploy the app into the agents' environment (e.g. `-EnvironmentId Default-<tenantId>`) or add the optional Microsoft Dataverse connector (the deploy script now offers it).
- **Agent pre-flight**: before reassigning, the agent must still exist in Dataverse, otherwise nothing is sent.
- **Operation log** (Transfer drawer and Diagnostics): every connector call, pre-flight, transfer, read-back result with timestamps; Copy log button.
- **Auto-refresh**: 5 s after a real transfer the user is re-scanned so the table shows live data.

## v1.9.4 – a failed agent transfer never takes the agent from the original user
- When the reassign fails half-way (HTTP 502 "partially updated") the app first READS the owner at the source: if the new owner is already confirmed it says so; if the original owner is still confirmed it says "nothing changed"; only otherwise it reassigns back to the original owner automatically (one attempt) and reads back again. The batch still stops at the first failure.
- New pre-flight: a disabled or non-interactive target user in the agent's environment blocks the transfer before anything is sent (environment this app runs in).
- If it still fails with the target a licensed environment member, the usual cause is the target's Copilot Studio licence/service plan - test by signing in as that user in Copilot Studio.

## v1.9.5 – licence-first guidance for the agent 502
Microsoft: agent ownership can only be reassigned to a user with an ACTIVE Microsoft 365 Copilot licence. If a transfer returns 502 "partially updated" while the target is an environment member and the app shows "Nothing changed … still the owner (CONFIRMED)", assign the licence to the target in the Microsoft 365 admin center, wait ~10 minutes, and retry. The pre-flight now says honestly when the target's user status could not be checked.

## v1.9.6 – live agents from Dataverse (any environment), no more false "nothing changed"
- The tenant inventory lags BOTH ways (transferred/deleted agents linger, new agents missing). Agents are now reconciled against Dataverse of each environment: this app's own environment natively, every other environment through the Microsoft Dataverse connector (added by the deploy script). Agents that exist in Dataverse but not yet in the inventory are added; deleted / already-moved ones are removed. Rows show `✓ live`.
- Read-backs (after a transfer) use the same Dataverse source. An inventory mismatch is never treated as proof of "nothing changed", and the automatic rollback only runs when Dataverse itself shows the agent is neither with the new nor the original owner.
- New: `↗ open` link on every row (opens the item in its own portal to check the Owner column) and `⬇ Download receipt` (the full operation log as a text file).
- Observed in a real tenant: a 502 "partially updated" can still end with the agent owned by the new user - always check the Owner column in Copilot Studio.

## v1.9.7 – transfer a whole solution
`📦 Solutions` (also Ctrl K → "Transfer a whole solution") lists the solutions that contain the scanned user's apps, cloud flows and Copilot Studio agents (read through the Microsoft Dataverse connector). Pick one to select all of that user's items in it, then transfer them with the normal verified pipeline (dry run, read-back, rollback protection).
Limits (by design): a solution itself has no owner; tables, security roles, plug-ins, model-driven apps are organisation-owned; classic workflows / connection references / environment variable values are not moved by this app; flows keep the OLD owner's connections until the new owner re-binds them; managed solutions may block some changes.

## v1.9.8 – Report studio (CSV + PDF)
`📄 Report` (or Ctrl K → "Report") opens a report for the scanned user: choose apps / flows / agents (or only the selected items), preview, then download a CSV (UTF-8 with BOM, opens in Excel) or a PDF (built in the browser, no libraries). Columns: type, name, id, created time, environment name, environment id, owner, state.

## v1.9.9 – new agents appear immediately, multi-user PDF report, agent 502 polling
- **Live source**: 🩺 Diagnostics now has a real "Live Dataverse test" per environment (✔ = agents are read live there, so a brand-new agent shows up on the next scan). If the live source is unavailable for some environments the main screen shows an amber banner with "↻ Re-scan now" instead of silently listing a stale inventory.
- **Agent transfer**: when the service answers 502 "partially updated", the app now polls the REAL owner for ~50 s (Copilot Studio often finishes the change after answering with an error) before deciding; only then does the read-before-rollback logic run.
- **Report studio**: add more users (emails, comma/space/new line); each is scanned across all environments; one CSV (all rows, Owner column) and one PDF with a section per user. Filter apps / flows / agents with the three count buttons.

## v1.9.10 – make the live Dataverse source reachable for other environments
- The environment list often omits each environment's Dataverse address, which silently disabled the live agent check outside the app's own environment. Missing addresses are now read per environment (and `$expand=properties.linkedEnvironmentMetadata` is requested when supported).
- The Dataverse connector is called with the organisation as `host` and, if that fails, as `https://host` (the working form is remembered).
- Transfer drawer: every item has a link to check its Owner in its own portal.
- **Most reliable setup**: deploy the app INTO the environment that holds the agents (`-EnvironmentId <environment id>`, for example your default environment). There the app reads and verifies agents natively, with no connector guesswork.

## v1.9.11 – Dataverse connector call matches Microsoft's own parameters
Cross-environment reads use `ListRecordsWithOrganization` with `organization = https://orgXXXX.crm.dynamics.com`, `entityName`, `$filter/$select/$top` and `accept` (found in public code-app samples). Parameters are matched by meaning, wherever the connector places them; the plain hostname is tried as a fallback.

## v1.9.12 – cloud flow transfer fix
The flow permission API rejected `roleName: "Owner"` (HTTP 400: accepted values are CanEdit, CanViewWithShare, CanView). Flows are now transferred by adding the new user as a **CanEdit co-owner** (what Power Automate shows as an owner); "Replace" then tries to remove the previous owner in a second call and reports honestly if Power Automate refuses (the creator stays recorded on the flow). Scan and read-back treat `Owner` (creator) and `CanEdit` (co-owner) as owners.

## v1.9.13 – flow "replace owner" removes the previous owner correctly
The previous owner is removed by ROLE id (looked up from the flow's owner list) after the new CanEdit owner was added first. Solution-aware flows are also owned in Dataverse; that record owner is not changed by this step.

## v1.10.0 – enterprise pack: email reports, schedules, notifications
Based on what admins ask for most (offboarding checklists, bulk reassign, orphan detection, telling the right people):
- **✉ Email this report** (📄 Report): recipients + CSV/PDF attachments + an HTML summary, sent from the signed-in admin's own mailbox through the **Office 365 Outlook** connector (the deploy script adds it as an optional connector; approve it on first launch).
- **⏰ Schedules**: save report definitions (users, apps/flows/agents, recipients, daily / weekly / monthly at an hour). They run **while the app is open** and catch up when it is opened after a missed run ("Run now" any time). A code app has no server, so nothing runs when nobody has it open.
- **✉ Email the new owner** (and optionally the previous owner's manager, looked up in Office 365 Users) after a transfer, with a per-item result table.

### Unattended reports (fully automatic, nobody has the app open)
Use a scheduled Power Automate cloud flow owned by an admin or service account (premium licence for the admin connectors):
1. Power Automate → Create → **Scheduled cloud flow** (e.g. weekly Monday 08:00).
2. Add **Power Apps for Admins - Get Apps as Admin** (per environment), **Power Automate Management - List Flows as Admin**, filter by the user's id, and **Create CSV table**.
3. Add **Office 365 Outlook - Send an email (V2)** with the CSV as attachment.
4. Put the flow in a solution with connection references so it can be reassigned later (this app can do that).

## v1.10.2 – more complete scans (apps, flows, all kinds of agents) in every environment
Based on the connector schemas and Microsoft's inventory docs:
- **Cloud flows**: the admin flow-list operations expose `$top` but no continuation parameter, so the scan now asks for pages of 250 (falls back if rejected) and tries `$skiptoken` anyway, stopping safely when a page adds nothing. If the first list operation returns nothing the next one is tried. The V2 list has no creator, so owners are looked up per flow (up to 400 per environment). In environments with Dataverse, `workflow` rows (category 5) owned by the user are cross-checked and any solution flow the list missed is added. (Flows in "My flows" exist only in the flow service, so only the admin API can see them.)
- **Apps**: canvas apps from the admin list plus **code apps** found through the tenant inventory (tagged "Code app").
- **Agents**: Copilot Studio agents, GitHub-Copilot-powered agents and **Agent Builder** agents are shown by default (tools / MCP / other stay behind the toggle). Only classic Copilot Studio agents are checked against the Dataverse `bot` table; Agent Builder agents are shown as the inventory reports them.
- The Scan report ends with "Per environment (apps / flows / agents)" so you can compare each environment with its portal.

## v1.11.0 – agent flows and Copilot Studio "Workflows"
Copilot Studio's **Workflows** page lists "workflow agent flows" (`microsoft.powerautomate/m365agentflows`); "agent flows" are `microsoft.powerautomate/agentflows`. Both are cloud flows with a Dataverse `workflow` row (`workflowEntityId`). The scan now reads them from the tenant inventory in every environment, shows them in the **Flows** tab with an "Agent flow" / "Workflow" tag and tags matching flows already found by the flow list.
Transfer: the new owner is added as a CanEdit co-owner through the flow API **and**, for Dataverse-backed flows (solution, agent, workflow), the Dataverse `workflow` owner is set to the new owner through the Microsoft Dataverse connector (update row). The read-back confirms through the flow owner list or the Dataverse owner, whichever shows the new owner. If one route is refused the row says which one worked.

## v1.12.0 – Blast Map: breached staff, safe containment, automatic alerts
Open the **Blast Map** tab. In Demo mode press *Load all staff*, then *Check for breaches*.

1. **Find**: checks staff addresses in Have I Been Pwned, or takes a list of known leaks. Passwords in a pasted list are deleted and never kept.
   Before every check the app looks up a known test address; if that fails nobody is reported as clean.
2. **Map**: every app, flow, agent and connection that runs on that person, with items changed after the leak marked.
   **Classic Copilot Studio agents** come first: each can be **quarantined** (blocked for users, not deleted, with Undo) or handed over.
   Blast Map never chats with an agent. Copilot Credits are charged for agent use (answers, actions); Microsoft's billing page does not list these admin calls.
   GitHub Copilot harness and Agent Builder agents are listed and can be handed over, without quarantine. Amazon Bedrock is parked for later (`aws/`).
   Old V1 classic chatbots (Power Virtual Agents) are not in Microsoft's inventory; look at them in the admin center.
3. **Contain**: pause changed flows, hand over to a safe owner, lock the login. *Dry run* is on by default, pauses / hand overs / sign-in blocks have Undo,
   and the signed-in admin cannot lock their own account. *Thief is active now* puts the lock first.
4. **Evidence for the police**: open the sign-in log CSV from the Entra admin center; the app lists unknown IP addresses with approximate location and times and
   writes an evidence pack (HTML, with the SHA-256 of the source file). An IP address shows a network, not a person.
5. **Automatic alerts**: *Download the flow* creates a Power Automate solution with your settings. Import it, pick the connections, turn it on. It runs at 00:10, 06:10, 12:10 and 18:10 UTC.

### Connections for Blast Map (all optional, a missing one only switches off its buttons)
| Connector | Id | Used for |
|---|---|---|
| Have I Been Pwned (Independent Publisher, premium, own API key) | `shared_haveibeenpwnedip` | breach check |
| Microsoft Entra ID | `shared_azuread` | revoke sessions, block sign-in |
| Power Automate for Admins | `shared_microsoftflowforadmins` | pause / resume any flow as admin |
| Power Platform for Admins V2 (already used) | `shared_powerplatformadminv2` | find, quarantine and hand over agents |

The alert flow also uses Office 365 Users, Office 365 Outlook, Microsoft Teams and RSS.

### Limits to know
- The Have I Been Pwned connector checks one address at a time. It has no whole-domain search and no detail of password-stealing malware logs.
- A hand over does not move connections. The new owner must sign in to their own before the lock, or the flow stops.
- Revoking sessions stops new tokens; open access can last about 1 hour and some apps keep their own session. Accounts synced from a local Active Directory must also be disabled there.
- The alert flow reads the first 999 people in the directory and says so when there are more. Brand mentions come from news and Reddit search, can be false alarms, and items a feed publishes late can be missed. Fake social media accounts are not detected directly.
- Breach data and staff emails are personal data: agree the use with your privacy contact first.
- **Not yet tested in a live tenant**: the connector calls, agent quarantine and the import of the flow. Try one test account first and read 🩺 Diagnostics.

`npm test` checks the leak parser, lock guard, alert flow structure and evidence pack.

## v1.13.0 - Blast Map: fire drill, thief timeline, safe new owner, manager brief
- **Fire drill**: pretend up to 10 logins leak today and rank people by the running flows that may stop. Reads only. The next drill shows if it got better.
- **Thief timeline**: joins the Entra sign-in log with your apps, flows and agents and lists what changed within 2 hours after an unknown sign-in. Also goes into the police pack. Only the last change of each item is known; timing is a lead, not proof.
- **Safe new owner**: before a hand over (also in dry run) the new owner is checked for leaks. An urgent leak stops the hand over. This sends the new owner's address to Have I Been Pwned.
- **Manager brief**: one plain page with what happened, what could stop, what was done and what is unknown. Made in the browser, no AI and no credits.

No new connector is needed. In Demo mode press *Use sample log* to see the timeline.

## v1.14.0 - Blast Map: stop the attack, find the cause, close it
- **Stop the attack** (*Thief is active now*): one button blocks sign-in, ends all sessions, pauses flows and quarantines classic agents changed after the leak. Dry run first; you cannot lock your own account. All but the session revoke can be undone.
- **Lock from your phone (optional)**: tick *Ask me "Lock this login?"* before you download the flow, or deploy with `-AskToLock`. The flow sends an approval when a password leaked. Only *Approve* blocks sign-in and ends sessions. Rejecting or no answer within 1 day changes nothing. People who receive the alerts are never offered for locking. Needs the Approvals and Microsoft Entra ID connections. An alert flow that is already installed is not replaced: delete the solution first, or download and import it again.
- **Find the cause**: fixed rules (no AI, no credits) on the leak and the sign-in log: malware, guessed password, reused password, old mail program, device code, stolen session, no second check. Each shows why and how sure it is. It is a lead, not proof. The alert email also shows a first guess.
- **Close it**: a checklist in Microsoft's order plus the fixes for the causes found. The case closes only when the login is locked, every point is done or not needed, and no address you ticked gets in again after the lock. You download the sign-in log a second time for that check. Steps you mark yourself are not verified.

Limits: Microsoft warns that the Entra ID connector may not work as expected with multifactor Conditional Access, so test the lock with a test user. The log columns for client app, device code and second check are optional; without them those rules stay silent. Not tested in a live tenant yet.

## v1.15.0 - Blast Map: whole-domain search, fake websites, fake accounts
### Check whole domain
Finds every breached address of your domain at once, also old staff and shared mailboxes, and marks the ones that are not active staff. Only the domain name is sent.
1. On haveibeenpwned.com, open the dashboard, add your domain under Domain search and prove that you own it. Small domains can be free; the API key needs a paid plan.
2. Run the deploy script with `-DomainSearch`. It adds the read-only custom connector from `connector/`.
3. When asked, create a connection for "Pwned Domain Search" and type your API key there.

The websites listed in malware logs need their Pro plan; without it the rest still works. This covers breaches the service knows, not the whole dark web. Have I Been Pwned can also email you by itself when a verified domain is in a new breach. The Power Automate flow still checks staff one by one.

### Fake websites
Tries up to 60 likely lookalike names of your domain (typing mistakes, other endings, words like "login"). The flow looks once a day at 00:10 UTC, reports names registered the day before, and lists all registered names on Mondays. Country endings often give no registration date, so those appear only on Mondays. It uses Google Public DNS and the domain registries through the built-in HTTP action (premium; your data policy must allow it). Registered does not mean fake. Mark your own names with *This is ours* before you download the flow.
Inside the app the check works only if an admin adds `https://dns.google` to connect-src in the content security policy.

### Fake social media accounts
Facebook, Instagram, X, LinkedIn, TikTok and YouTube give apps no open search. The app opens the right search and help page for each and keeps your result. For automatic alerts it prepares a Google Alert whose RSS address you paste into the flow settings. Google sees only part of these networks.

Not tested in a live tenant yet: the custom connector, the HTTP steps and the registry answers.

## v1.16.0 - Blast Map: dark web trackers, account search, trace map

**Fixed:** in earlier versions, when Have I Been Pwned refused the key, the alert flow could end without an email. Now it reports "NOT checked". Replace an older flow.

| New | How it works | Limits |
|---|---|---|
| Ransomware leak sites | the flow reads the public tracker ransomware.live every 6 hours | names can match another company. Its terms limit republishing the data |
| Malware logs | the flow asks Hudson Rock once a day how many staff computers are in stolen-login logs (sends your domain) | counts only. The answer format comes from public examples; if it changes, the email says "not checked" |
| Fake website signs | the flow opens new lookalike sites from Microsoft's servers and marks those that show your name and ask for a password | a site can hide from servers |
| Social accounts | `-AccountSearch`: Brave Search finds account pages with your name, in the app and once a day in the flow | only what the search engine has seen |
| Whole domain in the flow | with `-DomainSearch`, one question covers all addresses, also old staff | the domain must be verified |
| Trace map | places of unknown sign-ins, VPN, Tor, proxy and server check (`-IpCheck`, sends only the address to ipapi.is), network owner, letter to keep logs | a place is the network's, not the person's. Hidden home proxies are often not detected |
| Slip finder | looks in your own log for the same session or unusual device at an address without VPN | a lead, not proof. It can be an innocent person |

The flow is refused by some environments when it uses custom connectors. The script then adds it without them.
Only the police can ask a network owner who used an address. Do not contact, track or hack back.
The map data is Natural Earth (public domain). `tests/flowsim.ts` runs the whole flow with pretend answers.

## v1.17.0 - Blast Map MCP for Copilot Studio, attack radar

**MCP connector** (`connector/blast-map-mcp.*`, `-Copilot`): eight read-only tools for a Copilot Studio agent, inside the connector, so nothing is hosted. Setup, instructions and cost: `copilot/README.md`.
- Tools: check email, domain, dark web, address, fake websites, fake accounts, suspicious message, and an action plan with fixed steps.
- It cannot lock, pause or quarantine. That stays in the app, because a pasted scam message could try to give the AI orders.
- A failed check is returned as "not checked", never as clean. Links in a suspicious message are not opened.
- Needs generative orchestration, which uses Copilot Credits unless the user has a Microsoft 365 Copilot licence.
- Connector code may run for 2 minutes (Microsoft Learn, "Write code in a custom connector"). Each free source gets 20 seconds; slower answers are reported as not checked.

**Attack radar**: reads a sign-in log of all users and lists addresses that used a decoy account, tried 5 or more accounts in a day, or guessed 10 or more times on one account. Offers a block list for Entra named locations. Addresses where several of your people sign in normally are never on that list. Slow attacks from many addresses can stay hidden.

Tests: `npm test`, and `pwsh tests/mcp.test.ps1` for the MCP script.

## v1.18.0 - Blast Map: results list in Teams and a classic agent without AI
- `-ResultsSite "https://company.sharepoint.com/sites/Security"`: the alert flow saves its findings in the SharePoint list "Blast Map Results" (it makes the list itself). Show the list as a Teams tab: no agent, so no Copilot Credits.
- The same option adds the flow **Blast Map - Answers for the agent**. A classic Copilot Studio agent calls it from the menu topic `copilot/classic-menu.topic.yaml`. It only reads saved results. Set-up and cost: `copilot/CLASSIC-AGENT.md`.
- Each answer shows the time of the last check, and warns when it is older than 13 hours or when a part was not checked.
- If saving fails, the alert is still sent and a second mail says that the list is out of date.
- `-ReplaceAlertFlow` replaces an alert flow that is already installed, so the old solution need not be deleted by hand.
- The list names staff: use a private site and share the agent only with security people.
- Not tested in a real tenant. The topic was checked against Microsoft's published topic schema, the flows with a simulator.

## v1.19.0 - Dashboard: staff, dark web, fakes, and Azure, AWS and AI breaches
A third tab, **Dashboard**, shows what the alert flow saved in the SharePoint list "Blast Map Results" (30 days): breached people, own and supplier sites, dark web findings, fake websites and social accounts, brand mentions. "Open in Blast Map" fills in the person.
It also shows, for **Azure and Microsoft**, **AWS** and **AI**:
- known holes: the CISA list of holes that attackers use (last 180 days, with the official action) and the US vulnerability database NVD (last 30 days, with score);
- breach news of the last 7 days from Google News;
- general advice by fixed rules, not AI.
And for everybody: the biggest services newly listed at Have I Been Pwned (90 days) and the newest names on ransomware leak sites. Leak sites do not say which cloud a company used.

Everything is refreshed in every run of the flow, four times a day. No Copilot Credits.

### Connect it
1. Deploy with `-ResultsSite "https://company.sharepoint.com/sites/Security" -ReplaceAlertFlow`.
2. Turn on **Blast Map - Breach watch** and run it once. It makes the list.
3. Run the same command again **without** `-ReplaceAlertFlow`. This connects the list, because a list can only be connected after it exists.

Everybody who opens the Dashboard needs their own read access to the SharePoint list.
Checked with the real answers of CISA, NVD and Google News. Not tested: the SharePoint connection in a real tenant.

## v1.21.1 - the Dashboard gets every function of the connector, and "Refresh now"
- Fixed: "The live dashboard is not connected yet" after a deployment in which every step said OK. Found in a real deployment. `pac connector update` changes the connector in Dataverse, and `pac code add-data-source` reads a copy of it from Power Platform. Seconds after the update that copy was still the old one, without the three functions of v1.21.0. Likely cause, not proven in a tenant: the copy arrives late.
- The script now compares the copy with `connector/free-checks.swagger.json`. If functions are missing it says so, waits and fetches the copy again (3 tries, about 2 to 3 minutes in all, no question asked). If the copy is still old, it adds the missing functions to the app from that file, in the form the generator of `pac` writes. If the update of the connector itself failed, it says which parts stay off.
- The Dashboard works with the parts it has and names the parts that are not connected. Before, one missing function gave an empty page.
- **Refresh now** (before: Check now) asks every source at that click, also NVD, malware logs and lookalike websites. To respect the free services it does not ask the same source twice within 1 minute (NVD 2 minutes, with 7 seconds between its questions; malware logs and lookalikes 5 minutes).
- Opening the page, or coming back to its tab, asks the fast sources at once. By itself the page now asks news every 3 minutes and the CISA and breach lists every 15 minutes.
- **When each source last answered** shows the time for every source, and the progress line counts the questions. The page is as fresh as each source: "now" means asked at that moment.
- The button does not start the alert flow. Microsoft lets a code app start only solution flows with a Power Apps trigger, not scheduled flows, and the Power Automate Management connector has no "run" action. The button asks the sources directly, so the flow is not needed for this page.
- Checked against the generator inside the real `pac` 2.17.1 with pretend service answers (old copy, copy that arrives late, copy that never arrives). Not tested: a real tenant, `pac` 2.12.2, and Windows itself.

## v1.21.0 - Live Dashboard, and a guide in the Ownership tab
- The **Dashboard** fills itself. No SharePoint list, flow or key is needed: the app asks the public sources through the connector "Blast Map Free Checks" (three new read-only operations: `ListAttackedHoles`, `ListNewHoles`, `ListSecurityNews`).
- While the page is open and visible it asks again: news every 5 minutes, the CISA and breach lists every 30 minutes, NVD every hour, malware logs and lookalike websites every 6 hours. **Check now** asks the fast sources again. When the app is closed nothing is checked: for that, use the alert flow.
- The first time, press **Start watching**. Domain names then go to Hudson Rock, lookalike names to Google DNS and brand names to Google News. No staff address is sent.
- People are not checked automatically, because the free breach service allows only a few checks an hour. People you check in Blast Map show up on the Dashboard until the app is closed.
- A source that gives no clear answer is listed, and its number is a question mark, never a zero. The last good answer stays on the page.
- If the SharePoint list of the alert flow is connected (`-ResultsSite`), its people, social accounts and dangerous sites are added.
- The **Ownership** tab explains what each function does.

## v1.20.3 - the free-checks connection is made by the script
- Fixed: "The connector was not found yet: error: unknown option '-e'". Found in a real deployment. Microsoft's `pa` tool reads the environment from `power.config.json` when that file is in the current folder, and then does not accept `-e`. The script now starts it in an empty folder, always with `-e <environment>` (and `--cloud` for the US government and China clouds).
- If the saved sign-in of that tool is too old, the script signs in once more and tries again.
- The new connection is used right away, also when `pac connection list` does not show it yet.
- If the connection still cannot be made, the script says what to click, and the deployment goes on.
- Checked against the real `@microsoft/power-apps-cli` 1.6.0 with pretend service answers. Not tested: a real tenant, and Windows itself.

## v1.20.2 - the free checks can be installed
- Fixed: Power Platform refused the connector code ("Formatting is an ambiguous reference"). Found in the first real deployment. `tests/compile.test.ps1` now compiles the connectors with Microsoft's documented set of namespaces.
- An existing "Blast Map Free Checks" connector is updated in each deployment.

## v1.20.1 - zero-touch deployment
- `-ZeroTouch`: no questions. Missing connections are made with Microsoft's `@microsoft/power-apps-cli` (pinned version), only for the account that is signed in to `pac`. Keyed extras are never made.
- A new version in a new folder updates the same app: settings come from the older folder next to it.
- If a tenant rule blocks only the free checks, the app is published without them. `-NoFreeCheck` also takes them out of an existing app.
- Not yet run against a real tenant.

## v1.20.0 - free for everybody: no keys, and three new ways to prepare
**Why:** without a paid key the breach buttons were gray and the lookalike search showed a red error. Now the default setup needs no key and no button is gray without a reason.

### What changed
- **Blast Map Free Checks**: one custom connector without a key, added by the deploy script by default (`-NoFreeCheck` skips it). It only reads, and it can only call four fixed addresses.
- **Check for breaches** uses the free service XposedOrNot. Before the first check the app says plainly that the addresses are sent there. At most 10 addresses per run, with a pause between them, and a Stop button.
  An address is shown as **NOT checked** when the service did not answer, reached its limit or answered in a form the app does not know. It is never shown as clean.
  The free service knows fewer breaches than paid ones. Its own text says the free use is "for personal and low-volume use": for regular checks of all staff, use one of its plans.
- **Check domain in malware logs** shows counts from Hudson Rock. These are counts only. It does not search the addresses of your domain in breaches.
- **Find lookalike websites** works inside the app through the connector. Without it you get a calm text with the next step.
- **No silent gray.** A button whose connection is missing can be clicked and says what to do. A button that waits for input says what to type.
- **These are known leaks** now says what it did and scrolls to the result.
- **Alert flow without a key** (default). It reads the public list of breaches (your suppliers), malware-log counts, lookalike websites, CISA, NVD and news.
  It does **not** check staff email addresses one by one: no free service allows that on a schedule. Every email, the Teams message and the Dashboard say "staff emails not checked".
- **Deploy script**: after `pac env select` it explains the harmless "non-recoverable error". When publishing is blocked by a connector rule (`AcpDlpPolicyEvaluation`) it names the blocked connectors and the place to allow them:
  Power Platform admin center > Manage > Environment groups > your group > Rules > Advanced connector policies > Add connectors > Save > **Apply changes** (top left). Without a group: Security > Data and privacy.
- Left out because of their terms: ransomware.live (company use only with its written approval) and the Reddit search feed. See `THIRD-PARTY.md`.

### New: Supplier shock
Compares the public list of breached companies (24 months) with the connections of the people in the box. Example: "Sample CRM was breached on 12 December. Alex has 1 connection to it and owns 2 running flows. Change the key of that connection, check the runs since that day."
- Matches are strict: a short table of known connectors, or exactly the same name as the breached website. "Box" does not match "Dropbox", and Microsoft's own connectors (Teams, Planner, Forms) are never matched by name. Every match is called **possible match, not proof** and gives its reason.
- It says what it could not read: people whose connections failed, and connectors your company built itself.
- It cannot see which flow uses which connection. It lists the running flows of the connection owner.
- Vulnerability lists (CISA KEV) are not used here: a hole in a product is not a breach of that supplier, and the names match too loosely.
- Similar products exist: SaaS security tools such as Nudge Security map integrations and alert on supplier breaches. This is a small free helper for Power Platform connections, not a replacement for them.

### New: Breach rehearsal
A 10-minute practice in 5 steps (first alert, unknown sign-in, changed flow, a supplier calls, back to work), told with the real flows and agents of one person. One decision per step, with a fixed explanation, a score and a one-page result with the gaps. It is marked REHEARSAL on screen and in the download. It reads only and tells nobody.
Free exercise kits exist, for example "Exercise in a Box" (UK and Australia) and the CISA Tabletop Exercise Packages. They are broader; this one is short and uses your own items.

### New: Emergency card
One printable page: who decides, the phone numbers you type, the first 6 steps, official places to report, and the people with the most running flows from the fire drill with a backup owner.
What you type stays in this browser. Phone fields take only phone characters, and the card never asks for a password. No phone number is printed that you did not type.
It follows the idea of the IT emergency cards of the German BSI and the Swiss NCSC, with your own flows added.

### Optional extras with your own key
Not needed and not set up by default. The app shows them only when their connection exists.
| Extra | Switch | Key |
|---|---|---|
| Have I Been Pwned: breach check with more sources, and the flow checks staff one by one | `-WithKeys` | Have I Been Pwned |
| "Lock this login?" question in Teams | `-WithKeys -AskToLock` | Have I Been Pwned |
| Whole-domain breach list | `-DomainSearch` (in the flow also `-WithKeys`) | Have I Been Pwned |
| Automatic search for fake social accounts | `-AccountSearch` | Brave Search |
| VPN check on the trace map | `-IpCheck` | ipapi.is |
| Copilot Studio helper (MCP) | `-Copilot` | your keys in one line |

### Limits and what is not tested
- Tested with pretend answers only: the connector script, the flow and the deploy script. Not tested in a real tenant: creating the connector with its script, and the 5-second limit of connector scripts with the long breach list.
- The free breach service counts requests per IP address. Connectors share Microsoft's addresses, so the limit can be reached early. The app then says "NOT checked" and how long to wait.
- The Hudson Rock address and the Google News feed have no clear written terms. Turn off "malware logs" or leave the brand names empty if your company needs that.

