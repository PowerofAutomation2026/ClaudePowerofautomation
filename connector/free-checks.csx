// Blast Map Free Checks. Runs inside the Power Platform connector: no key, no server to host.
// Every operation only reads, and only from the fixed hosts below. It is not a proxy: the caller can never choose a host or a path.
// Rule for every answer: "checked": true only when the service gave an answer in the documented form. Everything else is NOT CHECKED, never "clean".
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

public class Script : ScriptBase
{
    private const string EmailHost = "https://api.xposedornot.com/v1/check-email/";                                    // XposedOrNot, free public API
    private const string DomainHost = "https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-domain?domain="; // Hudson Rock, free statistics
    private const string DnsHost = "https://dns.google/resolve?name=";                                                 // Google Public DNS
    private const string BreachList = "https://haveibeenpwned.com/api/v3/breaches";                                    // Have I Been Pwned, public list of breaches (CC BY 4.0)
    private const string AttackedList = "https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json"; // CISA list of holes used by attackers (CC0)
    private const string HolesHost = "https://services.nvd.nist.gov/rest/json/cves/2.0?keywordExactMatch&noRejected&resultsPerPage=200&keywordSearch="; // NVD
    private const string NewsHost = "https://news.google.com/rss/search?hl=en-US&gl=US&ceid=US:en&q=";                // Google News search feed
    private static readonly string[] HoleWords = { "Azure", "AWS", "Amazon", "LLM", "Copilot", "OpenAI" };
    private static readonly Dictionary<string, string> NewsTopics = new Dictionary<string, string>
    {
        ["azure"] = "(\"Azure\" OR \"Microsoft 365\" OR \"Entra ID\") (breach OR leaked OR hacked OR vulnerability)",
        ["aws"] = "(\"AWS\" OR \"Amazon S3\" OR \"Amazon Web Services\") (breach OR leaked OR hacked OR vulnerability)",
        ["ai"] = "(\"ChatGPT\" OR \"OpenAI\" OR \"Copilot\" OR \"AI agent\" OR \"LLM\") (breach OR leaked OR hacked OR vulnerability OR \"prompt injection\")",
    };
    private const int MaxNames = 6, ListMonths = 24, ListMax = 300;

    private class Answer { public int Code; public string Text; public string RetryAfter; }

    public override async Task<HttpResponseMessage> ExecuteAsync()
    {
        var op = Operation();
        var q = Query(this.Context.Request.RequestUri);
        try
        {
            if (op == "checkemailbreaches") return Json(await Email(Value(q, "email")).ConfigureAwait(false));
            if (op == "getdomaininfostealers") return Json(await Domain(Value(q, "domain")).ConfigureAwait(false));
            if (op == "lookupdns") return Json(await Dns(Value(q, "names")).ConfigureAwait(false));
            if (op == "listrecentbreaches") return Json(await Breaches().ConfigureAwait(false));
            if (op == "listattackedholes") return Json(await Attacked().ConfigureAwait(false));
            if (op == "listnewholes") return Json(await Holes(Value(q, "word")).ConfigureAwait(false));
            if (op == "listsecuritynews") return Json(await News(Value(q, "topic"), Value(q, "brand")).ConfigureAwait(false));
        }
        catch (Exception) { return Json(Not("error", "The check failed. This is not a clean result.")); }
        return new HttpResponseMessage(HttpStatusCode.BadRequest) { Content = new StringContent("{\"checked\":false,\"reason\":\"unknown\",\"message\":\"This connector does not have that operation.\"}", Encoding.UTF8, "application/json") };
    }

