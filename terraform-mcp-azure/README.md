<div align="center">

# Terraform MCP for Copilot Studio

<p><b><big>Chat to Azure, with a human in the loop</big></b></p>

**Ask in Copilot Studio. Approve with one click. Apply to Azure with Terraform.**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/hero-dark.svg">
  <img src="docs/img/hero-light.svg" alt="Banner. Three steps in a row: 1 Ask, in Copilot Studio. 2 Approve, with one click. 3 Apply, to Azure with Terraform. Below: the agent plans, a person approves, a separate identity applies." width="100%">
</picture>

<p>
  <a href="https://github.com/PowerofAutomation2026/Terraform-MCP-for-Copilot-Studio-chat-to-Azure-with-a-human-in-the-loop/stargazers"><img src="https://img.shields.io/github/stars/PowerofAutomation2026/Terraform-MCP-for-Copilot-Studio-chat-to-Azure-with-a-human-in-the-loop?style=for-the-badge&label=Stars&color=1240e0" alt="GitHub stars for this repository"></a>
  <img src="https://img.shields.io/badge/version-2.3.11-1240e0?style=for-the-badge" alt="Version 2.3.11">
  <img src="https://img.shields.io/badge/tested-end%20to%20end%20in%20Azure-0a7a3c?style=for-the-badge" alt="Tested end to end in a real Azure tenant">
</p>
<p>
  <img src="https://img.shields.io/badge/Copilot%20Studio-MCP%20tool-444444" alt="Works as a Copilot Studio MCP tool">
  <img src="https://img.shields.io/badge/Terraform-1.9-444444" alt="Terraform 1.9">
  <img src="https://img.shields.io/badge/Python-3.12-444444" alt="Python 3.12">
  <img src="https://img.shields.io/badge/sign--in-Dynamic%20discovery-444444" alt="Sign-in: Dynamic discovery OAuth">
</p>
<p>
  <a href="https://www.linkedin.com/in/kirolos-erian-39014349/"><img src="https://img.shields.io/badge/Built%20by-Power%20of%20Automation-1240e0?style=for-the-badge" alt="Built by Power of Automation"></a>
  <a href="https://www.linkedin.com/in/kirolos-erian-39014349/"><img src="https://img.shields.io/badge/LinkedIn-Kirolos%20Erian-0A66C2?style=for-the-badge&logo=linkedin&logoColor=white" alt="Kirolos Erian on LinkedIn"></a>
  <a href="https://github.com/PowerofAutomation2026"><img src="https://img.shields.io/badge/GitHub-PowerofAutomation2026-181717?style=for-the-badge&logo=github&logoColor=white" alt="PowerofAutomation2026 on GitHub"></a>
</p>

