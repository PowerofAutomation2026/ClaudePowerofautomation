// Agent 365 Chat - custom code (no Copilot Credits).
// AskAgentById:       finds the agent by NAME or ID, reads its definition, then asks Microsoft 365 Copilot through the
//                     Graph Chat API with that agent's instructions, knowledge files and web-search setting, and
//                     returns the answer text.
//                     The definition comes from ONE of two places:
//                       - siteUrl given  -> the "Agent library" SharePoint list on that site (one Graph call; needs only
//                                           a Microsoft 365 Copilot licence and read access to the list);
//                       - siteUrl empty  -> the agent's own package in the Copilot admin catalog (needs an Agent 365
//                                           licence and an AI / Global Administrator connection).
// GetAgentDefinition: returns the definition (name, instructions, knowledge, web search, starters) from the same source.
// ListLibraryAgents:  the agents in the Agent library list (fills the Agent drop-down).
// StartConversation:  passed through, with the empty JSON body {} Graph requires when the caller sent none.
// Every other operation is passed through unchanged.
// Only Microsoft Graph is called: the Chat API is included with a Microsoft 365 Copilot licence (no credits).
public class Script : ScriptBase
{
    private const string Graph = "https://graph.microsoft.com/beta";
    private const string GraphV1 = "https://graph.microsoft.com/v1.0";   // SharePoint sites and lists
    private const string DefaultListName = "Agent Library";

