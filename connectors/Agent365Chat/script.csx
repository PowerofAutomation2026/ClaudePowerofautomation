// Agent 365 Chat - custom code (no Copilot Credits).
// AskAgentById:       finds the agent by NAME or ID, reads the agent's own package (declarativeAgent.json) from the Copilot admin catalog,
//                     then asks Microsoft 365 Copilot through the Graph Chat API with that agent's instructions,
//                     knowledge files and web-search setting, and returns the answer text.
// GetAgentDefinition: returns the parsed definition (name, instructions, knowledge, web search, starters).
// StartConversation:  passed through, with the empty JSON body {} Graph requires when the caller sent none.
// Every other operation is passed through unchanged.
// Only Microsoft Graph is called: the Chat API is included with a Microsoft 365 Copilot licence (no credits).
public class Script : ScriptBase
{
    private const string Graph = "https://graph.microsoft.com/beta";

    public override async Task<HttpResponseMessage> ExecuteAsync()
    {
        try
        {
            switch (this.Context.OperationId)
            {
                case "AskAgentById": return await AskAgentById().ConfigureAwait(false);
                case "GetAgentDefinition": return await GetAgentDefinition().ConfigureAwait(false);
                case "StartConversation": return await StartConversation().ConfigureAwait(false);
                default: return await this.Context.SendAsync(this.Context.Request, this.CancellationToken).ConfigureAwait(false);
            }
        }
        catch (ConnectorException ex)
        {
            return Json(ex.Status, new JObject { ["error"] = new JObject { ["code"] = ex.Code, ["message"] = ex.Message } });
        }
        catch (Newtonsoft.Json.JsonException ex)
        {
            return Json(HttpStatusCode.BadGateway, new JObject { ["error"] = new JObject { ["code"] = "UnexpectedResponse", ["message"] = "Could not read a JSON document (a Graph response or the agent package): " + ex.Message } });
        }
        catch (InvalidDataException ex)
        {
            return Json(HttpStatusCode.BadGateway, new JObject { ["error"] = new JObject { ["code"] = "BadAgentPackage", ["message"] = "The agent package is not a readable zip: " + ex.Message } });
        }
    }

    // ---------------- operations ----------------

    private async Task<HttpResponseMessage> StartConversation()
    {
        var req = this.Context.Request;
        var sent = req.Content == null ? "" : await req.Content.ReadAsStringAsync().ConfigureAwait(false);
        if (string.IsNullOrWhiteSpace(sent)) req.Content = CreateJsonContent("{}");
        return await this.Context.SendAsync(req, this.CancellationToken).ConfigureAwait(false);
    }

    private async Task<HttpResponseMessage> GetAgentDefinition()
    {
        var id = QueryValue("agentId");
        if (string.IsNullOrWhiteSpace(id)) throw new ConnectorException(HttpStatusCode.BadRequest, "MissingAgentId", "Agent (name or ID) is required.");
        var def = await LoadDefinition(id).ConfigureAwait(false);
        return Json(HttpStatusCode.OK, def.ToJson());
    }

