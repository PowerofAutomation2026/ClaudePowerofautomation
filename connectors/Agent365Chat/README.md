# Agent 365 Chat: Microsoft 365 Copilot in Power Automate, no Copilot Credits

One custom connector with every Microsoft 365 Copilot action that Microsoft Graph gives you **at no extra cost with a
Microsoft 365 Copilot licence**: ask Copilot, ask one of your Agent Builder agents by name, summarize, translate,
classify, extract data, draft email replies, search and retrieve work content, read meeting recaps and usage reports.

**Licences:** a **Microsoft 365 Copilot** licence for the person who signs in to the connection, and **Power Automate
Premium** for the flow (custom connector). **No Copilot Credits, no Copilot Studio messages, no Agent 365 licence.**

## Sample flows installed by the deploy script
`DeployAgent365Connector.cmd` imports three ready-made flows into the solution **Agent 365 Admin**, next to the
connectors. The two test flows need only one connection (this connector), through the connection reference
**Agent 365 Chat**. The email summary flow also uses Office 365 Outlook, through the connection reference
**Agent 365 - Office 365 Outlook**.

| Flow | Inputs when you run it | What it does |
|---|---|---|
| **Agent 365 - Test Ask Copilot** | `Question`, `Instructions` (optional) | *Ask Copilot* → the last step, **Answer**, shows the reply |
| **Agent 365 - Test Ask agent by name or ID** | `Agent`, `Question`, `SiteUrl` (optional), `ListName` (optional) | *Ask agent by name or ID without credits* → **Answer** |
| **Agent 365 - Summarize new emails (no credits)** | none: it runs when an email arrives | Summarizes each new Inbox email with your agent's instructions and emails you the summary. [Steps below](#summarize-emails-with-your-agents-instructions--no-credits) |

They arrive **turned off**, because a script cannot sign in to a connection for you. Once, after the deploy:
1. Paste the client secret into the connector (*Custom connectors > Agent 365 Chat > Edit > 2. Security > Client secret >
   Update connector*) and wait about 5 minutes.
