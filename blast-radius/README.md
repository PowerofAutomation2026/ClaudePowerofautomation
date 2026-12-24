# Blast Radius

**"If this switch dies, which business processes stop?"**

Blast Radius joins two things that normally live apart: the Cisco network (Meraki and ThousandEyes) and the Power Platform
(flows, apps, agents and their data gateways). Pick a device, or ask in plain language, and it shows what stops, why, what it
costs per hour and who to tell. It comes with a simulated Cisco network, so you can break things safely.

## Deploy

On Windows, double-click `Deploy.cmd`. Or in PowerShell (also works in Azure Cloud Shell):

```powershell
./scripts/Deploy-BlastRadius.ps1
```

You only sign in. The script creates the Azure resources, uploads the code, tests the live system and opens it.
Run it again at any time to update; the access key stays the same.

| Option | What it does |
|---|---|
| `-Local` | Runs everything on your computer with Node.js 22+. No Azure, no cost. |
| `-Remove` | Deletes everything the script created, after you confirm. |
| `-NoAi` | Leaves out Azure OpenAI. Built-in rules answer questions instead. |
| `-PowerPlatformEnvironmentId <guid>` | Also publishes the Copilot Studio connector. |
| `-Location`, `-Sku`, `-ResourceGroup`, `-SubscriptionId` | Where and how big. Defaults: `eastus2`, `B1`, `rg-blast-radius`. |

You need Owner on the subscription or resource group. With Contributor, Azure OpenAI is skipped because its permission cannot be granted.
The App Service plan is billed for as long as it exists. Azure OpenAI is billed per question.

## Try it

1. Ask **What breaks if I reboot the Dallas firewall?**
2. Click `CHI-MX-01`: nothing stops, because Chicago has two firewalls. Click `CHI-MX-02` as well: now seven automations stop.
3. Click `PHX-SW-01`, then **Break it in the simulator**. Everything behind it goes offline, and Blast Radius still names the one cause.
4. Under **Where each server was found**, match `LEGAL-VM-07` to `VMware-9f2c41`. *Contract archive sync* can now be assessed.

## Add it to Copilot Studio

Copilot Studio needs you to approve a connection, so this part is done by hand once. The deploy script prints the values.

1. Open your agent, then **Tools > Add a tool > New tool > Model Context Protocol**.
2. Server URL: `https://<your app>/mcp`. Authentication: **API key**, type **Header**, name `x-api-key`.
3. Create the connection with the access key and select **Add to agent**.

It offers five read-only tools: `what_stops_if`, `current_incident`, `weak_points`, `list_devices` and `what_does_it_need`.

## How it decides

- It builds one map from Meraki's devices, links, internet lines, VPN and client lists, and finds each gateway server and data source by name and IP address.
- An automation **stops** when no gateway server can reach both the internet and the data source. If another gateway server still can, it is **left without backup**.
- If a server cannot be matched, the answer is **cannot be assessed**, never "safe". You can match it by hand.
- The AI only words the answer. The numbers come from the map.

Limits: it checks whether a path exists, not bandwidth, VLAN or firewall rules. Costs are whatever the inventory says; the sample figures are invented.

## Use your real network

Remove `SIMULATOR_URL` and set these on the web app. Blast Radius only reads; it never changes Cisco equipment.
Running the deploy script again switches back to the simulator.

| Setting | Value |
|---|---|
| `MERAKI_API_KEY` | Read-only dashboard API key. Use a Key Vault reference. |
| `MERAKI_ORG_ID` | Needed if the key sees more than one organization |
| `THOUSANDEYES_TOKEN` | Optional |
| `INVENTORY_FILE` | Path to your automation inventory, e.g. `/home/data/inventory.json` |

There is no automatic export from a real Power Platform tenant yet, so you supply the inventory file.

### Inventory format

```json
{
  "source": "Contoso production",
  "processes": [{ "name": "Invoice to cash", "tier": 1 }],
  "gateways": [{ "id": "g1", "name": "Finance gateway", "members": [{ "machine": "DAL-GW-01", "ip": "10.10.20.10" }] }],
  "connections": [{ "id": "c1", "connector": "SQL Server", "gatewayId": "g1", "server": "DAL-SQL-ERP" }],
  "assets": [{
    "id": "a1", "kind": "flow", "name": "Approve invoices", "process": "Invoice to cash", "state": "Started",
    "owner": { "name": "Priya Shah", "email": "priya.shah@contoso.com" },
    "connectionIds": ["c1"], "runsPerHour": 42, "costPerHour": 3200
  }]
}
```

`ip`, `tier`, `runsPerHour` and `costPerHour` are optional. Leave out `gatewayId` for cloud-only connections.

## Files

| Folder | Contents |
|---|---|
| `simulator/` | The simulated Cisco cloud. Edit `world.mjs` to model your own sites. |
| `app/` | Web app, API and Copilot Studio endpoint. No npm packages. |
| `infra/`, `scripts/`, `connector/` | Azure template, deploy script, Copilot Studio connector |
| `test/` | `npm test` |
