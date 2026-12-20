# Agent 365 Admin: a credit-free custom connector for Microsoft 365 Copilot agents

Manage **Agent Builder** agents, and every other Microsoft 365 Copilot agent in the tenant, from Power Automate and Power Apps.
There is no built-in connector for this.

**No Copilot Credits.** Every operation is a Microsoft Graph admin call to the Copilot admin catalog
(`https://graph.microsoft.com/beta/copilot/admin/catalog/packages`). Nothing goes through Work IQ, Copilot Studio or pay-as-you-go billing.

> **Sending a prompt to an agent** is a separate connector, [Agent 365 Ask](../Agent365Ask/README.md), because Microsoft's only API
> for that is Work IQ (`workiq.svc.cloud.microsoft`), and it is billed in Copilot Credits. The deploy script leaves it out
> unless you add `-IncludeAskConnector`, so the default install is credit-free.

## Deploy (zero touch)
```powershell
.\DeployAgent365Connector.cmd                                   # double-click it: the only question is the environment ID
.\DeployAgent365Connector.cmd -EnvironmentId <guid>             # no question at all
.\DeployAgent365Connector.cmd -EnvironmentId <guid> -RotateSecret            # issue a new client secret
.\DeployAgent365Connector.cmd -EnvironmentId <guid> -IncludeAskConnector     # also 'Agent 365 Ask' (uses Copilot Credits)
.\DeployAgent365Connector.cmd -EnvironmentId <guid> -AgentLibrarySiteUrl https://contoso.sharepoint.com/sites/AI   # + Agent library list
.\DeployAgent365Connector.cmd -EnvironmentId <guid> -SkipSampleFlows         # connectors only
.\DeployAgent365Connector.cmd -EnvironmentId <guid> -ReinstallSampleFlows    # import the sample flows again (overwrites them)
```
With no arguments the default is the credit-free test install: **Agent 365 Admin** + **Agent 365 Chat** + two sample flows.
The environment ID is a GUID or `Default-<GUID>`; a pasted maker-portal address that contains it works too, and a wrong
entry is asked for again. `-SkipAskConnector` is still accepted (it is now the default, so it changes nothing).
`.\scripts\Deploy-Agent365Connector.ps1` takes the same switches.
The script:
1. Installs Azure CLI and the Power Platform CLI if they are missing.
2. Signs you in to both.
3. Creates (or reuses) the Entra app registration **Agent 365 Admin Connector** with delegated Graph permissions
   `CopilotPackages.ReadWrite.All`, `CopilotPackages.Read.All`, `User.ReadBasic.All` and `offline_access`, and grants admin consent.
   Only with `-IncludeAskConnector`, it also creates the Work IQ service principal and adds the delegated permission `WorkIQAgent.Ask`.
