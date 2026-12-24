// The simulated company. Everything the simulator serves is derived from this file, so edit it to model your own estate.
export const ORG = { id: '549236', name: 'Contoso (simulated)' }

const net = (id, name, timeZone, productTypes = ['appliance', 'switch', 'wireless']) => ({ id, name, timeZone, productTypes })
export const NETWORKS = [
  net('N_1001', 'Dallas HQ', 'America/Chicago'),
  net('N_1002', 'Chicago Data Center', 'America/Chicago', ['appliance', 'switch']),
  net('N_1003', 'Phoenix Warehouse', 'America/Phoenix'),
  net('N_1004', 'Miami Branch', 'America/New_York'),
]

const TYPE = { MX: 'appliance', MS: 'switch', MR: 'wireless' }
let mac = 0
const dev = (networkId, serial, name, model, users = 0, wans) => {
  mac++
  return {
    networkId, serial, name, model, users, wans,
    productType: TYPE[model.slice(0, 2)],
    mac: `e4:55:a8:00:${(mac >> 8).toString(16).padStart(2, '0')}:${(mac & 255).toString(16).padStart(2, '0')}`,
    lanIp: `10.${networkId.slice(-1)}0.0.${mac}`,
  }
}
export const DEVICES = [
  dev('N_1001', 'Q2DA-MX01-0001', 'DAL-MX-01', 'MX250', 0, ['AT&T', 'Lumen']),
  dev('N_1001', 'Q2DA-CR01-0001', 'DAL-CORE-01', 'MS425-32'),
  dev('N_1001', 'Q2DA-CR02-0002', 'DAL-CORE-02', 'MS425-32'),
  dev('N_1001', 'Q2DA-SV01-0001', 'DAL-SW-SRV-01', 'MS350-48'),
  dev('N_1001', 'Q2DA-FL01-0001', 'DAL-SW-FL1', 'MS225-48FP', 38),
  dev('N_1001', 'Q2DA-FL02-0002', 'DAL-SW-FL2', 'MS225-48FP', 33),
  dev('N_1001', 'Q2DA-AP01-0001', 'DAL-AP-FL1-A', 'MR57', 46),
  dev('N_1001', 'Q2DA-AP02-0002', 'DAL-AP-FL1-B', 'MR57', 41),
  dev('N_1001', 'Q2DA-AP03-0003', 'DAL-AP-FL2-A', 'MR57', 52),
  dev('N_1002', 'Q2CH-MX01-0001', 'CHI-MX-01', 'MX450', 0, ['Lumen', 'Zayo']),
  dev('N_1002', 'Q2CH-MX02-0002', 'CHI-MX-02', 'MX450', 0, ['Lumen', 'Zayo']),
  dev('N_1002', 'Q2CH-CR01-0001', 'CHI-CORE-01', 'MS425-32'),
  dev('N_1002', 'Q2CH-CR02-0002', 'CHI-CORE-02', 'MS425-32'),
  dev('N_1002', 'Q2CH-SV01-0001', 'CHI-SW-SRV-01', 'MS350-48'),
  dev('N_1002', 'Q2CH-SV02-0002', 'CHI-SW-SRV-02', 'MS350-48'),
  dev('N_1003', 'Q2PH-MX01-0001', 'PHX-MX-01', 'MX85', 0, ['Cox']),
  dev('N_1003', 'Q2PH-SW01-0001', 'PHX-SW-01', 'MS250-48', 6),
  dev('N_1003', 'Q2PH-SW02-0002', 'PHX-SW-02', 'MS225-24P', 11),
  dev('N_1003', 'Q2PH-AP01-0001', 'PHX-AP-DOCK', 'MR86', 24),
  dev('N_1003', 'Q2PH-AP02-0002', 'PHX-AP-AISLE', 'MR86', 31),
  dev('N_1004', 'Q2MI-MX01-0001', 'MIA-MX-01', 'MX68', 0, ['Comcast']),
  dev('N_1004', 'Q2MI-SW01-0001', 'MIA-SW-01', 'MS120-24P', 9),
  dev('N_1004', 'Q2MI-AP01-0001', 'MIA-AP-01', 'MR46', 22),
]