    public override async Task<HttpResponseMessage> ExecuteAsync()
    {
        try
        {
            switch (this.Context.OperationId)
            {
                case "AskAgentById": return await AskAgentById().ConfigureAwait(false);
                case "GetAgentDefinition": return await GetAgentDefinition().ConfigureAwait(false);
                case "ListLibraryAgents": return await ListLibraryAgents().ConfigureAwait(false);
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
        var def = await LoadAgent(id, QueryValue("siteUrl"), QueryValue("listName")).ConfigureAwait(false);
        return Json(HttpStatusCode.OK, def.ToJson());
    }

    private async Task<HttpResponseMessage> ListLibraryAgents()
    {
        var value = new JArray();
        var siteUrl = QueryValue("siteUrl");
        if (!string.IsNullOrWhiteSpace(siteUrl))   // no site yet (the drop-down before the Site URL is filled in): an empty list
        {
            foreach (var f in await ReadLibrary(siteUrl, QueryValue("listName")).ConfigureAwait(false))
            {
                string title = Field(f, "Title"), aid = Field(f, "AgentId");
                if (title.Length == 0 && aid.Length == 0) continue;
                value.Add(new JObject { ["id"] = aid.Length > 0 ? aid : title, ["name"] = title.Length > 0 ? title : aid, ["description"] = Field(f, "Description") });
            }
        }
        return Json(HttpStatusCode.OK, new JObject { ["value"] = value });
    }

    private async Task<HttpResponseMessage> AskAgentById()
    {
        JObject input;
        try { input = JObject.Parse(this.Context.Request.Content == null ? "" : await this.Context.Request.Content.ReadAsStringAsync().ConfigureAwait(false)); }
        catch (Newtonsoft.Json.JsonException) { throw new ConnectorException(HttpStatusCode.BadRequest, "BadRequest", "The request body must be a JSON object with agentId and prompt."); }
        string siteUrl = (string)input["siteUrl"];
        string listName = (string)input["listName"];
        string agentId = (string)input["agentId"];
        string prompt = (string)input["prompt"];
        string timeZone = string.IsNullOrWhiteSpace((string)input["timeZone"]) ? "UTC" : (string)input["timeZone"];
        string conversationId = (string)input["conversationId"];
        string extra = (string)input["extraInstructions"];
        bool? webOverride = input["useWebSearch"]?.Type == JTokenType.Boolean ? (bool?)input["useWebSearch"] : null;
        if (string.IsNullOrWhiteSpace(prompt)) throw new ConnectorException(HttpStatusCode.BadRequest, "MissingPrompt", "Prompt is required.");
        if (string.IsNullOrWhiteSpace(agentId)) throw new ConnectorException(HttpStatusCode.BadRequest, "MissingAgentId", "Agent ID is required.");

        var def = await LoadAgent(agentId, siteUrl, listName).ConfigureAwait(false);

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
            ["source"] = def.Source,
            ["webSearchUsed"] = web,
            ["knowledgeFilesUsed"] = new JArray(def.Files.Take(MaxFiles)),
            ["knowledgeNotUsed"] = new JArray(def.Skipped.Concat(def.Files.Skip(MaxFiles).Select(f => f + " (over the file limit)"))),
            ["citations"] = citations,
            ["turnCount"] = conv["turnCount"] ?? 0
        };
        return Json(HttpStatusCode.OK, result);
    }

    private const int MaxFiles = 20;

    private class AgentDefinition
    {
        public string PackageId = "", Name = "", Description = "", Instructions = "", Source = "catalog";
        public bool WebSearch;
        public List<string> Files = new List<string>();
        public List<string> Skipped = new List<string>();
        public List<string> Capabilities = new List<string>();
        public List<string> Starters = new List<string>();
        public JObject ToJson() => new JObject
        {
            ["agentId"] = PackageId, ["name"] = Name, ["description"] = Description, ["instructions"] = Instructions, ["source"] = Source,
            ["webSearch"] = WebSearch, ["knowledgeFiles"] = new JArray(Files), ["knowledgeNotUsed"] = new JArray(Skipped),
            ["capabilities"] = new JArray(Capabilities), ["conversationStarters"] = new JArray(Starters)
        };
    }

    // Site URL given -> the Agent library list only (no catalog call). Otherwise the admin catalog; when the tenant has no
    // Agent 365 licence (or the connection is not an admin) the catalog answers 403, and the error says what to do instead.
    private async Task<AgentDefinition> LoadAgent(string nameOrId, string siteUrl, string listName)
    {
        if (!string.IsNullOrWhiteSpace(siteUrl)) return await LoadFromLibrary(nameOrId, siteUrl, listName).ConfigureAwait(false);
        try { return await LoadDefinition(nameOrId).ConfigureAwait(false); }
        catch (ConnectorException ex) when (ex.Status == HttpStatusCode.Forbidden)
        {
            throw new ConnectorException(HttpStatusCode.Forbidden, "AgentCatalogNotAvailable",
                "The Copilot admin catalog refused to return the agent. It needs an Agent 365 licence for the tenant AND an AI Administrator or Global Administrator connection. "
                + "Without them, fill in 'Agent library site URL' (and 'Agent library list name', default '" + DefaultListName + "') so the agent is read from your SharePoint Agent library list instead - "
                + "that needs only a Microsoft 365 Copilot licence. Graph said: " + ex.Message);
        }
    }

    // ---------------- Agent library (SharePoint list) ----------------
    // Columns (internal names): Title = agent name, AgentId, Instructions, KnowledgeUrls (one file URL per line), WebSearch, Description.

    private async Task<AgentDefinition> LoadFromLibrary(string nameOrId, string siteUrl, string listName)
    {
        nameOrId = (nameOrId ?? "").Trim();
        var rows = await ReadLibrary(siteUrl, listName).ConfigureAwait(false);
        var row = MatchRow(rows, nameOrId, string.IsNullOrWhiteSpace(listName) ? DefaultListName : listName.Trim());
        var def = new AgentDefinition { Source = "library", Name = Field(row, "Title"), Description = Field(row, "Description"), Instructions = PlainText(Field(row, "Instructions")) };
        def.PackageId = Field(row, "AgentId").Length > 0 ? Field(row, "AgentId") : def.Name;
        var ws = FieldToken(row, "WebSearch");
        def.WebSearch = ws != null && (ws.Type == JTokenType.Boolean ? (bool)ws : Regex.IsMatch(ws.ToString().Trim(), "^(yes|true|1)$", RegexOptions.IgnoreCase));
        if (def.WebSearch) def.Capabilities.Add("WebSearch");

        var urls = PlainText(Field(row, "KnowledgeUrls")).Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)
            .Select(u => u.Trim().Trim(',', ';').Trim()).Where(u => u.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (urls.Count > 0) def.Capabilities.Add("OneDriveAndSharePoint");
        // "Copy link" sharing links (https://tenant.sharepoint.com/:w:/s/...) are turned into the file's real URL, all at once.
        var resolving = urls.Select((u, i) => IsSharingLink(u) && i < MaxFiles ? ResolveSharingLink(u) : Task.FromResult<string>(null)).ToList();
        await Task.WhenAll(resolving).ConfigureAwait(false);
        for (int i = 0; i < urls.Count; i++)
        {
            string u = urls[i], real = resolving[i].Result;
            if (real != null) def.Files.Add(real);
            else if (IsSharingLink(u)) def.Skipped.Add(u + " (link that could not be opened as a file: use the file's direct URL, e.g. https://contoso.sharepoint.com/sites/HR/Shared%20Documents/Policy.docx)");
            else if (LooksLikeFile(u)) def.Files.Add(u);
            else def.Skipped.Add(u + " (not a file URL: the Chat API takes files only; Copilot still searches sites and folders as work data)");
        }
        return def;
    }

    // AgentId (exact, then the part before the first '.'), then Title (exact, any case), then a single "contains" match.
    private static JObject MatchRow(List<JObject> rows, string nameOrId, string listName)
    {
        Func<string, string, bool> eq = (a, b) => a.Length > 0 && string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
        var hits = rows.Where(r => eq(Field(r, "AgentId"), nameOrId)).ToList();
        if (hits.Count == 0 && nameOrId.Contains("."))
        {
            var shortId = nameOrId.Substring(0, nameOrId.IndexOf('.'));
            hits = rows.Where(r => eq(Field(r, "AgentId"), shortId) || eq(Field(r, "AgentId").Split('.')[0], shortId)).ToList();
        }
        if (hits.Count == 0) hits = rows.Where(r => eq(Field(r, "Title"), nameOrId)).ToList();
        if (hits.Count == 0 && nameOrId.Length > 0) hits = rows.Where(r => Field(r, "Title").IndexOf(nameOrId, StringComparison.OrdinalIgnoreCase) >= 0).ToList();
        if (hits.Count == 1) return hits[0];
        if (hits.Count == 0)
            throw new ConnectorException(HttpStatusCode.NotFound, "AgentNotFound",
                "No agent named or with ID '" + nameOrId + "' in the list '" + listName + "' (" + rows.Count + " row(s)" + (rows.Count == 0 ? "" : ": " + string.Join("; ", rows.Take(15).Select(r => Field(r, "Title")))) + "). Add a row whose Title is the agent's name.");
        throw new ConnectorException(HttpStatusCode.Conflict, "AgentNameNotUnique",
            hits.Count + " rows in '" + listName + "' match '" + nameOrId + "': " + string.Join("; ", hits.Take(10).Select(r => Field(r, "Title") + (Field(r, "AgentId").Length > 0 ? " = " + Field(r, "AgentId") : ""))) + ". Use the full name or the Agent ID.");
    }

    // Every row of the list, as its "fields" object. Normally ONE Graph call (site and list addressed by URL path and title).
    private async Task<List<JObject>> ReadLibrary(string siteUrl, string listName)
    {
        listName = string.IsNullOrWhiteSpace(listName) ? DefaultListName : listName.Trim();
        Uri site;
        if (!Uri.TryCreate((siteUrl ?? "").Trim(), UriKind.Absolute, out site) || site.Scheme != "https")
            throw new ConnectorException(HttpStatusCode.BadRequest, "BadSiteUrl", "Agent library site URL must look like https://contoso.sharepoint.com/sites/AI (the SharePoint site that holds the list).");
        // A pasted list / page URL is cut back to the site: https://host/sites/AI/Lists/Agent%20Library/AllItems.aspx -> /sites/AI
        string path = Uri.UnescapeDataString(site.AbsolutePath);
        foreach (var marker in new[] { "/Lists/", "/_layouts/", "/SitePages/", "/Shared Documents", "/Forms/" })
        {
            int at = path.IndexOf(marker, StringComparison.OrdinalIgnoreCase);
            if (at >= 0) path = path.Substring(0, at);
        }
        path = path.Trim('/');
        string sitePart = GraphV1 + "/sites/" + site.Host + (path.Length == 0 ? "" : ":/" + string.Join("/", path.Split('/').Select(Uri.EscapeDataString)));
        const string query = "/items?$expand=fields&$top=200";
        string url = sitePart + (path.Length == 0 ? "" : ":") + "/lists/" + Uri.EscapeDataString(listName) + query;

        var rows = new List<JObject>();
        string listUrl = null;
        for (int page = 0; url != null && page < 10; page++)
        {
            var resp = await this.Context.SendAsync(NewRequest(HttpMethod.Get, url), this.CancellationToken).ConfigureAwait(false);
            if (page == 0 && (resp.StatusCode == HttpStatusCode.NotFound || resp.StatusCode == HttpStatusCode.BadRequest))
            {
                // Not found in one go: find out whether it is the site or the list, and try the list by its ID.
                var listId = await FindListId(sitePart, site.Host + (path.Length == 0 ? "" : "/" + path), listName).ConfigureAwait(false);
                url = listId + query;
                resp = await this.Context.SendAsync(NewRequest(HttpMethod.Get, url), this.CancellationToken).ConfigureAwait(false);
            }
            if (resp.StatusCode == HttpStatusCode.Forbidden || resp.StatusCode == HttpStatusCode.Unauthorized)
                throw new ConnectorException(HttpStatusCode.Forbidden, "AgentLibraryAccessDenied",
                    "The signed-in user of this connection cannot read the Agent library list on " + site.Host + "/" + path + ". Give that user (at least) Read access to the site or the list.");
            if (!resp.IsSuccessStatusCode) throw await GraphError(resp, "Reading the Agent library list").ConfigureAwait(false);
            if (page == 0) listUrl = url.Substring(0, url.IndexOf("/items?", StringComparison.Ordinal));
            var j = JObject.Parse(await resp.Content.ReadAsStringAsync().ConfigureAwait(false));
            foreach (var v in (j["value"] as JArray ?? new JArray()))
                if (v["fields"] is JObject f) rows.Add(f);
            url = (string)j["@odata.nextLink"];
        }
        // A list made with "New > List > From CSV / Excel" names its columns field_1, field_2...: map them back by display name.
        if (rows.Any(r => r.Properties().Any(p => Regex.IsMatch(p.Name, @"^field_\d+$"))))
        {
            var cols = await SendJson(HttpMethod.Get, listUrl + "/columns?$select=name,displayName&$top=200", null).ConfigureAwait(false);
            foreach (var c in (cols["value"] as JArray ?? new JArray()))
            {
                string name = (string)c["name"] ?? "", shown = ((string)c["displayName"] ?? "").Replace(" ", "");
                if (shown.Length == 0 || !Regex.IsMatch(name, @"^field_\d+$")) continue;
                foreach (var r in rows)
                    if (r[name] != null && FieldToken(r, shown) == null) r[shown] = r[name];
            }
        }
        return rows;
    }

    // Slow path, only after the one-call read failed. Returns ".../sites/{id}/lists/{id}" or throws a clear 404.
    private async Task<string> FindListId(string sitePart, string siteLabel, string listName)
    {
        var resp = await this.Context.SendAsync(NewRequest(HttpMethod.Get, sitePart + "?$select=id"), this.CancellationToken).ConfigureAwait(false);
        if (resp.StatusCode == HttpStatusCode.NotFound || resp.StatusCode == HttpStatusCode.BadRequest)
            throw new ConnectorException(HttpStatusCode.NotFound, "SiteNotFound",
                "No SharePoint site at https://" + siteLabel + ". Use the site's address up to the site name, e.g. https://contoso.sharepoint.com/sites/AI.");
        if (!resp.IsSuccessStatusCode) throw await GraphError(resp, "Opening the SharePoint site").ConfigureAwait(false);
        string siteId = (string)JObject.Parse(await resp.Content.ReadAsStringAsync().ConfigureAwait(false))["id"];
        var lists = await SendJson(HttpMethod.Get, GraphV1 + "/sites/" + siteId + "/lists?$select=id,name,displayName&$top=200", null).ConfigureAwait(false);
        var all = (lists["value"] as JArray ?? new JArray()).OfType<JObject>().ToList();
        var hit = all.FirstOrDefault(l => string.Equals(((string)l["displayName"] ?? "").Trim(), listName, StringComparison.OrdinalIgnoreCase))
               ?? all.FirstOrDefault(l => string.Equals(((string)l["name"] ?? "").Trim(), listName, StringComparison.OrdinalIgnoreCase));
        if (hit == null)
            throw new ConnectorException(HttpStatusCode.NotFound, "AgentLibraryListNotFound",
                "The site https://" + siteLabel + " has no list named '" + listName + "'. Lists there: " + string.Join("; ", all.Take(20).Select(l => (string)l["displayName"]))
                + ". Create the list (columns Title, AgentId, Instructions, KnowledgeUrls, WebSearch, Description) or correct 'Agent library list name'.");
        return GraphV1 + "/sites/" + siteId + "/lists/" + (string)hit["id"];
    }

    private static bool IsSharingLink(string url)
    {
        Uri u;
        return Uri.TryCreate(url, UriKind.Absolute, out u) && (u.AbsolutePath.StartsWith("/:", StringComparison.Ordinal) || u.Host.EndsWith("1drv.ms", StringComparison.OrdinalIgnoreCase)
            || u.AbsolutePath.IndexOf("/_layouts/15/Doc.aspx", StringComparison.OrdinalIgnoreCase) >= 0);   // "Copy link" links and the address of a file open in the browser
    }

    // Sharing link -> the file's own URL (Graph /shares). Null when it cannot be opened or is not a file.
    private async Task<string> ResolveSharingLink(string url)
    {
        try
        {
            string token = "u!" + Convert.ToBase64String(Encoding.UTF8.GetBytes(url)).TrimEnd('=').Replace('/', '_').Replace('+', '-');
            var resp = await this.Context.SendAsync(NewRequest(HttpMethod.Get, GraphV1 + "/shares/" + token + "/driveItem?$select=webUrl,file"), this.CancellationToken).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode) return null;
            var j = JObject.Parse(await resp.Content.ReadAsStringAsync().ConfigureAwait(false));
            string web = (string)j["webUrl"];
            return j["file"] != null && !string.IsNullOrWhiteSpace(web) ? web : null;
        }
        catch (Exception) { return null; }
    }