    /// <summary>The operation id arrives as text or as Base64, depending on the region. The path is the fallback.</summary>
    private string Operation()
    {
        var known = new[] { "checkemailbreaches", "getdomaininfostealers", "lookupdns", "listrecentbreaches", "listattackedholes", "listnewholes", "listsecuritynews" };
        var id = (this.Context.OperationId ?? "").Trim();
        var plain = id.ToLowerInvariant();
        if (known.Contains(plain)) return plain;
        try { plain = Encoding.UTF8.GetString(Convert.FromBase64String(id)).ToLowerInvariant(); if (known.Contains(plain)) return plain; } catch (FormatException) { }
        var path = this.Context.Request.RequestUri.AbsolutePath.ToLowerInvariant().TrimEnd('/');
        var ends = new[] { "email", "domain", "dns", "breaches", "attacked", "holes", "news" };
        for (var i = 0; i < ends.Length; i++) if (path.EndsWith("/blastmap/" + ends[i], StringComparison.Ordinal)) return known[i];
        return "";
    }

    // ---------- email: XposedOrNot ----------
    private async Task<JObject> Email(string email)
    {
        email = email.ToLowerInvariant();
        // The same pattern the service itself accepts, so a refused address cannot come back looking like "not found".
        if (email.Length > 254 || !Regex.IsMatch(email, @"^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$")) return Not("input", "This is not an email address this service can check.");
        var r = await Get(EmailHost + Uri.EscapeDataString(email) + "?details=true").ConfigureAwait(false);
        if (r == null) return Not("no_answer", "The breach service did not answer.");
        if (r.Code == 429)
        {
            var wait = Seconds(r);
            var n = Not("rate_limit", "The free breach service allows about 25 checks per hour for each network. Try again later.");
            if (wait != null) n["retry_after_seconds"] = wait;
            return n;
        }
        var d = Safe(r.Text) as JObject;
        if (d == null || (r.Code != 200 && r.Code != 404)) return Not("no_answer", "The breach service gave no usable answer (code " + r.Code + ").");
        // "Not found" is how the service says "in no breach that it knows". With status "failed" it had an error of its own.
        if (d["Error"] != null)
        {
            if ((string)d["Error"] != "Not found" || d["status"] != null) return Not("no_answer", "The breach service had an error of its own.");
            return new JObject { ["checked"] = true, ["source"] = "XposedOrNot", ["email"] = email, ["found"] = 0, ["breaches"] = new JArray() };
        }
        var groups = d["breaches"] as JArray;
        if ((string)d["status"] != "success" || groups == null || !string.Equals((string)d["email"], email, StringComparison.OrdinalIgnoreCase)) return Not("format", "The breach service sent an answer this connector cannot read.");
        var names = groups.SelectMany(g => g as JArray ?? new JArray()).Where(x => x.Type == JTokenType.String).Select(x => Plain((string)x)).Where(x => x != "").Distinct().ToList();
        if (names.Count == 0) return Not("format", "The breach service sent an answer this connector cannot read.");
        var details = (d["breach_details"] as JArray ?? new JArray()).OfType<JObject>().Where(b => b["name"] != null).GroupBy(b => Plain((string)b["name"])).ToDictionary(g => g.Key, g => g.First());
        var list = new JArray();
        foreach (var n in names.Take(100))
        {
            JObject b; details.TryGetValue(n, out b);
            var exposed = b == null ? null : b["exposed_data"] as JArray;
            list.Add(new JObject
            {
                ["name"] = n,
                ["date"] = b == null ? null : When(b["breach_date"]),
                // null = the service did not say what leaked. The app then treats a password as possible.
                ["exposed"] = exposed == null ? null : new JArray(exposed.Where(x => x.Type == JTokenType.String).Select(x => (object)Plain((string)x)).Take(30)),
                ["password_risk"] = b == null ? null : Plain((string)b.SelectToken("security.password_risk")),
            });
        }
        return new JObject { ["checked"] = true, ["source"] = "XposedOrNot", ["email"] = email, ["found"] = names.Count, ["breaches"] = list };
    }

