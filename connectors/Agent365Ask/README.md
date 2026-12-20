# Agent 365 Ask: send a prompt to an Agent Builder agent and get the answer

A custom connector for Power Automate and Power Apps that sends a prompt to a Microsoft 365 Copilot agent
(for example one made in **Agent Builder**) or to Microsoft 365 Copilot itself, waits, and returns the answer.

It calls the **Work IQ A2A API** (`https://workiq.svc.cloud.microsoft/a2a`) as the person who signed in to the connection, so the
agent answers with that person's permissions and work data.

> **This connector uses Copilot Credits.** Every Ask action is billed through a usage-based (pay-as-you-go) billing plan.
> The companion [Agent 365 Admin](../Agent365Admin/README.md) connector stays credit-free. **This connector is opt-in:** the deploy script installs it only with `-IncludeAskConnector`.

## Before it works
| Prerequisite | Who | Automated by the deploy script? |
|---|---|---|
| Work IQ service principal in the tenant (`az ad sp create --id fdcc1f02-fc51-4226-8753-f668596af7f7`) | Global Administrator | Yes |
| Delegated permission **WorkIQAgent.Ask** on the app registration, with admin consent | Global Administrator | Yes |
| A **usage-based billing plan** for Copilot Credits (set up in Copilot Studio / Power Platform admin center, linked to an Azure subscription and resource group) | Admin with an Azure subscription | **No, do this by hand** |
| **Every user who signs in to the connector is assigned to that billing plan** | Admin | **No, do this by hand** |
| The agent is shared with / installed for the user who signs in | Agent owner | No |
| Power Apps or Power Automate **premium** licence (custom connector) | Each user | No |

Without the billing plan and user assignment, Ask actions fail with `403` and a message like *not a member of a usage-based billing plan*.

## Deploy (zero touch)
Same script as the Admin connector, **with `-IncludeAskConnector`** (without it, only the credit-free connectors are installed). All connectors go into the solution **Agent365Admin** and share one Entra app registration.
```powershell
.\DeployAgent365Connector.cmd -EnvironmentId <guid> -IncludeAskConnector  # Admin + Chat + Ask
.\DeployAgent365Connector.cmd -EnvironmentId <guid>                       # credit-free: Admin + Chat only (Ask is left out / left as it is)
```
**One manual step per connector:** `pac` cannot store OAuth client secrets. The script puts one secret on your clipboard.
Paste the **same secret** into both connectors: open the connector, then **Edit > Security > Client secret**, paste, **Update connector**.
Then **Test > New connection**. Sign in to *Agent 365 Ask* as the person whose agents should answer (it does not need an admin role).

## Actions
| Action | Call | Inputs | Main outputs |
|---|---|---|---|
| **Ask agent** (`AskAgent`) | `POST /a2a/{Agent ID}` | Agent ID, Prompt, Message ID, Time zone, Conversation ID (optional), Time zone offset (optional) | State, Answers > Answer text, Conversation ID (contextId), Error message |
| **Ask Microsoft 365 Copilot** (`AskCopilot`) | `POST /a2a/` | Same, without Agent ID | Same |
| **Get agent card** (`GetAgentCard`) | `GET /a2a/{Agent ID}/.well-known/agent-card.json` | Agent ID | Agent name, Agent description, Endpoint URL |

