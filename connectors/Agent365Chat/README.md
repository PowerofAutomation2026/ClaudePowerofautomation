# Agent 365 Chat: call an Agent Builder agent by NAME or ID, no Copilot Credits

**Licences:** a **Microsoft 365 Copilot** licence (for the person who signs in to the connection) and **Power Automate
Premium** (custom connector). That is all, when the agents are kept in an **Agent library list** (next section).
An **Agent 365** licence is only needed if you want the connector to read agents straight from the Copilot admin catalog.

| Where the agent's definition comes from | Fill in | Licences | Who signs in |
|---|---|---|---|
| **Agent library list** in SharePoint (recommended) | **Agent library site URL** | Microsoft 365 Copilot + Power Automate Premium | any Copilot user who can read the list |
| Copilot admin catalog | leave **Agent library site URL** empty | the above **+ Agent 365** | AI Administrator or Global Administrator |

Without Agent 365 the catalog answers `403 Customer must be a licensed for Agent 365 in order to use Agent 365 Graph`.
The connector then tells you to fill in the Site URL.

## No Agent 365 licence? Use an Agent library list

An **Agent library** is a normal SharePoint list with one row per agent. The connector looks the agent up there by
**name or ID**, reads its instructions and knowledge links, and asks Microsoft 365 Copilot with them. No admin role, no
Agent 365 licence, no Copilot Credits.

### 1. Create the list (once, about 3 minutes)
Easiest: let the deploy script try it:
```powershell
.\DeployAgent365Connector.cmd -EnvironmentId <environment id> -SkipAskConnector -AgentLibrarySiteUrl https://contoso.sharepoint.com/sites/AI
```
If it cannot (the Azure CLI sign-in usually has no right to change SharePoint), it prints the steps below and carries on.

