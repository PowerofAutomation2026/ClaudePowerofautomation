// Blast Map Free Checks. Runs inside the Power Platform connector: no key, no server to host.
// Every operation only reads, and only from the three fixed hosts below. It is not a proxy: the caller can never choose a host or a path.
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
        }
        catch (Exception) { return Json(Not("error", "The check failed. This is not a clean result.")); }
        return new HttpResponseMessage(HttpStatusCode.BadRequest) { Content = new StringContent("{\"checked\":false,\"reason\":\"unknown\",\"message\":\"This connector does not have that operation.\"}", Encoding.UTF8, "application/json") };
    }

    /// <summary>The operation id arrives as text or as Base64, depending on the region. The path is the fallback.</summary>
    private string Operation()
    {
        var known = new[] { "checkemailbreaches", "getdomaininfostealers", "lookupdns", "listrecentbreaches" };
        var id = (this.Context.OperationId ?? "").Trim();
        var plain = id.ToLowerInvariant();
        if (known.Contains(plain)) return plain;
        try { plain = Encoding.UTF8.GetString(Convert.FromBase64String(id)).ToLowerInvariant(); if (known.Contains(plain)) return plain; } catch (FormatException) { }
        var path = this.Context.Request.RequestUri.AbsolutePath.ToLowerInvariant().TrimEnd('/');
        return path.EndsWith("/blastmap/email", StringComparison.Ordinal) ? known[0] : path.EndsWith("/blastmap/domain", StringComparison.Ordinal) ? known[1] : path.EndsWith("/blastmap/dns", StringComparison.Ordinal) ? known[2] : path.EndsWith("/blastmap/breaches", StringComparison.Ordinal) ? known[3] : "";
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
                ["data"] = new JArray((b["DataClasses"] as JArray ?? new JArray()).Take(12).Select(x => (object)Plain(x.ToString()))), ["malware_log"] = Flag(b["IsStealerLog"]),
            });
        return new JObject { ["checked"] = true, ["source"] = "Have I Been Pwned", ["licence"] = "CC BY 4.0, haveibeenpwned.com", ["months"] = ListMonths, ["total"] = all.Count, ["breaches"] = new JArray(rows) };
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
    private static string Plain(string s) { if (s == null) return ""; s = Regex.Replace(Regex.Replace(s, "<[^>]*>", " "), @"[\s\p{C}]+", " ").Trim(); return s.Length > 120 ? s.Substring(0, 120) + "..." : s; }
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
    private async Task<Answer> Get(string url)
    {
        try
        {
            using (var limit = CancellationTokenSource.CreateLinkedTokenSource(this.CancellationToken))
            using (var q = new HttpRequestMessage(HttpMethod.Get, url))
            {
                limit.CancelAfter(TimeSpan.FromSeconds(20));
                q.Headers.TryAddWithoutValidation("User-Agent", "blast-map-free-checks"); q.Headers.TryAddWithoutValidation("Accept", "application/json");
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