export const LINKS = [
  ['DAL-MX-01', 'DAL-CORE-01'], ['DAL-MX-01', 'DAL-CORE-02'], ['DAL-CORE-01', 'DAL-CORE-02'],
  ['DAL-CORE-01', 'DAL-SW-SRV-01'], ['DAL-CORE-02', 'DAL-SW-SRV-01'],
  ['DAL-CORE-01', 'DAL-SW-FL1'], ['DAL-CORE-02', 'DAL-SW-FL1'],
  ['DAL-CORE-02', 'DAL-SW-FL2'],
  ['DAL-SW-FL1', 'DAL-AP-FL1-A'], ['DAL-SW-FL1', 'DAL-AP-FL1-B'], ['DAL-SW-FL2', 'DAL-AP-FL2-A'],
  ['CHI-MX-01', 'CHI-CORE-01'], ['CHI-MX-01', 'CHI-CORE-02'], ['CHI-MX-02', 'CHI-CORE-01'], ['CHI-MX-02', 'CHI-CORE-02'],
  ['CHI-CORE-01', 'CHI-CORE-02'],
  ['CHI-CORE-01', 'CHI-SW-SRV-01'], ['CHI-CORE-02', 'CHI-SW-SRV-01'], ['CHI-CORE-01', 'CHI-SW-SRV-02'], ['CHI-CORE-02', 'CHI-SW-SRV-02'],
  ['PHX-MX-01', 'PHX-SW-01'], ['PHX-SW-01', 'PHX-SW-02'], ['PHX-SW-01', 'PHX-AP-DOCK'], ['PHX-SW-02', 'PHX-AP-AISLE'],
  ['MIA-MX-01', 'MIA-SW-01'], ['MIA-SW-01', 'MIA-AP-01'],
]

// Servers, as the network sees them (Meraki "clients"). LEGAL-VM-07 shows up under its hypervisor name: a deliberate mapping gap.
export const SERVERS = [
  { name: 'DAL-GW-01', ip: '10.10.20.10', on: 'DAL-SW-SRV-01', port: '1' },
  { name: 'DAL-SQL-ERP', ip: '10.10.20.11', on: 'DAL-SW-SRV-01', port: '2' },
  { name: 'DAL-FS-01', ip: '10.10.20.12', on: 'DAL-SW-SRV-01', port: '3' },
  { name: 'CHI-GW-01', ip: '10.20.20.10', on: 'CHI-SW-SRV-01', port: '1' },
  { name: 'CHI-GW-02', ip: '10.20.20.11', on: 'CHI-SW-SRV-02', port: '1' },
  { name: 'CHI-SAP-01', ip: '10.20.20.20', on: 'CHI-SW-SRV-02', port: '2' },
  { name: 'CHI-SQL-DW', ip: '10.20.20.21', on: 'CHI-SW-SRV-01', port: '2' },
  { name: 'CHI-ORA-HR', ip: '10.20.20.22', on: 'CHI-SW-SRV-01', port: '3' },
  { name: 'PHX-GW-01', ip: '10.30.20.10', on: 'PHX-SW-01', port: '1' },
  { name: 'PHX-WMS-01', ip: '10.30.20.11', on: 'PHX-SW-01', port: '2' },
  { name: 'VMware-9f2c41', ip: '10.10.32.77', on: 'DAL-SW-FL2', port: '44' },
]

// ThousandEyes agent-to-server tests
export const TE_TESTS = [
  { testId: '7001', testName: 'Chicago DC > ERP SQL (Dallas)', from: 'CHI-GW-01', to: 'DAL-SQL-ERP', port: 1433 },
  { testId: '7002', testName: 'Dallas HQ > SAP (Chicago)', from: 'DAL-GW-01', to: 'CHI-SAP-01', port: 3300 },
  { testId: '7003', testName: 'Chicago DC > WMS (Phoenix)', from: 'CHI-GW-02', to: 'PHX-WMS-01', port: 1433 },
  { testId: '7004', testName: 'Dallas HQ > HR database (Chicago)', from: 'DAL-GW-01', to: 'CHI-ORA-HR', port: 1521 },
]

// ---- Power Platform side (format documented in README.md, "Inventory format") ----
const people = {
  priya: { name: 'Priya Shah', email: 'priya.shah@contoso.com' },
  alex: { name: 'Alex Morgan', email: 'alex.morgan@contoso.com' },
  sam: { name: 'Sam Ortega', email: 'sam.ortega@contoso.com' },
  jordan: { name: 'Jordan Lee', email: 'jordan.lee@contoso.com' },
  mei: { name: 'Mei Tanaka', email: 'mei.tanaka@contoso.com' },
}
const asset = (id, kind, name, process, owner, connectionIds, runsPerHour, costPerHour, state = 'Started') =>
  ({ id, kind, name, process, owner: people[owner], environment: 'Production', state, connectionIds, runsPerHour, costPerHour })