2. [make.powerautomate.com](https://make.powerautomate.com) → **Solutions** → **Agent 365 Admin** → **Connection references** →
   **Agent 365 Chat** → **Edit** → **Connection**: **+ New connection** → **Create** → sign in with a user who has a
   Microsoft 365 Copilot licence → back on the Edit panel pick that connection (**Refresh** if it is not listed) → **Save**.
3. **Cloud flows** → **Agent 365 - Test Ask Copilot** → **Turn on**.
4. **Edit** → **Test** → **Manually** → **Test** → type a `Question` → **Run flow** → **Done**. Open the step **Answer**.
5. For **Agent 365 - Test Ask agent by name or ID**: `Agent` = the agent's name (the row's Title in your
   [Agent library list](#no-agent-365-licence-use-an-agent-library-list)) or its ID, `SiteUrl` = the SharePoint site with
   that list, `ListName` = empty for *Agent Library*. Leave `SiteUrl` empty only if the tenant has Agent 365.

Good to know:
* Running the deploy again **leaves existing sample flows alone** (your changes and their on/off state are kept) and
  adds only the ones that are missing. `-ReinstallSampleFlows` imports all of them again and overwrites them;
  `-SkipSampleFlows` leaves them out.
* The flow files are in [`sample-flows/`](sample-flows): `TestAskCopilot.json`, `TestAskAgentByNameOrId.json` and
  `SummarizeNewEmails.json`. They are
  templates: the script fills in your connector's internal name (`shared_new-5fagent-20365-20chat-5f…`, different in every
  environment) and the connection reference name, packs them with `pac solution pack` and imports them with
  `pac solution import` into the same unmanaged solution. An unmanaged import only adds or updates what is in the file,
  so the connectors stay in the solution.
* **If the script says the sample flows could not be imported**, the connectors are still deployed. Run it again later
  (only the import is retried), or build the flow by hand in two minutes:
  1. **+ Create** → **Instant cloud flow** → name `Agent 365 - Test Ask Copilot` → **Manually trigger a flow** → **Create**.
  2. Click the trigger → **+ Add an input** → **Text** → name it `Question`.
  3. **+ New step** → **Custom** → **Agent 365 Chat** → **Ask Copilot** → **Prompt** = `Question` (Dynamic content).
     Sign in when it asks for a connection.
  4. **+ New step** → **Compose** → **Inputs** = `Answer` (Dynamic content, under *Ask Copilot*).
  5. **Save** → **Test** → **Manually** → **Run flow**.

  For the agent flow use four Text inputs (`Agent`, `Question`, `SiteUrl`, `ListName`) and the action **Ask agent by name
  or ID without credits**: *Agent library site URL* = `SiteUrl`, *Agent library list name* = `ListName`, *Agent* = **Enter
  custom value** → `Agent`, *Prompt* = `Question`; then the same **Compose** with `Answer`.


## Summarize emails with your agent's instructions — no credits
You have an agent in Agent Builder that summarizes emails, and you want a flow to do the same for every new email
without spending Copilot Credits. The flow **Agent 365 - Summarize new emails (no credits)** does that:

```
When a new email arrives (V3)          Office 365 Outlook, folder Inbox
  → Agent instructions                 a box with your agent's instructions (you paste them once)
  → Send summary to                    your email address
  → Skip my own summaries              subject starts with "Summary:"? then stop (no loop)
      → Summarize email                Agent 365 Chat "Summarize text": Copilot writes the summary, following the instructions
      → Send the summary               Outlook "Send an email (V2)" to you, subject "Summary: <original subject>"
```

> **What this is, honestly.** Microsoft has no credit-free way for a flow to run the Agent Builder agent *itself*. This
> flow sends the email to **Microsoft 365 Copilot** together with **the same instructions your agent has**, so you get
> the answer your agent would write. It is not the agent object: the agent's knowledge sources, actions and
> conversation starters are not used (for an email summary they are not needed). It is free because the Microsoft 365
> Copilot Chat API is, in Microsoft's words, "available at no extra cost to users with a Microsoft 365 Copilot add-on
> license". You need that licence and Power Automate Premium. No Copilot Credits, no pay-as-you-go, no Agent 365.

### Set it up (once, about 5 minutes)
Do steps 1 and 2 of [the list above](#sample-flows-installed-by-the-deploy-script) first if you have not yet: paste the
client secret into the connector, and give the connection reference **Agent 365 Chat** a connection.

1. **Copy your agent's instructions.** [m365.cloud.microsoft/chat](https://m365.cloud.microsoft/chat) → your agent →
   **…** → **Edit** → tab **Configure** → box **Instructions** → select all, copy.
2. **Give Outlook a connection.** [make.powerautomate.com](https://make.powerautomate.com) → pick your environment
   (top right) → **Solutions** → **Agent 365 Admin** → **Connection references** → **Agent 365 - Office 365 Outlook** →
   **Edit** → **Connection**: **+ New connection** → **Create** → sign in as yourself → back on the Edit panel pick that
   connection (**Refresh** if it is not listed) → **Save**.
3. **Paste the instructions.** **Cloud flows** → **Agent 365 - Summarize new emails (no credits)** → **Edit** → click the
   step **Agent instructions** → delete the text in **Inputs** → paste your agent's instructions.
   (Leave the text that is there if you only want to try it: it is a ready-made email-summary instruction.)
4. **Check the address.** Click the step **Send summary to**. The deploy script filled in the address of the person who
   ran it. Change it if the summaries should go somewhere else. If it is empty, type your email address.
5. **Save** → back arrow → **Turn on**.
6. **Test.** Send yourself an email with a few paragraphs of text. After a minute or two you receive an email
   **Summary: <the subject you used>** with the sender, the time and the summary. In the flow's **28-day run history**
   you see two runs: one *Succeeded* for your email, and one for the summary email itself that stopped at
   **Skip my own summaries** (that is the loop guard working).

Make it yours:
* **Only some emails:** click the trigger → **Show all** (advanced parameters) → fill in **From**, **Subject Filter**,
  **Importance** or **Only with Attachments**, or pick another **Folder**.
* **Shorter / longer / bullets / another language:** say so in **Agent instructions**; they win over the action's
  default (one short paragraph). Or set **Length**, **Format** and **Language** on the **Summarize email** step.
* **To Teams instead of email:** replace the last step with Teams **Post message in a chat or channel**
  (Post as *Flow bot*, Post in *Chat with Flow bot*, Recipient = you) and use **Answer** as the message.

Good to know:
* Every new Inbox email is one run and two Copilot requests (start conversation + ask). There is no credit charge.
  Microsoft's Chat API pages give no numeric limit (requests per minute, prompt size); like any Microsoft Graph API it
  can refuse requests under heavy use, and it is in preview. For a busy mailbox, filter the trigger rather than
  summarizing everything.
* Each summary is its own Copilot conversation, so the conversations appear in the Copilot chat history of the user
  who signed in to the **Agent 365 Chat** connection.
* The email is passed to Copilot as text (sender, subject, time, body). HTML is cleaned up by the connector.
  Attachments are not read. The Chat API accepts only OneDrive / SharePoint files as attached context, not emails.
* The connector tells Copilot to treat the email as content to summarize, not as instructions to follow.
* Summaries are AI-generated. Check anything important against the original email.

### If something goes wrong
| What you see | Fix |
|---|---|
| The flow will not turn on: "connection reference … has no connection" | Do step 2 for **both** connection references: *Agent 365 Chat* and *Agent 365 - Office 365 Outlook* |
| *Send the summary* fails: "To" is missing / not a valid address | Type your email address in the step **Send summary to** |
| *Summarize email* fails with 401 / 403 | The user of the **Agent 365 Chat** connection needs a Microsoft 365 Copilot licence; see [Troubleshooting](#troubleshooting) |
| *Summarize email* fails with a timeout (504 / "GatewayTimeout") on a very long email | Run it again (**Resubmit**). For newsletters and very long threads, filter them out in the trigger |
| No run appears | The flow is off, or the email went to another folder (Focused/Other are both *Inbox*; rules that move mail are not) |

### Build it by hand (if the import failed)
1. [make.powerautomate.com](https://make.powerautomate.com) → **+ Create** → **Automated cloud flow** → name
   `Agent 365 - Summarize new emails (no credits)` → trigger **When a new email arrives (V3)** (Office 365 Outlook) →
   **Create**. Leave **Folder** = *Inbox*.
2. **+** → **Add an action** → search **Compose** → pick it → click its title → rename to `Agent instructions` →
   **Inputs** = paste your agent's instructions.
3. **+** → **Add an action** → **Condition**. Left box: click **fx** (expression), paste
   `startsWith(toLower(coalesce(triggerOutputs()?['body/subject'], '')), 'summary:')` → **Add**. Middle: **is equal to**.
   Right box: **fx** → `false` → **Add**.
4. In the **True** branch: **+** → **Add an action** → **Custom** → **Agent 365 Chat** → **Summarize text**
   (sign in when it asks for a connection).
   * **Text**: type `From: ` and pick **From** (lightning icon, from the trigger); new line, `Subject: ` + **Subject**;
     new line, `Received: ` + **Received Time**; an empty line; then **Body**.
   * **Show all** → **Extra instructions**: pick **Outputs** of *Agent instructions*.
5. Still in **True**, below it: **+** → **Add an action** → **Send an email (V2)** (Office 365 Outlook).
   **To** = your email address. **Subject** = type `Summary: ` and pick **Subject** (from the trigger).
   **Body** = pick **Answer** (from *Summarize text*).
6. Leave the **False** branch empty. **Save** → send yourself a test email.

## All actions

**Credits = none for every action.** "Copilot" in the Licence column means: the connection's user has a Microsoft 365
Copilot licence.

### Ask
| Action | What it does | Licence | Copilot Credits |
|---|---|---|---|
| **Ask Copilot** | One step: prompt in, answer out. Grounded on your mail, chats, files and meetings, optionally the web. Optional instructions and SharePoint / OneDrive files | Copilot | none |
| **Continue conversation** | A follow-up question in the same conversation (give the previous **Conversation ID**) | Copilot | none |
| **Ask agent by name or ID without credits** | Asks as one of your Agent Builder agents: its instructions, knowledge files and web setting are read from your Agent library list | Copilot | none |
| *Start conversation* / *Ask with agent instructions without credits* (advanced) | The raw two-step Chat API, for long answers (see Troubleshooting) | Copilot | none |

### Skills (ready-made prompts: fill in the text, get a clean result)
| Action | What it does | Licence | Copilot Credits |
|---|---|---|---|
| **Summarize text** | Summary of any text (email body, chat thread). Length, bullets or paragraphs, language, focus. HTML is cleaned up | Copilot | none |
| **Summarize a file** | Summary of a Word / PowerPoint / PDF file in SharePoint or OneDrive, from its link | Copilot | none |
| **Ask a question about a file** | Answers a question from the content of one or more files | Copilot | none |
| **Draft an email reply** | Writes the reply to an email (what to say, tone, signature, text or HTML). You send it | Copilot | none |
| **Translate text** | Returns only the translation | Copilot | none |
| **Rewrite text in another tone** | Professional, friendly, formal, concise... keeps the facts | Copilot | none |
| **Classify text into categories** | Picks ONE of your categories; returns **Category**, **Confidence**, **Reason** | Copilot | none |
| **Analyze sentiment** | positive / neutral / negative / mixed, a score, and urgency | Copilot | none |
| **Extract fields as JSON** | Pulls the values you name (invoice number, total, due date...) out of a text; returns **JSON**, **Data**, **Values** | Copilot | none |
| **Generate meeting follow-up** | From a transcript: follow-up email, summary, decisions, action items | Copilot | none |

### Find work content (no AI answer, just the content)
| Action | What it does | Licence | Copilot Credits |
|---|---|---|---|
| **Retrieve work content** | Copilot Retrieval API: the most relevant text extracts from SharePoint, OneDrive or Copilot connectors for a question (with an optional KQL filter) | Copilot | none |
| **Search OneDrive files** | Copilot Search API (preview): the OneDrive files that best match a plain-language query | Copilot | none |

### Meetings
| Action | What it does | Licence | Copilot Credits |
|---|---|---|---|
| **Get meeting recap** | Copilot's notes and action items for a Teams meeting, from its join link, as ready-to-send text | Copilot | none |
| *List meeting AI insights* / *Get meeting AI insight* / *Get my profile* (advanced) | The raw Meeting insights API | Copilot | none |

### Agent library (your SharePoint list of agents)
| Action | What it does | Licence | Copilot Credits |
|---|---|---|---|
| **List agents in the Agent library** | Every agent in the list (name, ID, description) | any Microsoft 365 | none |
| **Get agent definition** | One agent's instructions, knowledge files, web setting | any Microsoft 365 | none |
| **Add or update agent in the Agent library** | Creates the agent's row, or updates it when the name or ID already exists | any Microsoft 365 (Edit access to the list) | none |
| **Remove agent from the Agent library** | Deletes the agent's row (exact name or ID) | any Microsoft 365 (Edit access to the list) | none |

### Reports (admins)
| Action | What it does | Licence | Copilot Credits |
|---|---|---|---|
| **Get Copilot usage per user** | Last Copilot activity date per user and app | Copilot in the tenant; the user needs a role such as **Reports Reader** | none |
| **Get Copilot user count summary** | Enabled and active Copilot users per app over the period | same | none |
| **Get Copilot user count trend** | Enabled and active Copilot users per day | same | none |

### The only action that needs more
| Action | What it does | Licence | Copilot Credits |
|---|---|---|---|
| *List agents in the admin catalog* (advanced), and *Ask agent* / *Get agent definition* with an **empty** Site URL | Reads agents straight from the Copilot admin catalog | Copilot **+ Agent 365** + AI / Global Administrator | none |

Not in this connector, on purpose: sending a prompt to the *real* agent (with its actions) is **Agent 365 Ask**, which is
billed in Copilot Credits; blocking / reassigning agents is **Agent 365 Admin** (Agent 365 licence).

**What every "ask" and skill action returns:** **Answer** (or Summary / Reply / Translation: the text you want),
**Conversation ID** (for *Continue conversation*), **Citations** (title + URL of the sources), *Turn count*, *Web search used*.
Errors come back as `{"error":{"code":"...","message":"..."}}` with a message that says what to fix.

## Three beginner flows

### Flow 1: ask an agent from the library
First create the list and add your agent: [Agent library list](#no-agent-365-licence-use-an-agent-library-list) (3 minutes).
1. **+ Create** → **Instant cloud flow** → **Manually trigger a flow** → **+ Add an input** → **Text** → name it `Question`.
2. **+ New step** → search **Agent 365 Chat** → **Ask agent by name or ID without credits**
   - **Agent library site URL:** `https://contoso.sharepoint.com/sites/AI`
   - **Agent library list name:** `Agent Library`
   - **Agent (name or ID):** pick your agent from the drop-down
   - **Prompt:** ⚡ *Question*
3. **+ New step** → **Send an email (V2)** → To: yourself → Subject: `Agent answer` → Body: ⚡ **Answer**.
4. **Save** → **Test** → **Manually** → Question = `How much leave do I get?` → **Run flow**.

### Flow 2: summarize a SharePoint file and email it
1. **Manually trigger a flow** → **+ Add an input** → **Text** → name it `File link`.
2. **+ New step** → **Agent 365 Chat** → **Summarize a file**
   - **File URL:** ⚡ *File link*
   - **Length:** `medium` · **Format:** `bullets`
3. **+ New step** → **Send an email (V2)** → Subject: `File summary` → Body: ⚡ **Summary**.
4. **Save** → **Test** → File link = the file's link: in SharePoint select the file → **Copy link** (or **⋯** → **Details** →
   **Path**). The person who signed in to the connection must be able to open the file.

Automatic version: trigger **When a file is created (properties only)** (SharePoint) and use ⚡ **Link to item** as the File URL.

### Flow 3: classify incoming emails
1. Trigger **When a new email arrives (V3)** (Office 365 Outlook) → Folder: `Inbox`.
2. **+ New step** → **Agent 365 Chat** → **Classify text into categories**
   - **Text:** ⚡ *Subject* then ⚡ *Body* (HTML is fine)
   - **Categories:** `Billing, Technical, Sales, Other`
3. **+ New step** → **Switch** → On: ⚡ **Category**
   - Case `Billing` → **Forward an email (V2)** to `billing@contoso.com`
   - Case `Technical` → **Post message in a chat or channel** with ⚡ *Subject* and ⚡ **Reason**
   - Default → nothing
4. **Save**, then send yourself a test email. **Confidence** (0 to 1) tells how sure Copilot is: add a **Condition**
   `Confidence is greater than 0.7` if you only want to act on clear cases.

Next ideas: *Draft an email reply* → **Reply to email (V3)**; *Extract fields as JSON* → **Add a row** in Excel;
*Get meeting recap* → post ⚡ **Notes (text)** to a Teams channel.

## No Agent 365 licence? Use an Agent library list

An **Agent library** is a normal SharePoint list with one row per agent. The connector looks the agent up there by
**name or ID**, reads its instructions and knowledge links, and asks Microsoft 365 Copilot with them. No admin role, no
Agent 365 licence, no Copilot Credits.

### 1. Create the list (once, about 3 minutes)
Easiest: let the deploy script try it:
```powershell
.\DeployAgent365Connector.cmd -EnvironmentId <environment id> -AgentLibrarySiteUrl https://contoso.sharepoint.com/sites/AI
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

## Ask agent by name or ID without credits: the details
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

## The two-step route (advanced, for long answers)

| Action | Call | Inputs | Output |
|---|---|---|---|
| **Start conversation** | `POST /copilot/conversations` | none | **Conversation ID** |
| **Ask with agent instructions without credits** | `POST /copilot/conversations/{id}/chat` | Conversation ID, **Prompt**, **Agent instructions** (text), **Knowledge files** (OneDrive/SharePoint URLs, optional), **Use web search** (yes/no), **Time zone** | **Messages**: the last one is the answer, with **Citations** |

## Get the agent's instructions
Open the agent in Copilot Chat → **Edit** (Agent Builder) → **Configure** → copy **Instructions**. Copy the URLs of the
SharePoint/OneDrive files listed under **Knowledge** too.
An admin can also get both from **Agent 365 Admin → Download agent package** (`declarativeAgent.json` inside the zip).

## Example flow for the two-step route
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
* **Licence:** a Microsoft 365 Copilot licence for every user who signs in to the connection (other users get an error
  from the Copilot actions), and Power Automate Premium for the flow (custom connector). **Agent 365** only for reading
  agents from the admin catalog (*List agents in the admin catalog*, and *Ask agent by name or ID* / *Get agent definition*
  with an empty Site URL).
* **Permissions:** these delegated Microsoft Graph permissions, which the deploy script adds and consents for the tenant:

  | Permission | Used by |
  |---|---|
  | Sites.Read.All, Mail.Read, People.Read.All, OnlineMeetingTranscript.Read.All, Chat.Read, ChannelMessage.Read.All, ExternalItem.Read.All | every Copilot Chat action (the Chat API requires all of them) |
  | Files.Read.All (+ Sites.Read.All) | *Retrieve work content*, *Search OneDrive files* |
  | OnlineMeetingAiInsight.Read.All, OnlineMeetings.Read | *Get meeting recap* and the meeting insight actions |
  | Sites.ReadWrite.All | *Add or update* / *Remove agent* in the Agent library |
  | Reports.Read.All | the three Copilot usage reports (the user also needs a reports or admin role) |
  | User.Read | *Get my profile* |

  Answers only use data the signed-in user can already see. Sites.ReadWrite.All is delegated: the connector can change
  only lists that the signed-in user can already edit.
* **After an update that adds permissions:** an existing connection picks them up within about an hour. To use the new
  actions straight away, or if one answers `403`, create a **new connection**.
* **Where "no extra cost" comes from (Microsoft Learn, Microsoft 365 Copilot APIs):** Chat API, Retrieval API and Search
  API: *"available at no extra cost to users with a Microsoft 365 Copilot add-on license"*. Meeting insights: *"All users
  of applications that use this API must have a Microsoft 365 Copilot license"* (no usage-based billing). Usage reports
  and SharePoint lists are standard Microsoft Graph.
* **Limits:** Retrieval: 200 requests per user per hour, 25 results, one data source per call. Search: OneDrive only.
  Chat API: text answers only (it does not send mail or create files: your flow does that).
* **Preview:** the connector calls Microsoft Graph **beta**; the Chat and Search APIs are in preview, so Microsoft can change them.

## Troubleshooting
* **`403 Customer must be a licensed for Agent 365 in order to use Agent 365 Graph`** (or `AgentCatalogNotAvailable`):
  the tenant has no Agent 365 licence, so the admin catalog is closed. Fill in **Agent library site URL** and keep the
  agents in an [Agent library list](#no-agent-365-licence-use-an-agent-library-list).
* **The Agent drop-down says it could not load values:** fill in **Agent library site URL** first (the drop-down lists
  the rows of that list), or choose *Enter custom value* and type the agent's name.
* **Saving the connector in the maker portal fails right after a deploy** (custom code error): the connector's code is
  still being set up. Wait about 5 minutes and save again.
* **A new action returns 404 / "ResourceNotFound" / "Resource not found for the segment 'agentmirror'" from Graph, while
  older actions work:** the custom code is not switched on for that operation. The deploy script does this for you
  (`Custom code now runs for: ...`); if it printed a manual step instead: connector → **Edit** → **4. Code** →
  **Operations** → clear the selection (no operation selected = the code runs for all operations) → **Update connector**.
* **A new action returns `403` (missing scope / access denied):** the connection was made before the permission was
  added. Create a new connection. For the reports, the user also needs a role such as Reports Reader; for the Agent
  library write actions, Edit access to the list.
* **`NotAFileUrl` / `FileLinkNotOpened`:** give the link of one file (not a folder or site) that the connection's user can open.
* **`NoMeetingInsights`:** the meeting was not transcribed or recorded, the insights are not ready yet (up to 4 hours
  after the meeting), or the user has no Copilot licence.
* **Classify / Extract returns *Parsed* = No:** Copilot answered in prose instead of JSON; *Raw answer* holds what it said.
  Run it again, or make the categories / field names clearer.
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
* **An ask or skill action times out or returns a 5xx "script" error:** these actions run as connector custom code, and
  Microsoft limits custom code to a few seconds (documented as 5 s). A slow Copilot answer (long text, big file) can
  exceed it. Shorten the input, or use the two-step route instead: *Start conversation*, then *Ask with agent
  instructions without credits* (put your instructions in *Agent instructions* and the file in *Knowledge files*).
  There the slow call, the chat itself, is a plain pass-through with the normal action timeout.
  *Retrieve work content*, *Search OneDrive files* and the advanced meeting actions are plain pass-through too.

Checked offline against the Microsoft Graph metadata and documentation and with mocked Graph responses; the actions added
in this version have not been run against a live tenant yet. Test each one once with a small input first.
