# Agent 365 Admin: a credit-free custom connector for Microsoft 365 Copilot agents

Manage **Agent Builder** agents, and every other Microsoft 365 Copilot agent in the tenant, from Power Automate and Power Apps.
There is no built-in connector for this.

**No Copilot Credits.** Every operation is a Microsoft Graph admin call to the Copilot admin catalog
(`https://graph.microsoft.com/beta/copilot/admin/catalog/packages`). Nothing goes through Work IQ, Copilot Studio or pay-as-you-go billing.

> **Why there is no "send a prompt to an agent" action:** Microsoft's only API for that is Work IQ
> (`workiq.svc.cloud.microsoft`, A2A/REST), and it is billed in Copilot Credits, even for Microsoft 365 Copilot licensed users
> when the call comes from a custom app. The Copilot Studio "execute agent" connector also uses credits. People can still chat with an
> agent in Copilot Chat under their own licence.

## Deploy (zero touch)
```powershell
.\DeployAgent365Connector.cmd                                   # prompts for the environment
.\scripts\Deploy-Agent365Connector.ps1 -EnvironmentId <guid>
.\scripts\Deploy-Agent365Connector.ps1 -EnvironmentId <guid> -RotateSecret   # issue a new client secret
```
The script:
1. Installs Azure CLI and the Power Platform CLI if they are missing.
2. Signs you in to both.
3. Creates (or reuses) the Entra app registration **Agent 365 Admin Connector** with delegated Graph permissions
   `CopilotPackages.ReadWrite.All`, `CopilotPackages.Read.All`, `User.ReadBasic.All` and `offline_access`, and grants admin consent.
4. Creates (or reuses) the unmanaged solution **Agent365Admin**.
5. Creates the connector in that solution, or updates it in place when you run it again.

**One manual step:** `pac` cannot store OAuth client secrets. The script puts the secret on your clipboard and opens
the custom connectors page. Open **Agent 365 Admin**, then **Edit > Security > Client secret**, paste, and select **Update connector**.
Then go to **Test > New connection**.

Who runs what:
* **Running the script:** a Global Administrator, or someone who can create app registrations and grant admin consent.
* **Creating a connection:** an **AI Administrator** or **Global Administrator**. The catalog is an admin API.
* **Environment:** must have Dataverse, because the connector lives in a solution.
* **Licence:** custom connectors need Power Apps or Power Automate **premium**. That is a licence cost, not Copilot Credits.

## Operations
| Action | Graph call | Permission |
|---|---|---|
| List agents (paged, `$filter`) | `GET /copilot/admin/catalog/packages` | CopilotPackages.Read.All |
| Get agent details (usage, owners, sharing) | `GET /copilot/admin/catalog/packages/{id}` | CopilotPackages.Read.All |
| Block agent | `POST …/packages/{id}/block` | CopilotPackages.ReadWrite.All |
| Unblock agent | `POST …/packages/{id}/unblock` | CopilotPackages.ReadWrite.All |
| Reassign agent owner | `POST …/packages/{id}/reassign` `{ "userId": "<object id>" }` | CopilotPackages.ReadWrite.All |
| Download agent package (.zip) | `GET …/packages/{id}/zipFile` | CopilotPackages.Read.All |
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