export const INVENTORY = {
  source: 'Simulated Power Platform tenant',
  processes: [
    { name: 'Invoice to cash', tier: 1 }, { name: 'Warehouse fulfilment', tier: 1 }, { name: 'Financial close', tier: 1 },
    { name: 'Customer service', tier: 2 }, { name: 'Hire to retire', tier: 2 }, { name: 'Legal and compliance', tier: 3 },
  ],
  gateways: [
    { id: 'gw-dal', name: 'Finance gateway (Dallas)', members: [{ machine: 'DAL-GW-01', ip: '10.10.20.10' }] },
    { id: 'gw-chi', name: 'Data center gateway (HA)', members: [{ machine: 'CHI-GW-01', ip: '10.20.20.10' }, { machine: 'CHI-GW-02', ip: '10.20.20.11' }] },
    { id: 'gw-phx', name: 'Warehouse gateway', members: [{ machine: 'PHX-GW-01.contoso.local' }] },
    { id: 'gw-leg', name: 'Legal gateway', members: [{ machine: 'LEGAL-VM-07' }] },
  ],
  connections: [
    { id: 'c-erp', connector: 'SQL Server', gatewayId: 'gw-dal', server: 'DAL-SQL-ERP' },
    { id: 'c-erp-chi', connector: 'SQL Server', gatewayId: 'gw-chi', server: 'DAL-SQL-ERP' },
    { id: 'c-fs', connector: 'File System', gatewayId: 'gw-chi', server: 'DAL-FS-01' },
    { id: 'c-sap', connector: 'SAP ERP', gatewayId: 'gw-chi', server: 'CHI-SAP-01' },
    { id: 'c-dw', connector: 'SQL Server', gatewayId: 'gw-chi', server: 'CHI-SQL-DW' },
    { id: 'c-hr', connector: 'Oracle Database', gatewayId: 'gw-chi', server: 'CHI-ORA-HR' },
    { id: 'c-wms', connector: 'SQL Server', gatewayId: 'gw-phx', server: '10.30.20.11' },
    { id: 'c-leg', connector: 'File System', gatewayId: 'gw-leg', server: 'DAL-FS-01' },
    { id: 'c-spo', connector: 'SharePoint' }, { id: 'c-teams', connector: 'Microsoft Teams' }, { id: 'c-dv', connector: 'Dataverse' },
  ],
  assets: [
    asset('a01', 'flow', 'Approve invoices', 'Invoice to cash', 'priya', ['c-erp', 'c-teams'], 42, 3200),
    asset('a02', 'flow', 'Post payments to SAP', 'Invoice to cash', 'priya', ['c-sap'], 18, 5400),
    asset('a03', 'app', 'Expense Tracker', 'Invoice to cash', 'alex', ['c-erp', 'c-spo'], 60, 900),
    asset('a04', 'flow', 'Credit check on new order', 'Invoice to cash', 'alex', ['c-erp-chi'], 25, 2600),
    asset('a05', 'flow', 'Release pick lists', 'Warehouse fulfilment', 'sam', ['c-wms'], 90, 7800),
    asset('a06', 'app', 'Inventory Scanner', 'Warehouse fulfilment', 'sam', ['c-wms'], 210, 4100),
    asset('a07', 'flow', 'Sync stock to ERP', 'Warehouse fulfilment', 'sam', ['c-wms', 'c-erp'], 12, 1900),
    asset('a08', 'flow', 'Carrier booking', 'Warehouse fulfilment', 'sam', ['c-dv'], 30, 1500),
    asset('a09', 'flow', 'Nightly ledger load', 'Financial close', 'mei', ['c-dw'], 1, 2200),
    asset('a10', 'flow', 'Consolidation export', 'Financial close', 'mei', ['c-dw', 'c-fs'], 2, 1800),
    asset('a11', 'agent', 'Finance Copilot', 'Financial close', 'mei', ['c-dw'], 35, 600),
    asset('a12', 'agent', 'Order Status Copilot', 'Customer service', 'jordan', ['c-erp', 'c-dv'], 75, 1400),
    asset('a13', 'flow', 'Notify on new lead', 'Customer service', 'jordan', ['c-teams', 'c-dv'], 20, 300),
    asset('a14', 'app', 'Service Desk', 'Customer service', 'jordan', ['c-dv'], 80, 1100),
    asset('a15', 'flow', 'New hire provisioning', 'Hire to retire', 'alex', ['c-hr', 'c-teams'], 3, 500),
    asset('a16', 'app', 'Leave Requests', 'Hire to retire', 'alex', ['c-spo'], 14, 150),
    asset('a17', 'flow', 'Payroll extract', 'Hire to retire', 'mei', ['c-hr'], 1, 900),
    asset('a18', 'flow', 'Contract archive sync', 'Legal and compliance', 'jordan', ['c-leg'], 4, 250),
    asset('a19', 'flow', 'Legacy tax export', 'Financial close', 'mei', ['c-erp'], 0, 0, 'Stopped'),
  ],
}