    private async Task<HttpResponseMessage> AskAgentById()
    {
        JObject input;
        try { input = JObject.Parse(this.Context.Request.Content == null ? "" : await this.Context.Request.Content.ReadAsStringAsync().ConfigureAwait(false)); }
        catch (Newtonsoft.Json.JsonException) { throw new ConnectorException(HttpStatusCode.BadRequest, "BadRequest", "The request body must be a JSON object with agentId and prompt."); }
        string agentId = (string)input["agentId"];
        string prompt = (string)input["prompt"];
        string timeZone = string.IsNullOrWhiteSpace((string)input["timeZone"]) ? "UTC" : (string)input["timeZone"];
        string conversationId = (string)input["conversationId"];
        string extra = (string)input["extraInstructions"];
        bool? webOverride = input["useWebSearch"]?.Type == JTokenType.Boolean ? (bool?)input["useWebSearch"] : null;
        if (string.IsNullOrWhiteSpace(prompt)) throw new ConnectorException(HttpStatusCode.BadRequest, "MissingPrompt", "Prompt is required.");
        if (string.IsNullOrWhiteSpace(agentId)) throw new ConnectorException(HttpStatusCode.BadRequest, "MissingAgentId", "Agent ID is required.");

        var def = await LoadDefinition(agentId).ConfigureAwait(false);

        // 1. conversation
        if (string.IsNullOrWhiteSpace(conversationId))
        {
            var created = await SendJson(HttpMethod.Post, Graph + "/copilot/conversations", new JObject()).ConfigureAwait(false);
            conversationId = (string)created["id"];
        }

        // 2. chat with the agent's definition
        var context = new JArray();
        var header = "You are the agent \"" + def.Name + "\"." + (string.IsNullOrWhiteSpace(def.Description) ? "" : " " + def.Description);
        context.Add(new JObject { ["description"] = "Agent identity", ["text"] = header });
        if (!string.IsNullOrWhiteSpace(def.Instructions))
            context.Add(new JObject { ["description"] = "Agent instructions: follow these when answering.", ["text"] = def.Instructions });
        if (!string.IsNullOrWhiteSpace(extra))
            context.Add(new JObject { ["description"] = "Additional instructions for this request.", ["text"] = extra });

        bool web = webOverride ?? def.WebSearch;
        var resources = new JObject { ["webContext"] = new JObject { ["isWebEnabled"] = web } };
        if (def.Files.Count > 0) resources["files"] = new JArray(def.Files.Take(MaxFiles).Select(u => new JObject { ["uri"] = u }));

        var body = new JObject
        {
            ["message"] = new JObject { ["text"] = prompt },
            ["additionalContext"] = context,
            ["locationHint"] = new JObject { ["timeZone"] = timeZone },
            ["contextualResources"] = resources
        };
        var conv = await SendJson(HttpMethod.Post, Graph + "/copilot/conversations/" + Uri.EscapeDataString(conversationId) + "/chat", body).ConfigureAwait(false);

        // 3. flatten the answer
        var messages = conv["messages"] as JArray ?? new JArray();
        var last = messages.LastOrDefault() as JObject;
        var citations = new JArray();
        foreach (var a in (last?["attributions"] as JArray ?? new JArray()))
        {
            var url = (string)a["seeMoreWebUrl"];
            if (!string.IsNullOrEmpty(url)) citations.Add(new JObject { ["title"] = (string)a["providerDisplayName"], ["url"] = url, ["type"] = (string)a["attributionType"] });
        }
        var result = new JObject
        {
            ["answer"] = (string)last?["text"] ?? "",
            ["conversationId"] = conversationId,
            ["agentId"] = def.PackageId,
            ["agentName"] = def.Name,
            ["webSearchUsed"] = web,
            ["knowledgeFilesUsed"] = new JArray(def.Files.Take(MaxFiles)),
            ["knowledgeNotUsed"] = new JArray(def.Skipped.Concat(def.Files.Skip(MaxFiles).Select(f => f + " (over the file limit)"))),
            ["citations"] = citations,
            ["turnCount"] = conv["turnCount"] ?? 0
        };
        return Json(HttpStatusCode.OK, result);
    }

    // ---------------- agent package ----------------

    private const int MaxFiles = 20;

    private class AgentDefinition
    {
        public string PackageId = "", Name = "", Description = "", Instructions = "";
        public bool WebSearch;
        public List<string> Files = new List<string>();
        public List<string> Skipped = new List<string>();
        public List<string> Capabilities = new List<string>();
        public List<string> Starters = new List<string>();
        public JObject ToJson() => new JObject
        {
            ["agentId"] = PackageId, ["name"] = Name, ["description"] = Description, ["instructions"] = Instructions,
            ["webSearch"] = WebSearch, ["knowledgeFiles"] = new JArray(Files), ["knowledgeNotUsed"] = new JArray(Skipped),
            ["capabilities"] = new JArray(Capabilities), ["conversationStarters"] = new JArray(Starters)
        };
    }

    // Accepts the agent's NAME or ID:
    //  - catalog package ID (P_xxx / T_xxx), or the ID from the Copilot Chat address bar (P_xxx.yyy: the part
    //    before the first '.' is tried if the full ID is not found);
    //  - or its display name, as shown in Copilot Chat / Agent Builder (exact match first, then "contains").
    private async Task<AgentDefinition> LoadDefinition(string nameOrId)
    {
        nameOrId = (nameOrId ?? "").Trim();
        bool looksLikeId = Regex.IsMatch(nameOrId, @"^[A-Za-z]_[^\s]+$");
        byte[] zip = null; string packageId = null;
        if (looksLikeId)
        {
            zip = await TryGetZip(nameOrId).ConfigureAwait(false); packageId = nameOrId;
            if (zip == null && nameOrId.Contains("."))
            {
                packageId = nameOrId.Substring(0, nameOrId.IndexOf('.'));
                zip = await TryGetZip(packageId).ConfigureAwait(false);
            }
        }
        if (zip == null)
        {
            var byName = await FindIdByName(nameOrId).ConfigureAwait(false);
            if (byName != null) { packageId = byName; zip = await TryGetZip(byName).ConfigureAwait(false); }
        }
        if (zip == null)
            throw new ConnectorException(HttpStatusCode.NotFound, "AgentNotFound",
                "No agent named or with ID '" + nameOrId + "'. Pick one from the Agent list, or use 'List agents'. Reading agents needs an AI Administrator or Global Administrator connection.");
        var def = ParsePackage(zip);
        def.PackageId = packageId;
        return def;
    }