    // ---------- domain: Hudson Rock ----------
    private async Task<JObject> Domain(string domain)
    {
        domain = Host(domain);
        if (domain == null) return Not("input", "This is not a domain like company.com.");
        var r = await Get(DomainHost + domain).ConfigureAwait(false);
        if (r == null) return Not("no_answer", "The malware-log service did not answer.");
        if (r.Code == 429) return Not("rate_limit", "The malware-log service is busy. Try again in a minute.");
        var d = r.Code == 200 ? Safe(r.Text) as JObject : null;
        var staff = d == null ? null : Num(d["employees"]);
        // The number of staff computers proves the answer has the expected form. Without it "0" would be a guess.
        if (staff == null || staff < 0) return Not(d == null ? "no_answer" : "format", "The malware-log service gave no usable answer.");
        return new JObject
        {
            ["checked"] = true, ["source"] = "Hudson Rock", ["domain"] = domain, ["employees"] = staff, ["users"] = Num(d["users"]), ["third_parties"] = Num(d["third_parties"]),
            ["last_employee"] = When(d["last_employee_compromised"]), ["last_user"] = When(d["last_user_compromised"]),
        };
    }

    // ---------- public list of breached companies: Have I Been Pwned (takes no input at all) ----------
    private async Task<JObject> Breaches()
    {
        var r = await Get(BreachList).ConfigureAwait(false);
        if (r == null) return Not("no_answer", "The public list of breaches did not answer.");
        if (r.Code == 429) return Not("rate_limit", "The public list of breaches is busy. Try again in a minute.");
        var all = r.Code == 200 ? Safe(r.Text) as JArray : null;
        // A real list is long and every entry has a name and the date it was added. Anything else is "not checked".
        if (all == null || all.Count < 1 || all.Any(b => !(b is JObject) || string.IsNullOrEmpty((string)b["Name"]) || When(b["AddedDate"]) == null))
            return Not(all == null ? "no_answer" : "format", "The public list of breaches gave no usable answer.");
        var from = DateTime.UtcNow.AddMonths(-ListMonths).ToString("yyyy-MM-dd");
        var rows = all.Where(b => string.CompareOrdinal(When(b["AddedDate"]), from) >= 0 && !Flag(b["IsFabricated"]) && !Flag(b["IsSpamList"]) && !Flag(b["IsRetired"]))
            .OrderByDescending(b => When(b["AddedDate"])).Take(ListMax).Select(b => (object)new JObject
            {
                ["name"] = Plain((string)b["Name"]), ["title"] = Plain((string)b["Title"]), ["domain"] = Host((string)b["Domain"] ?? ""), ["breach_date"] = When(b["BreachDate"]), ["added"] = When(b["AddedDate"]),
                ["data"] = new JArray((b["DataClasses"] as JArray ?? new JArray()).Take(12).Select(x => (object)Plain(x.ToString()))), ["malware_log"] = Flag(b["IsStealerLog"]), ["accounts"] = Num(b["PwnCount"]),
            });
        return new JObject { ["checked"] = true, ["source"] = "Have I Been Pwned", ["licence"] = "CC BY 4.0, haveibeenpwned.com", ["months"] = ListMonths, ["total"] = all.Count, ["breaches"] = new JArray(rows) };
    }

    // ---------- holes used by attackers: CISA (takes no input at all) ----------
    private async Task<JObject> Attacked()
    {
        var r = await Get(AttackedList).ConfigureAwait(false);
        var d = r != null && r.Code == 200 ? Safe(r.Text) as JObject : null; var all = d == null ? null : d["vulnerabilities"] as JArray;
        if (all == null || all.Count < 1 || all.Any(v => !(v is JObject) || Cve(v["cveID"]) == null || When(v["dateAdded"]) == null)) return Not(d == null ? "no_answer" : "format", "The CISA list gave no usable answer.");
        var from = DateTime.UtcNow.AddDays(-180).ToString("yyyy-MM-dd");
        var rows = all.Where(v => string.CompareOrdinal(When(v["dateAdded"]), from) >= 0).OrderByDescending(v => When(v["dateAdded"])).Take(400).Select(v => (object)new JObject
        {
            ["id"] = Cve(v["cveID"]), ["date"] = When(v["dateAdded"]), ["vendor"] = Plain((string)v["vendorProject"]), ["product"] = Plain((string)v["product"]),
            ["name"] = Plain((string)v["vulnerabilityName"], 160), ["text"] = Plain((string)v["shortDescription"], 500), ["fix"] = Plain((string)v["requiredAction"], 500),
        });
        return new JObject { ["checked"] = true, ["source"] = "CISA KEV", ["items"] = new JArray(rows) };
    }