    // Column values are read by internal name, forgiving case and the "_x0020_" SharePoint puts in for a space ("Agent ID").
    private static JToken FieldToken(JObject fields, string name)
    {
        JToken t;
        if (fields.TryGetValue(name, StringComparison.OrdinalIgnoreCase, out t)) return t.Type == JTokenType.Null ? null : t;
        foreach (var p in fields.Properties())
            if (string.Equals(p.Name.Replace("_x0020_", "").Replace("_", ""), name, StringComparison.OrdinalIgnoreCase)) return p.Value.Type == JTokenType.Null ? null : p.Value;
        return null;
    }

    private static string Field(JObject fields, string name)
    {
        var t = FieldToken(fields, name);
        return t == null || t is JContainer ? "" : t.ToString().Trim();
    }

    // A multi-line column left on "rich text" arrives as HTML: reduce it to its text.
    private static string PlainText(string value)
    {
        if (string.IsNullOrEmpty(value) || !Regex.IsMatch(value, @"<(div|p|br|span)\b", RegexOptions.IgnoreCase)) return value ?? "";
        value = Regex.Replace(value, @"<\s*br\s*/?>|</\s*(p|div|li)\s*>", "\n", RegexOptions.IgnoreCase);
        value = Regex.Replace(value, "<[^>]+>", "");
        return WebUtility.HtmlDecode(value).Replace('\u00a0', ' ').Trim();
    }

    // ---------------- agent package (admin catalog) ----------------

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
            if (daEntry == null) throw new ConnectorException((HttpStatusCode)422, "NotADeclarativeAgent",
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