    // Looks the name up in the admin catalog: exact display name (case-insensitive) first, then a single "contains" match.
    private async Task<string> FindIdByName(string name)
    {
        if (string.IsNullOrWhiteSpace(name)) return null;
        var all = new List<JObject>();
        string url = Graph + "/copilot/admin/catalog/packages?$select=id,displayName,type,isBlocked";
        for (int page = 0; url != null && page < 20; page++)
        {
            var j = await SendJson(HttpMethod.Get, url, null).ConfigureAwait(false);
            foreach (var v in (j["value"] as JArray ?? new JArray())) all.Add((JObject)v);
            url = (string)j["@odata.nextLink"];
        }
        Func<JObject, string> dn = o => ((string)o["displayName"] ?? "").Trim();
        var exact = all.Where(o => string.Equals(dn(o), name, StringComparison.OrdinalIgnoreCase)).ToList();
        var hits = exact.Count > 0 ? exact : all.Where(o => dn(o).IndexOf(name, StringComparison.OrdinalIgnoreCase) >= 0).ToList();
        if (hits.Count == 0) return null;
        if (hits.Count > 1)
        {
            var unblocked = hits.Where(o => o["isBlocked"]?.Type != JTokenType.Boolean || !(bool)o["isBlocked"]).ToList();
            if (unblocked.Count == 1) return (string)unblocked[0]["id"];
            throw new ConnectorException(HttpStatusCode.Conflict, "AgentNameNotUnique",
                hits.Count + " agents match '" + name + "': " + string.Join("; ", hits.Take(10).Select(o => dn(o) + " = " + (string)o["id"])) + ". Use the ID instead.");
        }
        return (string)hits[0]["id"];
    }

    private async Task<byte[]> TryGetZip(string id)
    {
        var req = NewRequest(HttpMethod.Get, Graph + "/copilot/admin/catalog/packages/" + Uri.EscapeDataString(id) + "/zipFile");
        var resp = await this.Context.SendAsync(req, this.CancellationToken).ConfigureAwait(false);
        if (resp.StatusCode == HttpStatusCode.NotFound || resp.StatusCode == HttpStatusCode.BadRequest) return null;
        if (!resp.IsSuccessStatusCode) throw await GraphError(resp, "Reading the agent package").ConfigureAwait(false);
        return await resp.Content.ReadAsByteArrayAsync().ConfigureAwait(false);
    }

