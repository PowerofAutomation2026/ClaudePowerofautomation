# Start here: test deployment

**Needs:** Windows, a Power Platform admin account, a **test** environment with Dataverse and code apps turned on, and Power Apps Premium.
**No API key is needed and this tool costs nothing** (MIT licence). Microsoft's own licences still apply: Power Apps Premium for code apps, and premium or custom connectors in Power Automate for the alert flow.

1. Unzip the whole folder, for example to `C:\BlastMap`. Do not run it from inside the zip.
2. Double-click **Deploy.cmd** and sign in.
3. Enter the environment ID of your **test** environment (the long id after `/environments/` in the address of make.powerapps.com).
4. If a connection is missing, the script opens the page. Create it, go back to the window and press Enter. For **Blast Map Free Checks** there is nothing to type: choose it and click Create. Microsoft requires a person to sign in once per connection; after that, later runs need no clicks there.
5. Open the link shown at the end.

**Zero touch:** add `-ZeroTouch`. The script then never stops to ask. It makes the missing connections itself with Microsoft's Power Apps CLI, takes the settings from an older folder next to this one, and goes on without the free checks if they cannot be added. The first time, a browser window can ask which account to use: choose the same admin account.

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Deploy-OwnershipCommandCenter.ps1 -EnvironmentId "<environment id>" -SkipAlertFlow -ZeroTouch
```

Or, with the alert flow, run this in PowerShell from the unzipped folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Deploy-OwnershipCommandCenter.ps1 -EnvironmentId "<environment id>" -AlertTo "security@company.com" -CompanyDomains "company.com" -Brands "My Brand"
```

If the window shows "non-recoverable error" after the environment is chosen, and the name of your environment was shown, go on: it is harmless.
If publishing is blocked by a connector rule, the script names the blocked connectors and where an admin allows them.

The script installs Node.js and the Power Platform CLI if they are missing, builds and publishes the app, and adds the Power Automate alert flow **turned off**.
Running it again updates the app and leaves an existing flow alone.

## Connections
| Connection | Without it |
|---|---|
| Power Apps for Admins, Power Platform for Admins, Power Platform for Admins V2, Power Automate Management, Office 365 Users | needed: the script waits for them |
| Blast Map Free Checks (no key; the script adds the connector, you click Create once) | no free breach check, no malware-log count, no lookalike search, no supplier shock. You can still paste known leaks |
| Microsoft Entra ID | no session revoke or sign-in block |
| Power Automate for Admins | no flow pause |
| Office 365 Outlook, Microsoft Teams, RSS | no alert flow |
| Microsoft Dataverse | new agents can show up later in other environments |

## First test (10 minutes)
1. The app opens in Live mode. Switch to **Demo mode** first (Ctrl+K) and try Blast Map: nothing real is changed.
2. Go back to Live and open 🩺: rows for the connections you made should say "bound".
3. Use a **test user** who owns one test flow and one classic Copilot Studio agent. Type their email, **These are known leaks**, **Show blast map**. Then try **Check for breaches** with one address.
4. Keep **Dry run** on and press each button once. Then turn it off and quarantine the test agent, check it, and press **Undo**.
5. Turn on the flow in Power Automate and run it once.

## What gets installed
| Component | Type | Where |
|---|---|---|
| Ownership Command Center | Power Apps code app | your environment, Apps |
| Blast Map - Breach watch (`BlastMapBreachWatch`) | unmanaged solution | Solutions |
| Blast Map - Breach watch | cloud flow, 4 times a day, off at first | inside the solution |
| Office 365 Outlook, Microsoft Teams (and RSS with `-Brands` or `-ResultsSite`, SharePoint with `-ResultsSite`) | 2 to 4 connection references | inside the solution |
| Blast Map Free Checks | custom connector without a key (skip it with `-NoFreeCheck`) | Custom connectors |

No app registration, no Dataverse tables, no security roles, no Azure or AWS resources. Logs and settings of the app stay in the browser of the admin.

## Results in Teams, and the classic agent (optional)
Add `-ResultsSite "https://company.sharepoint.com/sites/Security" -ReplaceAlertFlow` to the command, with a **private** site. Then follow `copilot/CLASSIC-AGENT.md`.

## Dashboard
It works by itself: open the **Dashboard** tab and press **Start watching**. It asks again while the page is open. For checks while the app is closed, add the alert flow. Extra, not needed: with `-ResultsSite` the results of that flow are saved in a SharePoint list and added to the Dashboard.

## Optional extras with your own key
Not needed. Have I Been Pwned (`-WithKeys`, `-AskToLock`, `-DomainSearch`), Brave Search (`-AccountSearch`), ipapi.is (`-IpCheck`), Copilot Studio helper (`-Copilot`). See README, "Optional extras with your own key".

## Remove it
Delete the app in make.powerapps.com → Apps. Delete the flow and the solution under Solutions. Delete connections you no longer need.

More detail and limits: `README.md`, sections v1.12.0 to v1.20.0. Licence: `LICENSE` (MIT). Data sources and their terms: `THIRD-PARTY.md`.
