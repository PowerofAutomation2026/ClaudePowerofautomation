# Agent 365 Chat: call an Agent Builder agent by NAME or ID, no Copilot Credits

## The one action you need: **Ask agent by name or ID without credits**
| Input | Example |
|---|---|
| **Agent (name or ID)** | pick **HR Policy** from the drop-down, or type `HR Policy`, or an ID such as `P_19ae1zz1-56bc-…` (from *List agents*) or `P_c0fd….8ad6…` (from the Copilot Chat address bar) |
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
| Citations | title + URL of each source |
| Knowledge files used / not used | what was passed from the agent's knowledge |

**How it works (no credits):**
1. It finds the agent by **name** (exact name, any letter case, then a unique partial match) or by **ID**.
2. It opens the agent's own package from the Copilot admin catalog and reads `declarativeAgent.json`: **instructions**,
   **knowledge files**, **web search on/off**.
3. It asks Microsoft 365 Copilot with exactly that definition through the **Microsoft 365 Copilot Chat API**, which
   Microsoft says *"is available at no extra cost to users with a Microsoft 365 Copilot add-on license."*
4. It returns the answer text.

When you edit the agent in Agent Builder, the next call uses the new instructions automatically.

**Who can sign in to the connection:** someone with a **Microsoft 365 Copilot licence** *and* the **AI Administrator** or
**Global Administrator** role, because reading agent packages is an admin API. Use one shared admin connection in your
flows; anyone can trigger the flow.

**Fidelity:** same instructions, knowledge files, model and Microsoft 365 grounding as the agent. Not reproduced: the
agent's own actions/plugins and connector-only knowledge; sites or folders are searched as normal work data rather than
pinned (the Chat API takes files only). Every answer lists these under *Knowledge not used*.

### Beginner flow: ask any agent by name
1. **Manually trigger a flow** → **+ Add an input** → **Text** `Agent` → **Text** `Question`.
2. **+ New step** → search **Agent 365 Chat** → **Ask agent by name or ID without credits**
   - **Agent (name or ID):** ⚡ *Agent*, or pick from the drop-down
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

**Keep a library of agents:** store *Agent name / Instructions / Knowledge URLs* in a SharePoint list, add a
**Get items** step and filter on the agent name, so a flow (or a Power App dropdown) picks which "agent" answers.

## Requirements
* **Licence:** a Microsoft 365 Copilot licence for every user who signs in to the connection (other users get an error).
* **Permissions:** all of these delegated Graph permissions, which the deploy script adds and consents:
  Sites.Read.All, Mail.Read, People.Read.All, OnlineMeetingTranscript.Read.All, Chat.Read, ChannelMessage.Read.All,
  ExternalItem.Read.All. Answers only use data the signed-in user can already see.
* **Preview:** beta / preview API, so Microsoft can change it. Long-running prompts can time out.

## Troubleshooting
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

Not yet run against a live tenant: test with one prompt first.