    private static AgentDefinition ParsePackage(byte[] zipBytes)
    {
        using (var ms = new MemoryStream(zipBytes))
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Read))
        {
            Func<string, ZipArchiveEntry> find = name => zip.Entries.FirstOrDefault(e =>
                string.Equals(e.FullName.Replace('\\', '/').TrimStart('/'), name.Replace('\\', '/').TrimStart('/'), StringComparison.OrdinalIgnoreCase))
                ?? zip.Entries.FirstOrDefault(e => string.Equals(e.Name, Path.GetFileName(name), StringComparison.OrdinalIgnoreCase));
            Func<ZipArchiveEntry, string> read = e => { using (var r = new StreamReader(e.Open(), Encoding.UTF8)) return r.ReadToEnd(); };

            // manifest.json -> copilotAgents.declarativeAgents[0].file (fallback: any declarative agent json)
            string daFile = null;
            var manifestEntry = find("manifest.json");
            if (manifestEntry != null)
            {
                var manifest = JObject.Parse(read(manifestEntry));
                daFile = (string)manifest.SelectToken("copilotAgents.declarativeAgents[0].file");
            }
            var daEntry = (daFile != null ? find(daFile) : null)
                ?? zip.Entries.FirstOrDefault(e => e.Name.EndsWith(".json", StringComparison.OrdinalIgnoreCase)
                                                   && e.Name.IndexOf("declarativeAgent", StringComparison.OrdinalIgnoreCase) >= 0);
            if (daEntry == null) throw new ConnectorException(HttpStatusCode.UnprocessableEntity, "NotADeclarativeAgent",
                "The package has no declarative agent (declarativeAgent.json). Only Agent Builder / declarative agents can be used.");

            var da = JObject.Parse(read(daEntry));
            var def = new AgentDefinition
            {
                Name = (string)da["name"] ?? "",
                Description = (string)da["description"] ?? "",
                Instructions = ResolveFileRef((string)da["instructions"] ?? "", find, read)
            };
            foreach (var s in (da["conversation_starters"] as JArray ?? new JArray()))
                if (!string.IsNullOrEmpty((string)s["text"])) def.Starters.Add((string)s["text"]);

            foreach (var cap in (da["capabilities"] as JArray ?? new JArray()))
            {
                string name = (string)cap["name"] ?? "";
                def.Capabilities.Add(name);
                if (name.Equals("WebSearch", StringComparison.OrdinalIgnoreCase)) def.WebSearch = true;
                else if (name.Equals("OneDriveAndSharePoint", StringComparison.OrdinalIgnoreCase))
                {
                    foreach (var item in (cap["items_by_url"] as JArray ?? new JArray()))
                    {
                        var url = (string)item["url"];
                        if (string.IsNullOrWhiteSpace(url)) continue;
                        if (LooksLikeFile(url)) def.Files.Add(url);
                        else def.Skipped.Add(url + " (site or folder: the Chat API takes files only; Copilot still searches it as work data)");
                    }
                    if ((cap["items_by_sharepoint_ids"] as JArray)?.Count > 0)
                        def.Skipped.Add("SharePoint items by ID (" + ((JArray)cap["items_by_sharepoint_ids"]).Count + "): not passed; Copilot still searches them as work data");
                }
                else if (!name.Equals("CodeInterpreter", StringComparison.OrdinalIgnoreCase) && !name.Equals("GraphicArt", StringComparison.OrdinalIgnoreCase))
                    def.Skipped.Add(name + " capability (not available through the Chat API; Copilot uses its normal work-data grounding)");
            }
            if (da["actions"] is JArray acts && acts.Count > 0) def.Skipped.Add(acts.Count + " action(s)/plugin(s): not run by the Chat API");
            return def;
        }
    }

    // Toolkit-style "$[file('instructions.txt')]" references are resolved from the package.
    private static string ResolveFileRef(string value, Func<string, ZipArchiveEntry> find, Func<ZipArchiveEntry, string> read)
    {
        var m = Regex.Match(value ?? "", @"^\s*\$\[file\(\s*'([^']+)'\s*\)\]\s*$");
        if (!m.Success) return value;
        var e = find(m.Groups[1].Value);
        return e != null ? read(e) : value;
    }

    private static bool LooksLikeFile(string url)
    {
        try
        {
            var path = Uri.UnescapeDataString(new Uri(url).AbsolutePath);
            if (path.IndexOf("/Forms/", StringComparison.OrdinalIgnoreCase) >= 0) return false;
            var ext = Path.GetExtension(path).ToLowerInvariant();
            return ext.Length > 1 && ext.Length <= 6 && ext != ".aspx";
        }
        catch { return false; }
    }

    // ---------------- helpers ----------------

    private HttpRequestMessage NewRequest(HttpMethod method, string url)
    {
        var req = new HttpRequestMessage(method, url);
        req.Headers.Authorization = this.Context.Request.Headers.Authorization;   // the connection's delegated token
        return req;
    }

    private async Task<JObject> SendJson(HttpMethod method, string url, JObject body)
    {
        var req = NewRequest(method, url);
        if (body != null) req.Content = CreateJsonContent(body.ToString(Newtonsoft.Json.Formatting.None));
        var resp = await this.Context.SendAsync(req, this.CancellationToken).ConfigureAwait(false);
        if (!resp.IsSuccessStatusCode) throw await GraphError(resp, method + " " + new Uri(url).AbsolutePath).ConfigureAwait(false);
        var text = await resp.Content.ReadAsStringAsync().ConfigureAwait(false);
        return string.IsNullOrWhiteSpace(text) ? new JObject() : JObject.Parse(text);
    }

    private static async Task<ConnectorException> GraphError(HttpResponseMessage resp, string what)
    {
        string text = resp.Content == null ? "" : await resp.Content.ReadAsStringAsync().ConfigureAwait(false);
        string code = "GraphError", msg = text;
        try { var j = JObject.Parse(text); code = (string)j.SelectToken("error.code") ?? code; msg = (string)j.SelectToken("error.message") ?? text; } catch { }
        if (resp.StatusCode == HttpStatusCode.Forbidden && what.StartsWith("Reading"))
            msg += " (reading agent packages needs an AI Administrator or Global Administrator connection)";
        return new ConnectorException(resp.StatusCode, code, what + " failed: " + msg);
    }

    private string QueryValue(string name)
    {
        var q = this.Context.Request.RequestUri.Query.TrimStart('?').Split('&');
        foreach (var p in q)
        {
            var kv = p.Split(new[] { '=' }, 2);
            if (kv.Length == 2 && kv[0] == name) return Uri.UnescapeDataString(kv[1].Replace('+', ' '));
        }
        return null;
    }

    private static HttpResponseMessage Json(HttpStatusCode status, JObject body)
    {
        return new HttpResponseMessage(status) { Content = CreateJsonContent(body.ToString(Newtonsoft.Json.Formatting.None)) };
    }

    private class ConnectorException : Exception
    {
        public HttpStatusCode Status; public string Code;
        public ConnectorException(HttpStatusCode status, string code, string message) : base(message) { Status = status; Code = code; }
    }
}
