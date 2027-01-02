# Standard classic agent for Teams (no AI)

A menu in Teams: **New leaks, Dark web alerts, Fake websites and accounts, What to do now**. It shows the latest results that the Power Automate alert flow saved. It does not use MCP or AI, and it cannot lock or change anything.

## Cost first
| Way to read the results | Copilot Credits |
|---|---|
| **The results list as a tab in Teams** (step 2) | **None, for everybody.** No agent is used |
| This agent, user has a Microsoft 365 Copilot licence and signs in | No charge, within Microsoft's fair use limits |
| This agent, user has no such licence | 1 credit for each classic answer |

One menu choice can be more than one answer, because the question can count too. Check your usage page after a few tries.
The free "Copilot Studio for Teams" plan is no way out any more: since 15 November 2026 Microsoft does not allow new Teams environments, and it starts to delete old ones on 30 October 2027.

## 1. Deploy
Choose a **private** SharePoint site that only your security people can open: the list names staff. Then run, from the unzipped folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Deploy-OwnershipCommandCenter.ps1 -ResultsSite "https://company.sharepoint.com/sites/Security" -ReplaceAlertFlow
```

Add the other options you use (`-DomainSearch`, `-Brands`, ...), because `-ReplaceAlertFlow` replaces the old alert flow with exactly what you ask for now.
Turn on both flows in Power Automate: **Blast Map - Breach watch** and **Blast Map - Answers for the agent**. Run the first one once. It makes the list "Blast Map Results".

## 2. Results in Teams without any agent
In a private Teams channel: **+**, **SharePoint** or **Lists**, and choose **Blast Map Results**.

## 3. The classic agent
1. In https://copilotstudio.microsoft.com choose the same environment and create a blank agent, **standard harness**, named **Blast Map**.
2. **Settings, Generative AI**: set "Use generative AI orchestration for your agent's responses?" to **No**. Turn off general knowledge and web search, and add no knowledge.
3. **Settings, Security**: require sign-in with Microsoft.
4. **Topics, Add a topic, From blank**. Open the code editor, delete what is there, and paste all of `classic-menu.topic.yaml`. Save.
5. If the flow box shows an error, delete it, add **Blast Map - Answers for the agent** again from the tools list, give it `Topic.Pick.Kind`, and save its answer in `Topic.Answer`.
6. Test: type `blast map` and try all four choices.
7. Publish to **Teams and Microsoft 365**, and share it **only** with your security people. The flow reads the list with your connection, so everybody who can use the agent sees the results.

## Good to know
- It shows saved results, not a new check. Each answer starts with the time of the last check, and warns when it is older than 13 hours.
- "Nothing saved" does not prove that there was no breach.
- Results stay in the list until you delete them. Ask your privacy contact how long you may keep them.
