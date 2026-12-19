# Agent 365 Chat: ask with an Agent Builder agent's instructions, no Copilot Credits

Uses the **Microsoft 365 Copilot Chat API** in Microsoft Graph (`/beta/copilot/conversations`). Microsoft's docs say it
*"is available at no extra cost to users with a Microsoft 365 Copilot add-on license."* So it uses **no Copilot Credits**,
and every user who signs in to the connector needs a **Microsoft 365 Copilot licence**.

**What it is and isn't:** the Chat API cannot call an Agent Builder agent by its ID. Only Work IQ can, and that is billed (see
the *Agent 365 Ask* connector). This connector gets close to the agent by sending Copilot the **agent's instructions** and
its **knowledge files**, grounded on the signed-in user's Microsoft 365 data. It does not run the agent's own actions or
connectors, and it can't create files, send email or book meetings (a documented Chat API limitation).

## Actions
| Action | Call | Inputs | Output |
|---|---|---|---|
| **Start conversation** | `POST /copilot/conversations` | none | **Conversation ID** |
| **Ask with agent instructions (no credits)** | `POST /copilot/conversations/{id}/chat` | Conversation ID, **Prompt**, **Agent instructions** (text), **Knowledge files** (OneDrive/SharePoint URLs, optional), **Use web search** (yes/no), **Time zone** | **Messages**: the last one is the answer, with **Citations** |

## Get the agent's instructions
Open the agent in Copilot Chat → **Edit** (Agent Builder) → **Configure** → copy **Instructions**. Copy the URLs of the
SharePoint/OneDrive files listed under **Knowledge** too.
An admin can also get both from **Agent 365 Admin → Download agent package** (`declarativeAgent.json` inside the zip).

## Example flow
1. **Manually trigger a flow**, with a text input *Question*.
2. **Agent 365 Chat → Start conversation**.
3. **Agent 365 Chat → Ask with agent instructions (no credits)**
   - Conversation ID: *Conversation ID* from step 2
   - Prompt: *Question*
   - Agent instructions → *Instructions text*: paste the agent's instructions
   - Knowledge files → *File URL*: `https://contoso.sharepoint.com/sites/HR/Shared%20Documents/Policy.docx` (optional)
   - Use web search: **No** to answer only from work data
   - Time zone: `Europe/London`
4. **Compose** (Answer):
   ```
   last(body('Ask_with_agent_instructions_(no_credits)')?['messages'])?['text']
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

Not yet run against a live tenant: test with one prompt first.