    // ---------- new holes of the last 30 days: NVD. Only words of the fixed list can be asked ----------
    private async Task<JObject> Holes(string word)
    {
        word = HoleWords.FirstOrDefault(w => string.Equals(w, word, StringComparison.OrdinalIgnoreCase));
        if (word == null) return Not("input", "This word is not in the list.");
        var r = await Get(HolesHost + word + "&pubStartDate=" + DateTime.UtcNow.AddDays(-30).ToString("yyyy-MM-dd") + "T00:00:00.000&pubEndDate=" + DateTime.UtcNow.ToString("yyyy-MM-dd") + "T23:59:59.000", 45).ConfigureAwait(false);
        if (r == null) return Not("no_answer", "The NVD database did not answer.");
        if (r.Code == 429 || r.Code == 403) return Not("rate_limit", "The NVD database is busy.");
        var d = r.Code == 200 ? Safe(r.Text) as JObject : null; var all = d == null ? null : d["vulnerabilities"] as JArray;
        if (all == null || Num(d["totalResults"]) == null) return Not(d == null ? "no_answer" : "format", "The NVD database gave no usable answer.");
        var rows = all.Select(x => x["cve"] as JObject).Where(c => c != null && Cve(c["id"]) != null).Select(c =>
        {
            var say = (c["descriptions"] as JArray ?? new JArray()).OfType<JObject>().Where(x => (string)x["lang"] == "en").Select(x => (string)x["value"]).FirstOrDefault() ?? "";
            return new { Say = say, Row = new JObject { ["id"] = Cve(c["id"]), ["date"] = When(c["published"]), ["score"] = Score(c["metrics"]), ["text"] = Plain(say, 400) } };
        })
        // "LLM" and "OpenAI" also find Linux kernel notes and OpenAirInterface.
        .Where(x => x.Say.IndexOf("in the linux kernel", StringComparison.OrdinalIgnoreCase) < 0 && x.Say.IndexOf("openairinterface", StringComparison.OrdinalIgnoreCase) < 0)
        .OrderByDescending(x => x.Row["score"].Type == JTokenType.Null ? 0 : (double)x.Row["score"]).Take(25).Select(x => (object)x.Row);
        return new JObject { ["checked"] = true, ["source"] = "NVD", ["word"] = word, ["items"] = new JArray(rows) };
    }
    private static JToken Score(JToken metrics)
    {
        foreach (var k in new[] { "cvssMetricV31", "cvssMetricV40" })
        {
            var list = metrics is JObject ? metrics[k] as JArray : null; var s = list == null ? null : list.Select(m => m.SelectToken("cvssData.baseScore")).FirstOrDefault(x => x != null && (x.Type == JTokenType.Float || x.Type == JTokenType.Integer));
            if (s != null) return (double)s;
        }
        return JValue.CreateNull();
    }
    private static string Cve(JToken t) { var m = Regex.Match(t == null ? "" : t.ToString(), @"^CVE-\d{4}-\d{1,10}$"); return m.Success ? m.Value : null; }