4. Creates (or reuses) the unmanaged solution **Agent365Admin**.
5. Creates **Agent 365 Admin** and **Agent 365 Chat** (and, with `-IncludeAskConnector`, **Agent 365 Ask**) in that solution, or updates them in place when you run it again.
6. Reads each connector's own redirect URL and adds it to the app registration (see [AADSTS50011](#sign-in-fails-with-aadsts50011-redirect-uri-does-not-match)).
7. Imports two sample flows and the connection reference **Agent 365 Chat** into the same solution (best effort; see
   [Sample flows](../Agent365Chat/README.md#sample-flows-installed-by-the-deploy-script)).

**One manual step per connector:** `pac` cannot store OAuth client secrets. The script puts the secret on your clipboard and opens
the custom connectors page. Open **Agent 365 Admin**, then **Edit > Security > Client secret**, paste, and select **Update connector**.
Do the same, with the same secret, for **Agent 365 Chat** (and **Agent 365 Ask** if you installed it). Then go to **Test > New connection** on each.

Who runs what:
* **Running the script:** a Global Administrator, or someone who can create app registrations and grant admin consent.
* **Creating a connection:** an **AI Administrator** or **Global Administrator**. The catalog is an admin API.
* **Environment:** must have Dataverse, because the connector lives in a solution.
* **Licence:** custom connectors need Power Apps or Power Automate **premium**. That is a licence cost, not Copilot Credits.
* **Agent 365 licence:** the Copilot admin catalog these actions call is part of **Agent 365**. In a tenant without it every
  action returns `403 Customer must be a licensed for Agent 365 in order to use Agent 365 Graph`. To *call* an agent
  without Agent 365, use [Agent 365 Chat](../Agent365Chat/README.md) with an Agent library list.

## Sign-in fails with AADSTS50011 (redirect URI does not match)
`AADSTS50011: The redirect URI 'https://global.consent.azure-apim.net/redirect/new-5fagent-20365-20…' specified in the request does
not match the redirect URIs configured for the application`

Every custom connector signs in through **its own** redirect URL,
`https://global.consent.azure-apim.net/redirect/<connector id>`, and that exact URL must be on the Entra app registration.
The deploy script reads it for each connector and adds it for you (step *Redirect URLs on the Entra app*), so the first fix is:

```powershell
.\DeployAgent365Connector.cmd -EnvironmentId <guid>        # add the switches you used before, e.g. -IncludeAskConnector
```
Existing redirect URIs, connectors and the client secret are kept.

If the script prints **REDIRECT URL STILL TO ADD**, add it by hand:
1. Copy the URL: it is quoted in the AADSTS50011 message, and it is shown in the maker portal under
   **Custom connectors > the connector > Edit > 2. Security > Redirect URL**.
2. Add it to the app registration, any one of:
   * `.\DeployAgent365Connector.cmd -EnvironmentId <guid> -RedirectUri <Redirect URL>` (several: separate with commas);
   * Entra admin center > **App registrations > Agent 365 Admin Connector > Authentication > Web > Add URI > Save**;
   * `az ad app update --id <app id> --web-redirect-uris <every URI already on the app> <Redirect URL>`.
     This command **replaces** the list, so include the existing ones (`az ad app show --id <app id> --query web.redirectUris`).
3. **New connection** again. No need to re-paste the secret.

Each connector has a different URL, so do this for every connector that reports the error.

## Operations
| Action | Graph call | Permission |
|---|---|---|
| List agents (paged, `$filter`) | `GET /copilot/admin/catalog/packages` | CopilotPackages.Read.All |
| Get agent details (usage, owners, sharing, element details) | `GET /copilot/admin/catalog/packages/{id}` | CopilotPackages.Read.All |
| Block agent | `POST …/packages/{id}/block` | CopilotPackages.ReadWrite.All |
| Unblock agent | `POST …/packages/{id}/unblock` | CopilotPackages.ReadWrite.All |
| Reassign agent owner | `POST …/packages/{id}/reassign` `{ "userId": "<object id>" }` | CopilotPackages.ReadWrite.All |
| Download agent package zip | `GET …/packages/{id}/zipFile` | CopilotPackages.Read.All |
| Find user (email → object id) | `GET /users/{upn}` | User.ReadBasic.All |

Useful filters for **List agents**: `type eq 'shared'` (agents users built and shared), `type eq 'custom'`, `isBlocked eq true`.
Agent IDs look like `P_…` or `T_…`. Treat them as opaque strings.

### Example flow: hand over a leaver's agents
1. **List agents**, then **Apply to each** item where `ownerId` equals the leaver's ID (**Find user** turns their email into an ID).
2. Optionally **Download agent package** and save it to SharePoint as a backup.
3. **Reassign agent owner** to the new owner's ID.

## Caveats
* These are **beta / preview** Graph endpoints, so Microsoft can change them. The definition was built from Graph's live `$metadata`
  and Microsoft's API reference. It has not been run against a live tenant: test with one agent first.
* After a re-deploy, if connections fail with `invalid_client`, run the script again with `-RotateSecret` and paste the new secret.