By hand:
1. Open your SharePoint site (any site the flow's connection user can read), e.g. `https://contoso.sharepoint.com/sites/AI`.
2. **+ New** → **List** → **Blank list** → Name: **Agent Library** → **Create**.
3. **+ Add column** five times, with **exactly** these names (no spaces):

| Column name | Type | What goes in it |
|---|---|---|
| **Title** *(already there)* | Text | the agent's name, e.g. `HR Policy` |
| **AgentId** | Text | optional: the agent's ID, e.g. `P_c0fd…` from the Copilot Chat address bar |
| **Instructions** | Multiple lines of text (*More options* → **Use enhanced rich text: Off**) | the agent's instructions |
| **KnowledgeUrls** | Multiple lines of text (rich text **Off**) | one SharePoint / OneDrive **file** link per line |
| **WebSearch** | Yes/No | Yes = the agent may search the web |
| **Description** | Text | optional: one line about the agent |

Or in one go: **+ New** → **List** → **From CSV** → pick [`AgentLibrary-template.csv`](AgentLibrary-template.csv) (in this
folder) → keep the column types → name it **Agent Library**. It comes with one example row to overwrite.

### 2. Add your agent (one row per agent)
1. Open the agent in **Copilot Chat** → **…** → **Edit** (this opens **Agent Builder**) → **Configure** tab.
2. Copy the **Name** → paste it into **Title** in a new row of the list.
3. Copy everything in **Instructions** → paste it into **Instructions**.
4. Under **Knowledge**, for each file: find it in its SharePoint / OneDrive library → select it → **⋯** → **Details** →
   **Path** → copy (a direct link that ends in the file name, e.g. `…/Shared%20Documents/Leave-Policy.docx`) → paste the
   links into **KnowledgeUrls**, one per line. A **Copy link** sharing link also works: the connector opens it to find
   the file. Sites and folders can be left out: Copilot searches them anyway as normal work data. At most 20 files.
5. Set **WebSearch** to Yes if the agent has *Web content* / web search switched on.
6. Optional, **AgentId**: with the agent open in Copilot Chat, the address bar ends in `…/agents/P_c0fd….8ad6…`; paste
   that ID. You can then call the agent by this ID as well as by name.

When you change the agent in Agent Builder, update its row too: the list is what the connector reads.

### 3. Beginner flow: ask an agent from the list
1. **Manually trigger a flow** → **+ Add an input** → **Text** `Question`.
2. **+ New step** → search **Agent 365 Chat** → **Ask agent by name or ID without credits**
   - **Agent library site URL:** `https://contoso.sharepoint.com/sites/AI`
   - **Agent library list name:** `Agent Library`
   - **Agent (name or ID):** pick **HR Policy** from the drop-down (it lists the rows of your list), or choose
     *Enter custom value* and type `HR Policy`
   - **Prompt:** ⚡ *Question*
3. **Send an email (V2)** → Body: ⚡ **Answer**.
4. **Save** → **Test** → **Manually** → Question = `How much leave do I get?` → **Run flow**.

*Definition source* in the output says `library`. *List agents in the Agent library* returns every row (name, ID,
description), e.g. to fill a Power Apps drop-down. *Get agent definition* with the same Site URL shows what is read
for one agent.

**If it fails:** the error says what is wrong: `SiteNotFound` (check the Site URL: stop at the site name),
`AgentLibraryListNotFound` (it names the lists that do exist), `AgentLibraryAccessDenied` (give the connection's user
Read access to the list), `AgentNotFound` (it names the rows it found), `AgentNameNotUnique` (use the full name or the ID).

## The one action you need: **Ask agent by name or ID without credits**
| Input | Example |
|---|---|
| **Agent library site URL** | `https://contoso.sharepoint.com/sites/AI` = read the agent from the Agent library list there. Empty = read it from the Copilot admin catalog (Agent 365) |
| **Agent library list name** | `Agent Library` (default) |
| **Agent (name or ID)** | pick **HR Policy** from the drop-down, or type `HR Policy`, or an ID such as `P_c0fd….8ad6…` (from the Copilot Chat address bar) |
| **Prompt** | `How many days of annual leave do I get?` |
| Time zone | `Europe/London` (default `UTC`) |
| Conversation ID *(advanced)* | empty for a new question; the previous answer's **Conversation ID** for a follow-up |
| Use web search *(advanced)* | empty = the agent's own setting |
| Extra instructions *(advanced)* | e.g. `Reply in French` |

| Output | |
|---|---|
| **Answer** | the agent's reply, ready to email or post |
| **Conversation ID** | for follow-up questions |
| Agent name / Agent ID | which agent answered |
| Definition source | `library` (your list) or `catalog` |
| Citations | title + URL of each source |
| Knowledge files used / not used | what was passed from the agent's knowledge |

**How it works (no credits):**
1. It finds the agent by **name** (exact name, any letter case, then a unique partial match) or by **ID**.
2. It reads the agent's **instructions**, **knowledge files** and **web search on/off**: from its row in your Agent
   library list (one Microsoft Graph call), or, when no Site URL is given, from the agent's own package
   (`declarativeAgent.json`) in the Copilot admin catalog.
3. It asks Microsoft 365 Copilot with exactly that definition through the **Microsoft 365 Copilot Chat API**, which
   Microsoft says *"is available at no extra cost to users with a Microsoft 365 Copilot add-on license."*
4. It returns the answer text.

With the admin catalog, editing the agent in Agent Builder is picked up automatically on the next call. With the Agent
library list, update the agent's row.

**Who can sign in to the connection:** someone with a **Microsoft 365 Copilot licence**. With the Agent library list
that is enough (plus Read access to the list). Reading from the admin catalog also needs the **AI Administrator** or
**Global Administrator** role and an **Agent 365** licence, because agent packages are an admin API. Anyone can trigger
a flow that uses a shared connection.

**Fidelity:** same instructions, knowledge files, model and Microsoft 365 grounding as the agent. Not reproduced: the
agent's own actions/plugins and connector-only knowledge; sites or folders are searched as normal work data rather than
pinned (the Chat API takes files only). Every answer lists these under *Knowledge not used*.

### Beginner flow: ask any agent by name
1. **Manually trigger a flow** → **+ Add an input** → **Text** `Agent` → **Text** `Question`.
2. **+ New step** → search **Agent 365 Chat** → **Ask agent by name or ID without credits**
   - **Agent library site URL** and **list name:** as in the section above (leave the Site URL empty only with Agent 365)
   - **Agent (name or ID):** *Enter custom value* → ⚡ *Agent*
   - **Prompt:** ⚡ *Question*
3. **Send an email (V2)** → Body: ⚡ **Answer**.
4. **Save** → **Test** → **Manually** → Agent = `HR Policy`, Question = `How much leave do I get?` → **Run flow**.

**Follow-up:** add a second *Ask agent by name or ID* with the same Agent and **Conversation ID** = ⚡ *Conversation ID* from step 2.

**See what the agent is made of:** *Get agent definition* (name or ID) returns its instructions, knowledge, web setting and starters.

## Other actions (manual instructions, for any user with a Copilot licence)

| Action | Call | Inputs | Output |
|---|---|---|---|
| **Start conversation** | `POST /copilot/conversations` | none | **Conversation ID** |
| **Ask with agent instructions without credits** | `POST /copilot/conversations/{id}/chat` | Conversation ID, **Prompt**, **Agent instructions** (text), **Knowledge files** (OneDrive/SharePoint URLs, optional), **Use web search** (yes/no), **Time zone** | **Messages**: the last one is the answer, with **Citations** |

## Get the agent's instructions
Open the agent in Copilot Chat → **Edit** (Agent Builder) → **Configure** → copy **Instructions**. Copy the URLs of the
SharePoint/OneDrive files listed under **Knowledge** too.
An admin can also get both from **Agent 365 Admin → Download agent package** (`declarativeAgent.json` inside the zip).

## Example flow
1. **Manually trigger a flow**, with a text input *Question*.
2. **Agent 365 Chat → Start conversation**.
3. **Agent 365 Chat → Ask with agent instructions without credits**
   - Conversation ID: *Conversation ID* from step 2
   - Prompt: *Question*
   - Agent instructions → *Instructions text*: paste the agent's instructions
   - Knowledge files → *File URL*: `https://contoso.sharepoint.com/sites/HR/Shared%20Documents/Policy.docx` (optional)
   - Use web search: **No** to answer only from work data
   - Time zone: `Europe/London`
4. **Compose** (Answer):
   ```
   last(body('Ask_with_agent_instructions_without_credits')?['messages'])?['text']
   ```
   If you rename the action, use its new name with spaces turned into `_`.
5. **Send an email** or **Post message in a chat or channel** with the Answer.

**Follow-up questions:** call *Ask with agent instructions* again with the **same Conversation ID**, and Copilot keeps the context.
Put the instructions on every call; they apply to that message.

**Keep a library of agents:** that is the [Agent library list](#no-agent-365-licence-use-an-agent-library-list) above;
*Ask agent by name or ID* reads it for you.

## Requirements
* **Licence:** a Microsoft 365 Copilot licence for every user who signs in to the connection (other users get an error),
  and Power Automate Premium for the flow (custom connector). **Agent 365** only for reading agents from the admin catalog
  (*List agents*, and *Ask agent by name or ID* / *Get agent definition* with an empty Site URL).
* **Permissions:** all of these delegated Graph permissions, which the deploy script adds and consents:
  Sites.Read.All, Mail.Read, People.Read.All, OnlineMeetingTranscript.Read.All, Chat.Read, ChannelMessage.Read.All,
  ExternalItem.Read.All. Answers only use data the signed-in user can already see.
* **Preview:** beta / preview API, so Microsoft can change it. Long-running prompts can time out.

## Troubleshooting
* **`403 Customer must be a licensed for Agent 365 in order to use Agent 365 Graph`** (or `AgentCatalogNotAvailable`):
  the tenant has no Agent 365 licence, so the admin catalog is closed. Fill in **Agent library site URL** and keep the
  agents in an [Agent library list](#no-agent-365-licence-use-an-agent-library-list).
* **The Agent drop-down says it could not load values:** fill in **Agent library site URL** first (the drop-down lists
  the rows of that list), or choose *Enter custom value* and type the agent's name.
* **Saving the connector in the maker portal fails right after a deploy** (custom code error): the connector's code is
  still being set up. Wait about 5 minutes and save again.
* **'List agents in the Agent library' or the drop-down returns 404 / "ResourceNotFound" from Graph, while 'Ask agent'
  worked before the update:** the custom code is not switched on for the new operation. The deploy script does this for
  you (`Custom code now runs for: ...`); if it printed a manual step instead: connector → **Edit** → **4. Code** →
  **Operations** → tick *AskAgentById, GetAgentDefinition, ListLibraryAgents, StartConversation* → **Update connector**.
* **The deploy script says `Agent 365 Chat ... NOT DEPLOYED`, or the connector is missing from *Custom connectors*:**
  Power Platform did not accept the connector. The script prints what `pac connector create` answered, saves nothing for
  it, never creates a duplicate and still deploys the other connectors. Run the same command again; if it repeats, the
  printed output is what to send for help. The connector's custom code (`script.csx`) must compile as **.NET Standard 2.0**
  with only the namespaces Microsoft allows for connector code - an earlier version used an API that is not in
  .NET Standard 2.0 (`HttpStatusCode.UnprocessableEntity`), which is fixed.
* **The solution `Agent365Admin` was deleted:** run the deploy script again. It re-creates the solution, puts the
  connectors that still exist back into it, and creates the missing ones, all in one run.
* **Sign-in fails with `AADSTS50011` (redirect URI does not match):** this connector's own redirect URL is not on the app
  registration. Run the deploy script again, or add the URL by hand:
  see [Agent 365 Admin: AADSTS50011](../Agent365Admin/README.md#sign-in-fails-with-aadsts50011-redirect-uri-does-not-match).
* **'Ask agent by name or ID' times out or returns a 5xx "script" error:** that action, *Get agent definition* and
  *Start conversation* run as connector custom code, and Microsoft limits custom code to a few seconds (documented as 5 s).
  A slow Copilot answer can exceed it. Use the two-step route instead: *Get agent definition* once (keep its Instructions
  and Knowledge files), then *Start conversation* and *Ask with agent instructions without credits* as in the example flow
  above. There the slow call, the chat itself, is a plain pass-through with the normal action timeout.

The Agent library route has not been run against a live tenant yet: test with one prompt first.