    // ---------- news: a fixed topic, or a brand name ----------
    private async Task<JObject> News(string topic, string brand)
    {
        string text; topic = topic.ToLowerInvariant();
        if (topic == "brand")
        {
            if (!Regex.IsMatch(brand, @"^[\p{L}\p{N}][\p{L}\p{N} .&'-]{1,48}$")) return Not("input", "This brand name cannot be searched.");
            text = "\"" + brand + "\" (breach OR hacked OR leaked OR scam OR phishing OR fake) when:30d";
        }
        else if (NewsTopics.TryGetValue(topic, out text)) text += " when:7d";
        else return Not("input", "This topic is not in the list.");
        var r = await Get(NewsHost + Uri.EscapeDataString(text), 20, "application/rss+xml").ConfigureAwait(false);
        if (r == null) return Not("no_answer", "The news search did not answer.");
        if (r.Code == 429 || r.Code == 503) return Not("rate_limit", "The news search is busy.");
        System.Xml.Linq.XDocument x = null;
        if (r.Code == 200)
            try { using (var read = System.Xml.XmlReader.Create(new System.IO.StringReader(r.Text), new System.Xml.XmlReaderSettings { DtdProcessing = System.Xml.DtdProcessing.Prohibit, XmlResolver = null })) x = System.Xml.Linq.XDocument.Load(read); }
            catch (System.Xml.XmlException) { }
        var channel = x == null || x.Root == null || x.Root.Name.LocalName != "rss" ? null : x.Root.Element("channel");
        if (channel == null) return Not("format", "The news search gave no usable answer.");
        var rows = new List<JObject>();
        foreach (var i in channel.Elements("item"))
        {
            Uri link; DateTimeOffset at; var title = Plain((string)i.Element("title"), 220);
            if (title == "" || !Uri.TryCreate((string)i.Element("link") ?? "", UriKind.Absolute, out link) || link.Scheme != "https" || link.AbsoluteUri.Length > 2000) continue;
            var dated = DateTimeOffset.TryParse((string)i.Element("pubDate") ?? "", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal, out at);
            rows.Add(new JObject { ["title"] = title, ["at"] = dated ? at.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ssZ") : null, ["link"] = link.AbsoluteUri });
        }
        return new JObject { ["checked"] = true, ["source"] = "Google News", ["topic"] = topic, ["items"] = new JArray(rows.OrderByDescending(n => (string)n["at"] ?? "").Take(60).Select(n => (object)n)) };
    }

    // ---------- website names: Google Public DNS ----------
    private async Task<JObject> Dns(string names)
    {
        var list = names.Split(new[] { ',', ' ', ';' }, StringSplitOptions.RemoveEmptyEntries).Select(x => x.Trim()).ToList();
        if (list.Count == 0 || list.Count > MaxNames) return Not("input", "Give 1 to " + MaxNames + " website names.");
        var hosts = list.Select(Host).ToList();
        if (hosts.Any(h => h == null)) return Not("input", "One of these is not a website name like company.com.");
        hosts = hosts.Distinct().ToList();
        var ns = hosts.Select(h => Get(DnsHost + h + "&type=NS")).ToList(); var mx = hosts.Select(h => Get(DnsHost + h + "&type=MX")).ToList();
        await Task.WhenAll(ns.Concat(mx)).ConfigureAwait(false);
        var rows = new JArray();
        for (var i = 0; i < hosts.Count; i++) rows.Add(new JObject { ["name"] = hosts[i], ["ns"] = Record(ns[i].Result), ["mx"] = Record(mx[i].Result) });
        return new JObject { ["checked"] = true, ["source"] = "Google Public DNS", ["results"] = rows };
    }
    /// <summary>Only the status and the record lines. null = no usable answer for this question.</summary>
    private static JToken Record(Answer r)
    {
        var d = r != null && r.Code == 200 ? Safe(r.Text) as JObject : null; var s = d == null ? null : Num(d["Status"]);
        if (s == null) return JValue.CreateNull();
        var rows = (d["Answer"] as JArray ?? new JArray()).OfType<JObject>().Where(a => Num(a["type"]) != null).Take(20).Select(a => (object)new JObject { ["type"] = Num(a["type"]), ["data"] = Plain((string)a["data"]) });
        return new JObject { ["Status"] = s, ["Answer"] = new JArray(rows) };
    }

    // ---------- small helpers ----------
    private static JObject Not(string reason, string message) { return new JObject { ["checked"] = false, ["reason"] = reason, ["message"] = message }; }
    /// <summary>A plain host name with a dot, or null. No scheme, path, port, @ or % can pass, so the fixed address cannot be bent.</summary>
    private static string Host(string d)
    {
        d = (d ?? "").Trim().ToLowerInvariant().TrimEnd('.');
        return d.Length <= 253 && Regex.IsMatch(d, @"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$") && !Regex.IsMatch(d, @"^[0-9.]+$") ? d : null;
    }
    private static Dictionary<string, string> Query(Uri u)
    {
        var q = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var part in (u.Query ?? "").TrimStart('?').Split(new[] { '&' }, StringSplitOptions.RemoveEmptyEntries))
        {
            var i = part.IndexOf('='); var k = Uri.UnescapeDataString((i < 0 ? part : part.Substring(0, i)).Replace('+', ' '));
            if (!q.ContainsKey(k)) q[k] = i < 0 ? "" : Uri.UnescapeDataString(part.Substring(i + 1).Replace('+', ' '));
        }
        return q;
    }
    private static string Value(Dictionary<string, string> q, string n) { string v; return q.TryGetValue(n, out v) ? v.Trim() : ""; }
    /// <summary>Text from outside: one short line without markup.</summary>
    private static string Plain(string s, int max = 120) { if (s == null) return ""; s = Regex.Replace(Regex.Replace(s, "<[^>]*>", " "), @"[\s\p{C}]+", " ").Trim(); return s.Length > max ? s.Substring(0, max) + "..." : s; }
    private static JToken Safe(string t)
    {
        try { using (var r = new JsonTextReader(new System.IO.StringReader(t ?? "")) { DateParseHandling = DateParseHandling.None }) return JToken.ReadFrom(r); }
        catch (JsonException) { return null; }
    }
    private static bool Flag(JToken t) { return t != null && t.Type == JTokenType.Boolean && (bool)t; }
    private static long? Num(JToken t) { return t != null && t.Type == JTokenType.Integer ? (long?)t : null; }
    private static string When(JToken t) { var m = Regex.Match(t == null ? "" : t.ToString(), @"^\d{4}-\d\d-\d\d"); return m.Success ? m.Value : null; }
    private static long? Seconds(Answer r)
    {
        long s; if (long.TryParse(r.RetryAfter, out s) && s >= 0) return s;
        var d = Safe(r.Text) as JObject; return d == null ? null : Num(d["retry_after"]);
    }
    /// <summary>One GET to a fixed address. null = no answer in time. Custom code must end within 2 minutes.</summary>
    private async Task<Answer> Get(string url, int seconds = 20, string accept = "application/json")
    {
        try
        {
            using (var limit = CancellationTokenSource.CreateLinkedTokenSource(this.CancellationToken))
            using (var q = new HttpRequestMessage(HttpMethod.Get, url))
            {
                limit.CancelAfter(TimeSpan.FromSeconds(seconds));
                q.Headers.TryAddWithoutValidation("User-Agent", "blast-map-free-checks"); q.Headers.TryAddWithoutValidation("Accept", accept);
                using (var r = await this.Context.SendAsync(q, limit.Token).ConfigureAwait(false))
                {
                    IEnumerable<string> h; var wait = r.Headers.TryGetValues("Retry-After", out h) ? h.FirstOrDefault() : null;
                    return new Answer { Code = (int)r.StatusCode, Text = r.Content == null ? "" : await r.Content.ReadAsStringAsync().ConfigureAwait(false), RetryAfter = wait };
                }
            }
        }
        catch (Exception) { return null; }
    }
    private static HttpResponseMessage Json(JObject o) { return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(o.ToString(Newtonsoft.Json.Formatting.None), Encoding.UTF8, "application/json") }; }
}