Inputs of the Ask actions:
* **Agent ID**: see [Where to get the Agent ID](#where-to-get-the-agent-id).
* **Prompt**: add one item and put your question in **Prompt text**.
* **Message ID**: any unique value. Use the expression `guid()`.
* **Time zone**: an IANA name such as `Europe/London` or `America/Los_Angeles` (default `UTC`). The agent uses it for words like "today".
* **Time zone offset (minutes)**: optional, e.g. `0`, `60`, `-480`.
* **Conversation ID (contextId)**: leave empty for a new conversation. For a follow-up, pass the Conversation ID from the previous answer.

The connector fills in the fixed protocol values for you (`jsonrpc` = 2.0, `method` = SendMessage, `role` = ROLE_USER, request `id` = 1, header `A2A-Version` = 1.0).

Get agent card only reads the agent's name and description, and it is the quickest way to check an Agent ID. Microsoft's documentation does not say whether it is billed.

## Where to get the Agent ID
1. Open the agent in Microsoft 365 Copilot Chat: <https://m365.cloud.microsoft/chat>.
2. Copy the part of the address after `/chat/agent/`. It looks like
   `P_c0fd1ab0-cbf3-7eb9-1a7d-2d823549ef31.8ad61c39-5b6e-447c-b26a-a64eee436502`. Treat it as an opaque string.
3. Paste it into **Agent ID**. Run **Get agent card** once to confirm that it returns the agent's name.

You can also list IDs on your own PC with Microsoft's Work IQ CLI (the list command is experimental):
`npm install -g @microsoft/workiq`, `workiq accept-eula`, `workiq config set experimental=true`, `workiq list-agents`.

### Why there is no "List my agents" dropdown
Microsoft does not document any Work IQ endpoint that lists the agents a user can call. The documentation covers only the agent card,
`SendMessage` / `SendStreamingMessage` and task methods; `workiq list-agents` is an experimental CLI command whose API is not published.
Microsoft Graph's admin catalog (the *List agents* action of the Agent 365 Admin connector) is admin-only and returns **package** IDs such as
`P_19ae1zz1-56bc-505a-3d42-156df75a4xxy`, which is not the same value as the Work IQ Agent ID (`P_<guid>.<guid>`).
So **Agent ID** is a text box. If Microsoft publishes a list endpoint, it can be added as a dropdown without changing your flows.

To still pick from a list today, use one of the patterns under [Ask several agents](#ask-several-agents-apply-to-each).

## Example flow: ask an agent and use the answer
1. **Manually trigger a flow** with a text input **Prompt**.
2. **Agent 365 Ask > Ask agent**
   * Agent ID: `P_...` (copied as above)
   * Prompt > Prompt text: *Prompt* from the trigger
   * Message ID: expression `guid()`
   * Time zone: `Europe/London`
3. **Compose**, renamed to **Answer**, with this expression:
   ```
   coalesce(first(coalesce(first(coalesce(body('Ask_agent')?['result']?['task']?['artifacts'], json('[]')))?['parts'], json('[]')))?['text'], first(coalesce(body('Ask_agent')?['result']?['message']?['parts'], json('[]')))?['text'], first(coalesce(body('Ask_agent')?['result']?['task']?['status']?['message']?['parts'], json('[]')))?['text'], body('Ask_agent')?['error']?['message'], '')
   ```
   It returns the first text part of the answer; if the agent replied with a plain message it returns that; if the agent paused or
   the call was rejected it returns the agent's question or the error message.
4. **Compose**, renamed to **State**:
   ```
   coalesce(body('Ask_agent')?['result']?['task']?['status']?['state'], if(empty(body('Ask_agent')?['result']?['message']), 'ERROR', 'TASK_STATE_COMPLETED'))
   ```
5. **Condition**: `outputs('State')` is equal to `TASK_STATE_COMPLETED`.
   * **If yes:** *Post message in a chat or channel* (Teams) or *Send an email (V2)* with body `outputs('Answer')`.
   * **If no:** notify yourself with `outputs('State')` and `outputs('Answer')`.

If your action has a different name, replace `Ask_agent` with that name, using underscores for spaces (for *Ask Microsoft 365 Copilot* it is `Ask_Microsoft_365_Copilot`).
When an answer has several text parts, loop over the dynamic content **Answers** and **Answer** instead of using `first`.

### Follow-up question in the same conversation
Add a second **Ask agent** after the first one:
* Agent ID: the same agent
* Prompt text: the follow-up question
* Message ID: `guid()`
* Conversation ID (contextId):
  ```
  coalesce(body('Ask_agent')?['result']?['task']?['contextId'], body('Ask_agent')?['result']?['message']?['contextId'])
  ```
In its **Answer** expression use the second action's name (for example `Ask_agent_2`).

### Ask several agents (Apply to each)
**Pattern A, a list you keep (recommended).** Works for any user.
1. **Compose**, renamed to **Agents**, with the agents you want to offer:
   ```json
   [
     { "name": "HR helper",    "id": "P_...first agent id..." },
     { "name": "Sales coach",  "id": "P_...second agent id..." }
   ]
   ```
   A SharePoint list with the columns *Title* and *AgentId* works the same way, and in Power Apps it gives you a real dropdown.
2. **Apply to each** over `outputs('Agents')`.
3. Inside: **Ask agent** with Agent ID `items('Apply_to_each')?['id']`, Message ID `guid()`, and your prompt.
4. Inside: **Compose** the Answer expression from above, then post `items('Apply_to_each')?['name']` with the answer.
   To pick just one agent, add a trigger input with the agent name and use **Filter array** on `outputs('Agents')` first.

**Pattern B, from the admin catalog (experimental, needs an admin connection).** The Work IQ Agent ID *appears* to be the catalog
package ID, a dot, then the ID of the package's declarative agent element. Microsoft does not document this, so the flow checks every
candidate with **Get agent card** before asking:
1. **Agent 365 Admin > List agents**, Filter `type eq 'shared'` (agents people built and shared).
2. **Apply to each** agent: **Agent 365 Admin > Get agent details** with the agent's ID.
3. **Filter array** on *Element details* where `toLower(item()?['elementType'])` equals `declarativeagent`.
4. **Compose**, renamed to **Candidate ID**:
   ```
   concat(body('Get_agent_details')?['id'], '.', first(coalesce(first(coalesce(body('Filter_array'), json('[]')))?['elements'], json('[]')))?['id'])
   ```
5. **Agent 365 Ask > Get agent card** with `outputs('Candidate_ID')`. Set the next step to run only when this succeeds.
6. **Ask agent** with `outputs('Candidate_ID')`.

If step 5 fails for an agent you can open in Copilot Chat, the guess does not hold for it: use Pattern A.

### From Power Apps
Call a flow like the one above from the app (Power Automate pane > *Run a flow*) and return `outputs('Answer')` with **Respond to a Power App or flow**.
This keeps the request shape and the answer expression in one place.

## States and errors
The states come from Microsoft's documentation. The HTTP rows are the usual causes, not an exhaustive list.

| What you see | Meaning | What to do |
|---|---|---|
| State `TASK_STATE_COMPLETED` | The answer is in Answers / Answer text | Use it |
| State `TASK_STATE_INPUT_REQUIRED` | The agent is asking for confirmation or more input | Show the Status message. Reply with a new Ask using the same Conversation ID. Structured confirmations (Allow / Deny) are not supported by this connector |
| State `TASK_STATE_AUTH_REQUIRED` | The agent needs the user to sign in to a connected service | The Status message says what is needed; the sign-in link is in the action's raw output. Resuming after sign-in is not supported by this connector, so run the flow again afterwards |
| State `TASK_STATE_FAILED` | The agent could not answer | Retry, or check the agent in Copilot Chat |
| Error code `-32601` | Method not found | The `A2A-Version` header was removed from the connector; redeploy |
| Sign-in error `AADSTS50011` (redirect URI does not match) | This connector's own redirect URL is not on the app registration | Run the deploy script again; see [Agent 365 Admin: AADSTS50011](../Agent365Admin/README.md#sign-in-fails-with-aadsts50011-redirect-uri-does-not-match) |
| HTTP 401 | The token is not accepted | Paste the client secret again; check admin consent for WorkIQAgent.Ask |
| HTTP 403 | Not in a usage-based billing plan, or no access to the agent | Assign the user to the billing plan; share the agent with the user |
| HTTP 404 | Wrong Agent ID, or the agent is not available to this user | Check with Get agent card |
| Timeout after about 2 minutes | Custom connector actions are limited to 120 seconds | Ask a narrower question |

## Caveats
* The definition was built from Microsoft's Work IQ A2A documentation and samples. **It has not been run against a live tenant.**
  Test **Get agent card** and one **Ask agent** call before you build on it.
* The documentation gives the agent card address (`/a2a/{agent-id}/.well-known/agent-card.json`) and says to post messages to the URL in
  that card; it does not print that URL for a specific agent. This connector posts to `/a2a/{agent-id}`, which matches the pattern of the
  default agent's card (`https://workiq.svc.cloud.microsoft/a2a`). Check it once: **Get agent card > Endpoint URL** should equal
  `https://workiq.svc.cloud.microsoft/a2a/<your Agent ID>`.
* The connection signs in with the Entra v1 endpoint and resource `api://workiq.svc.cloud.microsoft`. If sign-in fails with an
  "invalid resource" error, the Work IQ service principal is missing: run `az ad sp create --id fdcc1f02-fc51-4226-8753-f668596af7f7` and redeploy.
* Answers are returned in one piece (no streaming). Files and images in answers are not surfaced, only text.
* Work IQ supports delegated (signed-in user) access only. There is no app-only / service principal mode.