**[Quick start](#quick-start)** · **[Connect to Copilot Studio](#connect-to-copilot-studio)** · **[Security model](#security-model)** · **[Troubleshooting](#troubleshooting)** · **[Built by](#built-by-power-of-automation)**

</div>

<br>

> **In one sentence:** your Copilot Studio agent writes the Terraform plan, *you* click Approve on a page the agent can never reach, and a separate identity ships it to Azure.

<table>
  <tr>
    <td width="33%" valign="top"><b><big>Ask</big></b><br>"Create a network security group called web-prod." The agent picks an approved template and runs <code>terraform plan</code> with a <b>read-only</b> identity.</td>
    <td width="33%" valign="top"><b><big>Approve</big></b><br>You open the link, sign in fresh and see every change, the risk and the cost. One click: <b>Approve exactly this</b>.</td>
    <td width="33%" valign="top"><b><big>Apply</big></b><br>A separate executor re-checks the plan file and policy, then runs <code>terraform apply</code> with its <b>own</b> identity.</td>
  </tr>
</table>

A Model Context Protocol (MCP) server that lets a Copilot Studio agent plan Azure infrastructure from approved
Terraform templates. **The agent cannot change or destroy anything on its own** - not when it is prompt-injected,
not with a stolen user token, not when the model is jailbroken. Every apply and every destroy needs a human
decision on a separate approval page that the agent has no way to reach, and the process the agent talks to has
no write access to Azure at all.

> [!TIP]
> Proven end to end in a real tenant: Copilot Studio Dynamic discovery sign-in, plan, approval page, apply.
> Still start in a sandbox subscription. Details: [What was tested, and what was not](#what-was-tested-and-what-was-not).

**Contents:** [Why](#why) · [How it works](#how-it-works) · [What it does](#what-it-does) ·
[Quick start](#quick-start) · [Connect to Copilot Studio](#connect-to-copilot-studio) ·
[Example conversation](#example-conversation) · [Security model](#security-model) ·
[Troubleshooting](#troubleshooting) · [Documentation](#documentation) · [Uninstall](#uninstall) ·
[Contributing](#contributing)

## Why

Letting a chat agent run Terraform is convenient and risky: the agent may be tricked by text it reads, and it acts
with the signed-in user's token. Since v2.1 this server is designed for one threat model: *the agent is hostile*.
It may call every tool with any arguments as the signed-in user and lie about what the user said. Controls are
enforced server-side or by the Azure platform; agent instructions are never a control.

We do not claim it cannot be attacked - see [THREAT-MODEL.md](THREAT-MODEL.md) for what stops which attack and
what is left.

## How it works

```mermaid
flowchart TD
    accTitle: From a chat request to a change in Azure
    accDescr: The Copilot Studio agent calls the MCP front-end, which has a read-only identity and produces a plan. A human approves the plan on a separate approval page after a fresh sign-in. Only then the executor, which runs under a separate apply identity, applies the plan to Azure.
    agent["Copilot Studio agent<br/>(untrusted)"]
    front["MCP front-end<br/>read-only plan identity"]
    plan["Plan<br/>policy gate, cost estimate, risk<br/>nothing is changed"]
    page["Approval page<br/>human, fresh sign-in"]
    exec["Executor<br/>separate apply identity"]
    azure["Azure"]
    agent -->|"8 MCP tools, user's own token"| front
    front -->|"terraform plan"| plan
    plan -->|"request_approval returns a link"| page
    page -->|"Approve exactly this: single use, 30 minutes"| exec
    exec -->|"re-checks plan and policy, terraform apply"| azure
```

In words: the agent talks only to the MCP front-end, whose Azure identity is read-only. It can plan, and it can
queue an approved plan with `apply`, but it cannot run it. A person opens the approval page, signs in again and
approves exactly the plan shown. The executor - a second container app with its own apply identity - re-derives
what the plan file really does, re-checks policy, consumes the single-use approval and applies.

<details>
<summary>Detailed architecture (text diagram: components, identities, platform protections)</summary>

```text
 Copilot Studio agent  --connector token (audience: MCP API)-->  ca-<prefix>            MCP FRONT-END
 (untrusted)                                                       8 tools, no approve/admin tool
                                                                   identity id-<prefix>-plan: READ-ONLY in Azure,
                                                                   read-only on state + on the control container
                                                                   runs: terraform plan / drift, policy, cost, explain
                                                                        |  queues "apply" (cannot run it)
                                                                        v
 Human approver  --fresh sign-in, token (audience: APPROVAL app)--> ca-<prefix>-approval   APPROVAL + EXECUTOR
 (browser, optional MFA / Conditional Access)                       approval page + JSON API, kill switch
                                                                   identity id-<prefix>-apply: custom role without
                                                                   Microsoft.Authorization/*, RG delete, (prod) data deletes
                                                                   re-derives what the plan file really does, re-checks policy,
                                                                   consumes the single-use approval, enforces quotas, applies
 Azure platform (independent of our code):
   CanNotDelete locks: MCP resource group + production resource groups | deny-delete policy for protected=true
   state: versioning + soft delete | audit container: immutable (WORM) | Key Vault purge protection
```

</details>

## What it does

| Feature | In short |
|---|---|
| Out-of-band approval | Every apply and destroy is decided on the approval page, never in chat |
| Split identities | Read-only plan identity; separate apply identity; no built-in Contributor |
| Policy gate | The plan is checked against policy; violations block apply |
| Cost estimate | Monthly estimate from list prices, optional budget cap |
| Kill switch and quotas | Admin freeze, anomaly auto-freeze, rate limits, applies-per-hour and deletions-per-day quotas |
| Destroy protection | CanNotDelete locks, optional deny-delete policy, protected deployments |
| Roles and visibility | viewer / requester / approver / admin; users see their own deployments |
| Audit | Redacted audit records in an immutable (WORM) container; KQL queries included |
| Drift and TTL | Drift detection, rollback, time-boxed deployments removed by the reaper job |
| Create-only state seeding | The front-end may create an empty Terraform state, never overwrite, lock or delete one |
| 15 templates | Secure-by-default templates, integrity-checked at build and at every start |
| Small token footprint | 8 tools, compact JSON, paging, etag polling |

<details>
<summary>Feature details</summary>

* **Out-of-band approval for every apply and destroy**: `request_approval` only creates a request and a link. The decision happens on the approval page: separate Entra app and audience, fresh sign-in (optional MFA claim), approval bound to the plan file's checksum *and* to a digest of the changes the approver was shown, valid 30 minutes, single use. Default (v2.3.7): the requester approves their own plan, in every environment - still only on that page. Opt-in two-person rule for production: `-RequireSecondApprover`.
* **Split identities**: Front-end: custom read-only role. Executor: custom apply role (no role assignments, locks, policy changes, resource-group deletion; no data-resource deletion in locked environments). No built-in Contributor anywhere. Role JSON is in the deploy script and written to `out/role-*.json`.
* **Platform destroy protection**: Resource locks, optional Azure Policy `denyAction` on `protected=true`, protected deployments that can never be destroyed through MCP, state versioning/soft delete, WORM audit, Key Vault purge protection (not configurable in the template).
* **Kill switch, quotas, anomaly freeze**: Admin freeze (out-of-band), auto-freeze on denied-call bursts / repeated destroy attempts / plan bursts, change windows, per-user rate limits, global applies-per-hour and deletions-per-day quotas counted by the executor.
* **RBAC and per-user visibility**: Roles viewer / requester / approver / admin from Entra app roles (or groups). Users see and touch only their own deployments unless viewer/admin. Destroy: owner or admin, plus approval.
* **Injection hardening**: Typed, pattern-validated inputs that reach Terraform only as JSON data; strict ids (no path traversal); every string returned to the agent is stripped of control characters, secret-like values and instruction-like text and is length-capped; audit logs are redacted the same way.
* **Token and supply-chain checks**: JWT signature/audience/issuer/tenant/expiry, client-app allow-list (`azp`), required scope, token age for writes. Base image pinned by digest, Terraform and providers checksum-verified, provider lock file, integrity manifest for templates and policies (server refuses to start on mismatch).
* **Small token footprint**: 8 tools (was 18), compact JSON, no duplicated structured output, one-line catalog, paging, `fields`, etag polling. Numbers below.
* **Still there from v2.0**: 15 secure-by-default templates, policy gate on the plan, cost estimate and budget cap, environments, explain-this-plan, time-boxed deployments, drift detection, rollback, durable operations.

The create-only state role (v2.3.10) is described in [SECURITY.md](SECURITY.md#terraform-state-what-the-front-end-may-do-changed-in-v2310).
The automatic destroy of time-boxed deployments needs `-EnableScheduledJobs` at deploy time.

</details>

### MCP tools

| Tool | Purpose |
|---|---|
| `whoami` | account, roles, frozen flag |
| `catalog(what, name, env)` | environments, templates (one line each), or one template's variables |
| `plan(action, name, ...)` | `deploy` / `destroy` / `rollback`; nothing changes |
| `plan_info(plan_id, detail)` | summary, risk, cost, policy, approval state |
| `request_approval(plan_id, reason)` | creates the request, returns the approval-page link |
| `apply(plan_id)` | queues an approved plan for the executor |
| `status(op_id, etag)` | poll |
| `deployments(action, ...)` | `list` / `get` / `drift` / `extend` |

There is no approve tool and no admin tool.

<details>
<summary>Breaking changes from v2.0</summary>

**Breaking changes from v2.0:** `approve_plan`, `reject_plan` and `list_pending_approvals` are gone from MCP
(approval is out of band). The other tools were merged and renamed (`list_templates`/`describe_template`/
`list_environments` -> `catalog`; `plan_deployment`/`plan_destroy`/`plan_rollback` -> `plan`; `explain_plan`
-> `plan_info`; `apply_plan` -> `apply`; `get_operation` -> `status`; `list_deployments`/`get_deployment`/
`detect_drift`/`extend_ttl` -> `deployments`). Result fields are shorter. Every environment now needs an
approval for apply (there is no "user confirmed in chat" path). Users need a role or every call is refused.
Deployments created by v2.0 have no owner id and are visible to viewers/admins only. Update the agent's
instructions from [agent-instructions.md](agent-instructions.md).

</details>

<details>
<summary>Token footprint (estimate: characters / 4)</summary>

| | v2.0 | v2.1 |
|---|---|---|
| `tools/list` (what every conversation pays) | ~2117 (18 tools) | **~902** (8 tools) |
| template catalog | ~4981 | **~300** (one line each; `catalog(what="template")` on demand ~484) |
| environments | ~2921 | **~93** |
| plan result | ~906 | **~277** |
| plan summary (`plan_info`) | ~773 | **~257** (`detail=true` ~362) |
| apply result | ~238 | **~51** |
| poll while running | ~238 | **~26**, unchanged-since-etag **~21** |
| list deployments (1) / get | ~142 / ~447 | **~43 / ~146** |
| agent instructions | ~952 | **~231** |

Measured by `server/tests/test_tokens.py`, which also enforces a budget per item (for example `tools/list`
<= 1100) so the surface cannot grow unnoticed. Results over 6000 characters are cut with `truncated: true`
and a hint how to narrow the request.

</details>

## Quick start

You need a Windows admin workstation, an Azure subscription where you are Owner (or Contributor + User Access
Administrator + Resource Policy Contributor), and a Power Platform environment. The full prerequisites checklist
is in [GUIDE.md, section 2](GUIDE.md#2-prerequisites-checklist).

1. Unzip the package and **double-click `Install.cmd`**. It unblocks the files, installs PowerShell 7 if needed
   and starts the wizard.
2. Sign in when the browser opens. Pick the subscription and the Power Platform environment from the numbered
   lists. Accept the defaults for prefix and region, or type your own.
3. Read the preflight list (`PASS` / `WARN` / `FAIL`). Nothing has been changed at this point. A `FAIL` stops the
   install and prints the exact fix.
4. Let it run. It creates the Entra groups, deploys to Azure, creates the Power Platform solution and connector,
   runs the smoke test and writes `out/install-summary.md`.
5. Open `out/agent-setup.md` and [connect Copilot Studio](#connect-to-copilot-studio).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/install-dark.svg">
  <img src="docs/img/install-light.svg" alt="Illustration of a terminal running Install.cmd. Eight step banners: 1/8 Prerequisites, 2/8 Sign-in, 3/8 Preflight checks, 4/8 Entra groups, 5/8 Azure deployment, 6/8 Power Platform, 7/8 Smoke test, 8/8 Summary. The preflight step lists PASS lines (Subscription role - Owner; Entra: create app registrations; Entra: create security groups; Container Apps available in region; Storage account name is available) and ends with 12 passed, 0 warnings, 0 failed. The run ends with INSTALLED, the MCP endpoint URL, the approval page URL, Smoke test: PASS, and Next: out/agent-setup.md." width="720">
</picture>

*Illustration, not a screenshot: the eight installer steps with example values.*

The eight steps are: Prerequisites, Sign-in, Preflight checks, Entra groups, Azure deployment, Power Platform,
Smoke test, Summary. If the run stops half-way, fix what it reports and run it again: finished steps are skipped
(`-Force` redoes all). Logs are in `.deploy-logs/`. Re-running after success is the upgrade path.

```text
Install.cmd -PreflightOnly                                   check only, changes nothing
Install.cmd -WhatIf                                          check + list what would be created
Install.cmd -Unattended -ConfigFile install.config.json      no prompts (copy install.config.example.json)
Install.cmd -SkipPowerPlatformAdmin                          never load the Power Platform admin PowerShell module
Install.cmd -RotateConnectorSecret                           new connector client secret
Install.cmd -Uninstall [-RemoveGroups]                       remove the server (not the workloads)
```

What it cannot do for you (Microsoft requires a person): paste the connector secret once, create/publish the
agent in Copilot Studio, each user's first sign-in, licensing - see `out/agent-setup.md` after the run.
A designed overview of the whole thing: [blog/index.html](blog/index.html).

<details>
<summary>Manual route (PowerShell, without the installer)</summary>

```powershell
az login
# plan-only sandbox (one "dev" environment)
./Deploy-AzureTerraformMcp.ps1 -SubscriptionId <guid> -RequesterGroupId <group> -ApproverGroupId <group> -AdminGroupId <group>

# production-shaped
./Deploy-AzureTerraformMcp.ps1 -SubscriptionId <guid> -Environments dev,test,prod -EnableApply -EnableDestroy `
    -RequesterGroupId <g> -ApproverGroupId <g> -ViewerGroupId <g> -AdminGroupId <g> `
    -EnableDenyDeletePolicy -EnableScheduledJobs -EnableMonitoring -AlertEmail ops@contoso.com -PrivateNetworking
```

Then paste `out/copilot-studio-wizard-values.md` into Copilot Studio and [agent-instructions.md](agent-instructions.md)
into the agent. Approvers use the approval page URL the script prints. Guide: [DEPLOY-AZURE-NATIVE.md](DEPLOY-AZURE-NATIVE.md).

</details>

## Connect to Copilot Studio

Paste one URL (v2.3, *Dynamic discovery*):

1. Copilot Studio: Agent > Tools > Add a tool > New tool > **Model Context Protocol**
2. Server URL: `https://<mcp-host>/mcp`
3. Authentication: **OAuth 2.0 > Dynamic discovery**
4. Create
5. Create new connection > sign in with your own account
6. Add to agent, paste [agent-instructions.md](agent-instructions.md) into Instructions

This works because the MCP front-end serves the OAuth discovery metadata and a registration / authorize /
token facade in front of Entra ID (which has no dynamic client registration). No client id or secret is pasted.

If your wizard has no *Dynamic discovery* option, or it fails, use the **FALLBACK** section of
`out/copilot-studio-wizard-values.md` (OAuth 2.0 > Manual) - same server, no reinstall. Deploy with
`-ConnectorAuth manual` to switch the facade off and keep Easy Auth in front of `/mcp`. The trade-offs are in
[SECURITY.md](SECURITY.md#oauth-facade-for-dynamic-discovery-v23-default).

## Example conversation

The replies below are illustrative of what to expect; the wording comes from the server's plan summary.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/chat-plan-dark.svg">
  <img src="docs/img/chat-plan-light.svg" alt="Illustration of a Copilot Studio test chat. The user asks: Create a network security group called web-nsg in dev, allow HTTPS (443) from the internet. The agent calls the plan tool and shows: Deploy 'web-nsg' (network-security-group) in dev: 2 to create - Create network security group 'nsg-web-nsg' in eastus2, Create firewall rule 'allow-https'. Risk: LOW, only new resources are created. Cost: no fixed monthly charge. Policy check passed. The user answers: Looks good, request approval. The agent calls request_approval and replies that approval never happens in chat, gives the approval page link, and asks to be told when it is approved." width="720">
</picture>

*Illustration, not a screenshot: a generic chat window, not the Copilot Studio user interface.*

1. **You:** Create a network security group called `web-nsg` in dev. Allow HTTPS (443) from the internet.
2. The agent calls `catalog(what="template", name="network-security-group")` to read the variables, then
   `plan(action="deploy", template="network-security-group", name="web-nsg", env="dev", vars={"rules": [...]})`.
   Nothing changes in Azure.
3. The agent reads you the summary: 2 resources to create, risk LOW, no fixed monthly charge, policy check passed.
   (The policy blocks any rule that opens SSH 22 or RDP 3389 to the whole internet.)
4. **You:** Looks good. The agent calls `request_approval(plan_id, reason)` and gives you the approval link.
5. You open the link, sign in again and choose **Approve exactly this**. Saying "yes, go ahead" in chat does
   not approve anything.
6. **You:** I approved it, apply. The agent checks `plan_info` (`can_apply`), calls `apply(plan_id)`, polls
   `status` and reports the outputs (`nsg_id`, `nsg_name`).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/approval-page-dark.svg">
  <img src="docs/img/approval-page-light.svg" alt="Illustration of the approval page. Heading: Approve infrastructure change. Text: you are deciding with your own, freshly signed-in account; this page is the only place a plan can be approved; the chat agent cannot approve anything. A card shows: Deploy 'web-nsg' (network-security-group) in dev: 2 to create; requested by dana@example.com: HTTPS for the web tier; Risk: LOW - only new resources are created, nothing existing is touched; the two changes; No fixed monthly charge; plan id, expiry, status pending and the signed-in account; an optional comment box; and two buttons, Approve exactly this and Reject." width="720">
</picture>

*Illustration, not a screenshot: the content of the approval page with example values; the real page is plainer.*

More worked examples (policy block, self-deleting sandbox, drift, destroy, rollback, protected resources):
[GUIDE.md, section 9](GUIDE.md#9-using-terraform-from-the-copilot-agent--worked-examples).

## Security model

* **The agent has no way to approve.** `request_approval` only creates a request and a link. The decision happens
  on the approval page: separate Entra app and audience, fresh sign-in (optional MFA claim), bound to the plan
  file's checksum and to a digest of the changes shown, valid 30 minutes, single use.
* **Who clicks.** By default the requester approves their own plan, in every environment including production -
  still only on that page. This removes the two-person control. For a two-person rule in production, install with
  `-RequireSecondApprover`.
* **Two identities.** The front-end identity is read-only in Azure. The executor identity has a custom apply role
  without role assignments, locks, policy changes or resource-group deletion.
* **Platform protections independent of this code.** CanNotDelete locks, optional deny-delete policy for
  `protected=true`, state versioning and soft delete, immutable audit container, Key Vault purge protection.
* **Limits on damage.** Kill switch (freeze), anomaly auto-freeze, change windows, per-user rate limits, and
  global applies-per-hour and deletions-per-day quotas counted by the executor.

Read [SECURITY.md](SECURITY.md) for the controls and where each is enforced, and
[THREAT-MODEL.md](THREAT-MODEL.md) for attacker scenarios and known residual risks. To report a vulnerability,
follow [SECURITY.md, Reporting a vulnerability](SECURITY.md#reporting-a-vulnerability).

## What was tested, and what was not

**Live, in a real tenant (v2.3.11):** `Install.cmd` on Windows with Azure CLI 2.84, the 13-check smoke test,
Copilot Studio **Dynamic discovery** sign-in, a Terraform plan for a new deployment from the chat, the approval
page with a fresh Microsoft sign-in, and `apply` to Azure. Every live failure found on the way is fixed and listed
in [Troubleshooting](#troubleshooting) and [CHANGELOG.md](CHANGELOG.md).

**Locally, on every change:** 374 unit and integration tests, headless-browser tests of the approval page, and
the installer and deploy script run against fake `az` / `pac` CLIs and a stand-in for Entra ID. Features not yet
exercised live (two-person approval, scheduled jobs, private networking, most templates) are covered only by
those local tests.

<details>
<summary>Full list of what was tested locally (written before the first live run)</summary>

Tested locally:

* **267 unit/integration tests** (`pytest`; 3 more run against the Azurite storage emulator): RBAC matrix,
  per-user visibility, out-of-band approval (two-person, self, replay, expiry, stale sign-in, MFA claim,
  wrong audience, changed plan, forged approval, swapped plan file, plan JSON that lies about the file),
  freeze / anomaly auto-freeze / rate limits / quotas / change windows, protected deployments, injection and
  path-traversal inputs, redaction, integrity manifest, token budgets, split front-end/executor processes -
  plus everything from v2.0 (policy, cost, durability, drift, TTL).
* **Both HTTP channels with real signed tokens** (in-process and a live local server): anonymous, wrong
  audience, wrong client app, missing scope, stale sign-in are rejected; plan -> request -> approver decides
  on the approval API -> apply works; replay is refused.
* **`terraform validate` + `fmt`** for all 15 templates (Terraform 1.9.8, azurerm 4.81.0, random 3.9.1);
  `terraform init -lockfile=readonly` with the shipped provider lock file against a local provider mirror.
* **PowerShell 7.4**: all scripts parse; the deploy script was executed end to end against a fake `az` CLI in
  five scenarios with assertions on roles, scopes, identities, locks, policy, app registrations and env vars;
  the smoke-test script was run against a local server.

* **Installer (v2.2)**: `Install-AzureTerraformMcp.ps1` executed in PowerShell 7 against fake `az` and `pac`
  CLIs in 12 runs (preflight, what-if, unattended install, re-run, failure and resume, failed preflight,
  Power Platform failure, interactive wizard with typed answers, uninstall). `blog/index.html` rendered with
  headless Chromium at desktop and phone widths, light and dark: no console errors, no horizontal scroll.

* **Dynamic discovery (v2.3)**: 28 tests for the facade (full client flow, 11 redirect-URI attacks, PKCE/state,
  scope and `resource` handling, host-header spoofing, body/content-type limits, rate limits, secret never in
  any response/log/audit record, manual mode unaffected, approval service unaffected). **Local end-to-end run on
  the real server**: `Test-TerraformMcp.ps1` walked 401 challenge -> resource metadata -> server metadata ->
  register (good and bad) -> authorize (redirect inspected) -> `/token` against a stub "Entra" (which confirmed it
  received the server-side secret and no `resource`) -> MCP calls with the issued token: all checks passed.

* **v2.3.6 (redirect policy + own callback)**: the facade tests now also cover per-connector and regional redirect
  URIs accepted end to end (register -> authorize -> callback -> token -> `/mcp`), about 50 look-alike / path / port /
  user-info / upper-case / non-ASCII redirect URIs refused at register, authorize and token, the refused URI visible
  in the error and the audit event, forged / altered / expired / foreign-key states refused by the callback without
  a redirect, Entra errors passed on safely, the code bound to its redirect URI, `/token` sending Entra the callback.
  The deploy and installer harnesses add upgrade scenarios (existing installation, key generated, callback registered).

**Not tested (v2.3):** the real Copilot Studio *Dynamic discovery* wizard and real Entra ID. MCP authorization
spec revisions differ between clients (2025-03-26 vs 2025-06-18 with resource indicators); whether the wizard
requires a client secret or accepts `token_endpoint_auth_method: none` is unknown. Manual remains the fallback.

**Not tested (v2.2 additions):** `Install.cmd` (reviewed only - no Windows), winget installs, and every Power
Platform call (`pac connector`, Dataverse solution creation, connector sharing, DLP read, `pac copilot create`).

**Not tested:** anything against live Azure or Entra ID - no real `terraform plan/apply`, no real custom-role
or lock behaviour, no real token from Entra (claims such as `auth_time`/`amr` follow documentation), the
approval page's browser sign-in against real Entra ID (since v2.3.11 it is tested in headless Chromium against a
local stand-in for the authorize/token endpoints), whether the read-only role is sufficient for every provider
refresh, the Docker image build, the Azure Monitor template, `az` flag names, the live price API.
**Run it in a sandbox subscription first and expect to adjust.**

</details>

## Troubleshooting

These are the issues fixed in recent versions. For each: extract the current package over the existing folder and
run `Install.cmd` again with the same answers. The complete list is in
[GUIDE.md, section 12](GUIDE.md#12-troubleshooting).

### Sign-in from Copilot Studio ends with AADSTS7000215 (invalid client secret)

The server held a connector client secret that Entra ID no longer accepts (also `AADSTS7000222`, expired).
Since v2.3.8 every installer run checks the stored secret against Entra ID and replaces it by itself when it is
rejected or expires within 30 days. Run `Install.cmd` again and look for the "connector client secret" line in
step 3. `https://<mcp-host>/healthz` shows `"connector_secret": "ok"` when all is well. To replace the secret at
any time: `Install.cmd -RotateConnectorSecret`.

### First plan fails: "please ensure you have installed Azure CLI ... executable file not found"

Azure Container Apps sets `MSI_ENDPOINT` and `MSI_SECRET`; with both present the Terraform 1.9 azurerm backend
skips managed identity and falls back to Azure CLI sign-in, which is not in the image. Since v2.3.9 the server
removes those two variables from Terraform's environment. Run `Install.cmd` again (it rebuilds the image).

### First plan of a new deployment fails with 403 AuthorizationPermissionMismatch

Terraform creates a missing state blob during `init`, which the read-only front-end identity may not do. Since
v2.3.10 the server creates the empty state itself (create-only) and the installer assigns the role
`Azure Terraform MCP State seed (<prefix>)` on the `tfstate` container. Run `Install.cmd` again; a new role
assignment can take a few minutes to become active, then plan again.

### Approval page stays on "Signing in..." or shows an AADSTS code

* Stuck on "Signing in..." (browser console: `msal is not defined`): fixed in v2.3.11. The page no longer loads
  any third-party script, shows every failure with its AADSTS code, and offers Retry after 20 seconds without
  progress. Run `Install.cmd` again, then reload the approval link.
* `AADSTS9002326` or `AADSTS50011`: the redirect URI `https://<approval-host>/` must be registered on
  `<prefix>-approval` as type *Single-page application*, not Web. The deploy script sets that on every run.
* `AADSTS90009` or a consent prompt: a Global Administrator grants consent once on `<prefix>-approval`
  (Entra ID > App registrations > API permissions).

### Copilot Studio cannot connect and the message does not say why

Run `pwsh ./Get-TerraformMcpAuthLog.ps1 -SubscriptionId <id> -Prefix <prefix>`. It prints one line per sign-in
step (register, authorize, callback, token, `/mcp`) with the reason for any refusal. The last step that appears
is where it stopped.

## Documentation

| Document | What is in it |
|---|---|
| [GUIDE.md](GUIDE.md) | Complete step-by-step guide, worked examples, troubleshooting, day-2 operations |
| [DEPLOY-AZURE-NATIVE.md](DEPLOY-AZURE-NATIVE.md) | Deploy script reference: parameters, role definitions, private networking |
| [SECURITY.md](SECURITY.md) | Controls, approval modes, OAuth facade, kill switch, limits |
| [THREAT-MODEL.md](THREAT-MODEL.md) | Assumptions, attacker scenarios, residual risks |
| [CHANGELOG.md](CHANGELOG.md) | Release notes per version, newest first |
| [agent-instructions.md](agent-instructions.md) | Text to paste into the agent's Instructions |
| [BLOG.md](BLOG.md) | Background article; designed version in [blog/index.html](blog/index.html) |
| [DEPLOY.md](DEPLOY.md) | Older HCP Terraform variant (unchanged) |

<details>
<summary>Repository layout</summary>

```text
Install.cmd, Install-AzureTerraformMcp.ps1, install.config.example.json   one-click installer (wizard / unattended)
blog/index.html                designed overview page (self-contained) + blog/screens/
docs/img/                      README illustrations (SVG, light and dark)
CHANGELOG.md                   release notes per version
Deploy-AzureTerraformMcp.ps1   deploy (two container apps, two identities, custom roles, locks, Entra apps)
Test-TerraformMcp.ps1          smoke test (MCP + approval channel)
Get-TerraformMcpAuthLog.ps1    prints the server's sign-in log (one line per OAuth step) when Copilot Studio cannot connect
server/server.py, server/tfmcp/   the server: service, approvals, approval_app, guard, sanitize, compact, integrity, ...
server/templates/, server/policies/, server/integrity.json
server/tests/                  pytest suite (security: test_security.py, tokens: test_tokens.py)
monitoring/monitoring.json     workbook, 15 log alerts, 5 activity-log alerts
audit-queries.kql, environments.example.json, ci/
Deploy-TerraformMcp.ps1, DEPLOY.md, terraform/hcp-azure-workspace/   older HCP Terraform variant (unchanged)
```

</details>

## Uninstall

```text
Install.cmd -Uninstall
Install.cmd -Uninstall -RemoveGroups
```

This removes the server's resource group `rg-<prefix>` (server, state, logs) and the three app registrations;
`-RemoveGroups` also deletes the Entra groups the installer created. It does **not** remove the workload resource
groups, their locks, policy assignments, the custom role definitions, or the Power Platform solution
"Azure Terraform MCP" (delete that in make.powerapps.com > Solutions). The installer prints the commands for what
it leaves behind. Without the installer: `./Deploy-AzureTerraformMcp.ps1 -SubscriptionId <guid> -Destroy`.

## Built by Power of Automation

<div align="center">

<a href="https://www.linkedin.com/in/kirolos-erian-39014349/"><img src="https://img.shields.io/badge/Connect%20on%20LinkedIn-Kirolos%20Erian-0A66C2?style=for-the-badge&logo=linkedin&logoColor=white" alt="Connect with Kirolos Erian on LinkedIn"></a>
<a href="https://powerofautomation2025.blogspot.com/"><img src="https://img.shields.io/badge/Read%20the%20blog-Power%20of%20Automation-FF5722?style=for-the-badge&logo=blogger&logoColor=white" alt="Read the Power of Automation blog"></a>
<a href="https://github.com/PowerofAutomation2026"><img src="https://img.shields.io/badge/Follow%20on%20GitHub-PowerofAutomation2026-181717?style=for-the-badge&logo=github&logoColor=white" alt="Follow PowerofAutomation2026 on GitHub"></a>

**Power of Automation** builds Copilot Studio agents that do real work, safely.<br>
Created by **[Kirolos Erian](https://www.linkedin.com/in/kirolos-erian-39014349/)**. Questions, ideas and war stories are welcome.

If this saved you a ticket queue, **[star the repository](https://github.com/PowerofAutomation2026/Terraform-MCP-for-Copilot-Studio-chat-to-Azure-with-a-human-in-the-loop)** so others can find it.

</div>

## Contributing

Changes are welcome as issues or pull requests on the repository that hosts this package. No licence file is
included in this package; ask the maintainers about terms of use before redistributing it.

### Run the tests

```bash
python3 -m venv .venv && .venv/bin/pip install -r server/requirements-dev.txt
(cd server && ../.venv/bin/python -m pytest)
ci/validate-templates.sh        # terraform + providers
ci/run-azurite-tests.sh         # Node.js
ci/test-deploy-script.sh        # pwsh
ci/test-installer.sh            # pwsh (installer against fake az + pac)
```

### Changing templates or policies

Edit, then `cd server && python -m tfmcp.integrity write` and commit `integrity.json` with the change (that
file is the reviewed list of hashes; the image build and every start verify it). Then re-run the deploy script.

### Illustrations

The illustrations in `docs/img/` are static SVG files with no scripts, no animation and no external fonts.
`hero.svg` follows the viewer's colour scheme by itself; the `-light` / `-dark` pairs are what this README uses.
