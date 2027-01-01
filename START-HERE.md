# Start here: test deployment

**Needs:** Windows, a Power Platform admin account, a **test** environment with Dataverse and code apps turned on, and Power Apps Premium.
For the breach check you also need your own Have I Been Pwned API key.

1. Unzip the whole folder, for example to `C:\BlastMap`. Do not run it from inside the zip.
2. Double-click **Deploy.cmd** and sign in.
3. Enter the environment ID of your **test** environment (the long id after `/environments/` in the address of make.powerapps.com).
4. If a connection is missing, the script opens the page. Create it, go back to the window and press Enter. Microsoft requires a person to sign in once per connection; after that, later runs need no clicks there.
5. Open the link shown at the end.

Or, without questions except the sign-ins, run this in PowerShell from the unzipped folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Deploy-OwnershipCommandCenter.ps1 -EnvironmentId "<environment id>" -AlertTo "security@company.com" -CompanyDomains "company.com" -Brands "My Brand"
```

Add `-AskToLock` to get a "Lock this login?" question in Teams when a password leaks. Only your *Approve* locks the login.

The script installs Node.js and the Power Platform CLI if they are missing, builds and publishes the app, and adds the Power Automate alert flow **turned off**.
Running it again updates the app and leaves an existing flow alone.

## Connections
| Connection | Without it |
|---|---|
| Power Apps for Admins, Power Platform for Admins, Power Platform for Admins V2, Power Automate Management, Office 365 Users | needed: the script waits for them |
| Have I Been Pwned (your key) | no breach check; you can still paste known leaks. No alert flow |
| Microsoft Entra ID | no session revoke or sign-in block |
| Power Automate for Admins | no flow pause |
| Office 365 Outlook, Microsoft Teams, RSS | no alert flow |
| Pwned Domain Search | no whole-domain check. Run with `-DomainSearch` to add it |
| Brand Web Search (Brave Search key) | no automatic search for fake social accounts. Add it with `-AccountSearch` |
| IP Address Check (ipapi.is key) | no VPN check on the trace map. Add it with `-IpCheck` |
| Blast Map MCP (your keys in one line) | no Copilot Studio helper. Add it with `-Copilot`, then follow `copilot/README.md` |
| Approvals | only for `-AskToLock`: the "Lock this login?" question |
| Microsoft Dataverse | new agents can show up later in other environments |

## First test (10 minutes)
1. The app opens in Live mode. Switch to **Demo mode** first (Ctrl+K) and try Blast Map: nothing real is changed.
2. Go back to Live and open 🩺: rows for the connections you made should say "bound".
3. Use a **test user** who owns one test flow and one classic Copilot Studio agent. Type their email, **These are known leaks**, **Show blast map**.
4. Keep **Dry run** on and press each button once. Then turn it off and quarantine the test agent, check it, and press **Undo**.
5. Turn on the flow in Power Automate and run it once.

## What gets installed
| Component | Type | Where |
|---|---|---|
| Ownership Command Center | Power Apps code app | your environment, Apps |
| Blast Map - Breach watch (`BlastMapBreachWatch`) | unmanaged solution | Solutions |
| Blast Map - Breach watch | cloud flow, 4 times a day, off at first | inside the solution |
| Have I Been Pwned, Office 365 Users, Office 365 Outlook, Microsoft Teams, RSS (and Approvals, Microsoft Entra ID with `-AskToLock`) | 5 or 7 connection references | inside the solution |
| Pwned Domain Search, Brand Web Search, IP Address Check, Blast Map MCP | custom connectors, only with `-DomainSearch`, `-AccountSearch`, `-IpCheck`, `-Copilot` | Custom connectors |

No app registration, no Dataverse tables, no security roles, no Azure or AWS resources. Logs and settings of the app stay in the browser of the admin.

## Results in Teams, and the classic agent (optional)
Add `-ResultsSite "https://company.sharepoint.com/sites/Security" -ReplaceAlertFlow` to the command, with a **private** site. Then follow `copilot/CLASSIC-AGENT.md`.

## Dashboard (optional)
Deploy with `-ResultsSite` and `-ReplaceAlertFlow`, turn on and run the flow **Blast Map - Breach watch** once, then run the same command again without `-ReplaceAlertFlow`. To look first, open the Dashboard tab in Demo mode.

## Remove it
Delete the app in make.powerapps.com → Apps. Delete the flow and the solution under Solutions. Delete connections you no longer need.

More detail and limits: `README.md`, sections v1.12.0 to v1.19.0.
