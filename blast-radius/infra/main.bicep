// Blast Radius: one Linux App Service plan with two web apps (the app and the Cisco simulator), and optionally Azure OpenAI.
param location string = resourceGroup().location
@description('App Service plan size. B1 is the smallest that stays awake; F1 is free but sleeps and has daily limits.')
param sku string = 'B1'
param runtime string = 'NODE|22-lts'
@secure()
@minLength(16)
param appKey string
@secure()
@minLength(16)
param simulatorKey string
param deployAi bool = true
param aiModel string = 'gpt-5.4-mini'
param aiModelVersion string = '2026-03-17'
@description('Thousands of tokens per minute')
param aiCapacity int = 30

var suffix = uniqueString(resourceGroup().id)
var appName = 'blast-radius-${suffix}'
var simName = 'blast-radius-sim-${suffix}'
var tags = { app: 'blast-radius' }
var openAiUserRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd')

resource plan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: 'blast-radius-plan-${suffix}'
  location: location
  tags: tags
  kind: 'linux'
  sku: { name: sku }
  properties: { reserved: true }
}

var siteBase = {
  linuxFxVersion: runtime
  alwaysOn: sku != 'F1'
  ftpsState: 'Disabled'
  minTlsVersion: '1.2'
  http20Enabled: true
  healthCheckPath: '/healthz'
}

resource simulator 'Microsoft.Web/sites@2023-12-01' = {
  name: simName
  location: location
  tags: tags
  kind: 'app,linux'
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    siteConfig: union(siteBase, {
      appCommandLine: 'node simulator/server.mjs'
      appSettings: [
        { name: 'SCM_DO_BUILD_DURING_DEPLOYMENT', value: 'false' }
        { name: 'SIM_API_KEY', value: simulatorKey }
      ]
    })
  }
}

resource app 'Microsoft.Web/sites@2023-12-01' = {
  name: appName
  location: location
  tags: tags
  kind: 'app,linux'
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    siteConfig: union(siteBase, {
      appCommandLine: 'node app/server.mjs'
      appSettings: concat([
        { name: 'SCM_DO_BUILD_DURING_DEPLOYMENT', value: 'false' }
        { name: 'APP_KEY', value: appKey }
        { name: 'SIMULATOR_URL', value: 'https://${simulator.properties.defaultHostName}' }
        { name: 'SIM_API_KEY', value: simulatorKey }
        { name: 'DATA_DIR', value: '/home/data' }
      ], deployAi ? [
        { name: 'AZURE_OPENAI_ENDPOINT', value: 'https://${ai!.properties.customSubDomainName}.openai.azure.com' }
        { name: 'AZURE_OPENAI_DEPLOYMENT', value: 'copilot' }
      ] : [])
    })
  }
}

// Basic-auth publishing is off: deployment uses the signed-in Azure account.
resource noBasicAuth 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2023-12-01' = [for (site, i) in ['app', 'sim']: {
  name: '${i == 0 ? app.name : simulator.name}/scm'
  properties: { allow: false }
}]

resource ai 'Microsoft.CognitiveServices/accounts@2024-10-01' = if (deployAi) {
  name: 'blast-radius-ai-${suffix}'
  location: location
  tags: tags
  kind: 'AIServices'
  sku: { name: 'S0' }
  properties: {
    customSubDomainName: 'blast-radius-ai-${suffix}'
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
  }
}

resource model 'Microsoft.CognitiveServices/accounts/deployments@2024-10-01' = if (deployAi) {
  parent: ai
  name: 'copilot'
  sku: { name: 'GlobalStandard', capacity: aiCapacity }
  properties: { model: { format: 'OpenAI', name: aiModel, version: aiModelVersion } }
}

resource aiAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (deployAi) {
  name: guid(resourceGroup().id, appName, 'openai-user')
  scope: ai
  properties: {
    principalId: app.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: openAiUserRole
  }
}

output appName string = app.name
output simulatorName string = simulator.name
output appUrl string = 'https://${app.properties.defaultHostName}'
output simulatorUrl string = 'https://${simulator.properties.defaultHostName}'
