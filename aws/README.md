# Amazon Bedrock agents in Blast Map (optional)

Blast Map runs in the browser and must not hold AWS keys. This small, **read-only** AWS stack answers one question: which Bedrock agents belong to this email address?
It covers Amazon Bedrock Agents and Bedrock AgentCore runtimes. It cannot run, change or stop an agent.

1. **Tag your agents** in AWS: key `owner`, value = the owner's work email. Agents without the tag are only counted.
2. AWS console → CloudFormation → Create stack → upload `template.yaml`. Set the regions. Allow it to create an IAM role.
3. In the stack's **Outputs**, copy `Host` into `bedrock-agents.swagger.json` (`"host"`). In API Gateway → API keys, open the key with the id in `ApiKeyId` and copy its value.
4. Create the custom connector in the environment of the app:
   ```powershell
   pac connector create --api-definition-file aws/bedrock-agents.swagger.json --api-properties-file aws/apiProperties.json
   ```
5. In Power Apps → Custom connectors → *Bedrock Agents* → create a connection with the API key. Run the deploy script again.

Anyone with the key can list agent names by owner, so treat it as a secret. Delete the stack to remove everything.
If a region cannot be read, the scan notes in Blast Map say so. Contain a Bedrock agent in the AWS console.
