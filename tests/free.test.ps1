# Runs the free-checks connector script with pretend answers: pwsh tests/free.test.ps1
$ErrorActionPreference = 'Stop'
$code = Get-Content -Raw (Join-Path $PSScriptRoot '../connector/free-checks.csx')
$stub = @'
public interface IScriptContext { string OperationId { get; } HttpRequestMessage Request { get; } Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken t); }
public abstract class ScriptBase { public IScriptContext Context; public CancellationToken CancellationToken; public abstract Task<HttpResponseMessage> ExecuteAsync(); }
public class Fake : IScriptContext {
  public string OperationId { get; set; } public HttpRequestMessage Request { get; set; } public static Dictionary<string, string> Web = new Dictionary<string, string>(); public static List<string> Sent = new List<string>();
  public Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken t) {
    var u = r.RequestUri.AbsoluteUri; lock (Sent) Sent.Add(u); var k = Web.Keys.Where(x => u.Contains(x)).OrderByDescending(x => x.Length).FirstOrDefault(); var v = k == null ? "500 " : Web[k];
    if (v.StartsWith("ERR")) throw new HttpRequestException("down");
    var m = new HttpResponseMessage((HttpStatusCode)int.Parse(v.Substring(0, 3))) { Content = new StringContent(v.Substring(4)) }; if (v.StartsWith("429")) m.Headers.TryAddWithoutValidation("Retry-After", "1800"); return Task.FromResult(m); }
  public static string Ask(string op, string url) {
    var r = new Script { Context = new Fake { OperationId = op, Request = new HttpRequestMessage(HttpMethod.Get, url) } }.ExecuteAsync().GetAwaiter().GetResult(); return (int)r.StatusCode + " " + (r.Content == null ? "" : r.Content.ReadAsStringAsync().Result); }
}
'@
Add-Type -TypeDefinition ($code + "`n" + $stub) -ReferencedAssemblies @('System.Xml.ReaderWriter', 'System.Xml.XDocument', [Newtonsoft.Json.Linq.JObject].Assembly.Location, 'System.Net.Http', 'System.Net.Primitives', 'System.Collections', 'System.Linq', 'System.Text.RegularExpressions', 'System.Threading', 'System.Runtime', 'System.Private.Uri', 'System.ObjectModel', 'System.Runtime.Extensions', 'System.IO', 'netstandard', 'System.Linq.Expressions', 'System.ComponentModel', 'System.ComponentModel.TypeConverter', 'System.ComponentModel.Primitives', 'System.Xml.ReaderWriter', 'System.Xml.XDocument', 'System.Numerics.Vectors', 'System.Runtime.Numerics', 'System.Data.Common', 'System.Collections.Concurrent', 'System.Security.Cryptography', 'System.Text.Encoding.Extensions') -IgnoreWarnings -WarningAction SilentlyContinue
$script:fail = 0; $script:n = 0
function Check($what, $ok) { $script:n++; if ($ok) { "ok $what" } else { $script:fail++; "not ok $what" } }
function Ask($op, $path, $q) { $t = [Fake]::Ask($op, "https://x.example/$path`?$q"); $script:code = $t.Substring(0, 3); $t.Substring(4) | ConvertFrom-Json }
function Email($a) { Ask 'CheckEmailBreaches' 'blastmap/email' ("email=" + [uri]::EscapeDataString($a)) }
function Dom($d) { Ask 'GetDomainInfostealers' 'blastmap/domain' ("domain=" + [uri]::EscapeDataString($d)) }
function Dns($n) { Ask 'LookupDns' 'blastmap/dns' ("names=" + [uri]::EscapeDataString($n)) }
$W = [Fake]::Web

# ----- email (answer shapes from the public source code of the XposedOrNot API) -----
$W['check-email/ann%40contoso.com'] = '200 {"breaches":[["Shop","Forum"]],"email":"ann@contoso.com","status":"success","breach_details":[{"name":"Shop","breach_date":"2026-01-02T00:00:00+00:00","security":{"password_risk":"plaintext"},"exposed_data":["Email addresses","Passwords"]}]}'
$r = Email 'Ann@Contoso.com'
Check 'email: found, with date and kind of data' ($r.checked -eq $true -and $r.found -eq 2 -and $r.breaches[0].name -eq 'Shop' -and $r.breaches[0].date -eq '2026-01-02' -and "$($r.breaches[0].exposed)" -match 'Passwords' -and $r.source -eq 'XposedOrNot')
Check 'email: a breach without details says "not known", not "no password"' ($r.breaches[1].name -eq 'Forum' -and $null -eq $r.breaches[1].exposed)
Check 'email: the address goes only to the fixed host' ([Fake]::Sent[-1] -eq 'https://api.xposedornot.com/v1/check-email/ann%40contoso.com?details=true')
$W['check-email/bob%40contoso.com'] = '200 {"Error":"Not found","email":null}'; $r = Email 'bob@contoso.com'; Check 'email: "Not found" is checked, nothing found' ($r.checked -eq $true -and $r.found -eq 0)
$W['check-email/bob%40contoso.com'] = '404 {"Error":"Not found"}'; $r = Email 'bob@contoso.com'; Check 'email: "Not found" with code 404 is the same' ($r.checked -eq $true -and $r.found -eq 0)
$W['check-email/eve%40contoso.com'] = '404 {"Error":"Not found","email":"eve@contoso.com","status":"failed"}'; $r = Email 'eve@contoso.com'; Check 'email: an error inside the service is NOT clean' ($r.checked -eq $false -and $r.reason -eq 'no_answer')
$W['check-email/eve%40contoso.com'] = '429 {"retry_after":1800,"message":"limit"}'; $r = Email 'eve@contoso.com'; Check 'email: rate limit is NOT clean and says how long' ($r.checked -eq $false -and $r.reason -eq 'rate_limit' -and $r.retry_after_seconds -eq 1800)
foreach ($bad in '200 <html>busy</html>', '200 []', '200 {"breaches":[],"email":"eve@contoso.com","status":"success"}', '200 {"breaches":[["Shop"]],"email":"other@contoso.com","status":"success"}', '200 {"breaches":[["Shop"]],"email":"eve@contoso.com"}', '503 {"Error":"Not found"}', '200 {"Error":"Not found ","email":null}', 'ERR') {
  $W['check-email/eve%40contoso.com'] = $bad; $r = Email 'eve@contoso.com'; Check "email: odd answer '$($bad.Substring(0, [Math]::Min(34, $bad.Length)))' is NOT clean" ($r.checked -eq $false -and $script:code -eq '200') }
$before = [Fake]::Sent.Count
foreach ($bad in '', 'ann', 'ann@contoso', 'ann@contoso.com/../../v1/breaches', 'ann@contoso.com?x=1', 'a b@contoso.com', 'ann@evil.com#@contoso.com', "o'brien@contoso.com") { $r = Email $bad; if ($r.checked -ne $false -or $r.reason -ne 'input') { Check "email: '$bad' is refused" $false } }
Check 'email: bad input is never sent' ([Fake]::Sent.Count -eq $before)

# ----- domain -----
$W['search-by-domain?domain=contoso.com'] = '200 {"total":9,"employees":3,"users":5,"third_parties":1,"last_employee_compromised":"2026-11-30T10:00:00.000Z","data":{"employees_urls":[{"url":"https://login.contoso.com"}]}}'
$r = Dom 'Contoso.com'; Check 'domain: numbers only, no addresses or links' ($r.checked -eq $true -and $r.employees -eq 3 -and $r.users -eq 5 -and $r.last_employee -eq '2026-11-30' -and ($r | ConvertTo-Json -Depth 9) -notmatch 'login\.contoso')
foreach ($bad in '200 {"message":"moved"}', '200 {"employees":"3"}', '500 {"employees":3}', '200 oops', 'ERR') { $W['search-by-domain?domain=contoso.com'] = $bad; $r = Dom 'contoso.com'; Check "domain: odd answer '$bad' is NOT clean" ($r.checked -eq $false) }
$before = [Fake]::Sent.Count
foreach ($bad in 'contoso', 'https://contoso.com', 'contoso.com/x', 'contoso.com&x=1', 'evil.com#contoso.com', 'a@contoso.com', '10.0.0.1', 'contoso.com:8080', '-a.com') { $r = Dom $bad; if ($r.checked -ne $false -or $r.reason -ne 'input') { Check "domain: '$bad' is refused" $false } }
Check 'domain: bad input is never sent' ([Fake]::Sent.Count -eq $before)

# ----- website names -----
$W['dns.google'] = '200 {"Status":3}'; $W['name=contoso.net&type=NS'] = '200 {"Status":0,"Answer":[{"name":"contoso.net.","type":2,"TTL":300,"data":"ns1.example."}]}'; $W['name=contoso.net&type=MX'] = '200 {"Status":0,"Answer":[{"type":15,"data":"10 mail.contoso.net."}]}'; $W['name=contoso.org'] = '500 '
$r = Dns 'contoso.net,contoso.org, cont0so.com'
Check 'dns: taken with mail, unclear and free' ($r.checked -eq $true -and $r.results.Count -eq 3 -and $r.results[0].ns.Status -eq 0 -and $r.results[0].mx.Answer[0].type -eq 15 -and $null -eq $r.results[1].ns -and $r.results[2].ns.Status -eq 3)
Check 'dns: only the fixed host is asked' (-not ([Fake]::Sent | Where-Object { $_ -notmatch '^https://(api\.xposedornot\.com/v1/check-email/|cavalier\.hudsonrock\.com/api/json/v2/osint-tools/search-by-domain\?domain=|dns\.google/resolve\?name=)' }))
$before = [Fake]::Sent.Count
foreach ($bad in '', 'a.com,b.com,c.com,d.com,e.com,f.com,g.com', 'a.com,http://evil.example/', 'a.com&type=ANY', 'localhost', '127.0.0.1', 'a.com,b.com/..') { $r = Dns $bad; if ($r.checked -ne $false -or $r.reason -ne 'input') { Check "dns: '$bad' is refused" $false } }
Check 'dns: bad input is never sent' ([Fake]::Sent.Count -eq $before)

# ----- public list of breached companies -----
$new = (Get-Date).ToUniversalTime().AddDays(-20).ToString('yyyy-MM-ddTHH:mm:ssZ'); $old = (Get-Date).ToUniversalTime().AddYears(-3).ToString('yyyy-MM-ddTHH:mm:ssZ')
$W['haveibeenpwned.com/api/v3/breaches'] = '200 [{"Name":"SampleCRM","Title":"Sample <b>CRM</b>","Domain":"samplecrm.example","BreachDate":"2026-11-01","AddedDate":"' + $new + '","DataClasses":["Email addresses","Passwords"],"Description":"long text that is not passed on","IsStealerLog":false},{"Name":"Old","Title":"Old","Domain":"old.example","BreachDate":"2020-01-01","AddedDate":"' + $old + '","DataClasses":[]},{"Name":"Fake","Title":"Fake","Domain":"fake.example","BreachDate":"2026-11-01","AddedDate":"' + $new + '","IsFabricated":true},{"Name":"NoSite","Title":"No site","Domain":"javascript:alert(1)","BreachDate":"2026-11-02","AddedDate":"' + $new + '"}]'
$r = Ask 'ListRecentBreaches' 'blastmap/breaches' ''
Check 'breach list: recent real entries only, short fields' ($r.checked -eq $true -and $r.total -eq 4 -and @($r.breaches).Count -eq 2 -and $r.breaches[0].name -eq 'SampleCRM' -and $r.breaches[0].title -eq 'Sample CRM' -and $r.breaches[0].domain -eq 'samplecrm.example' -and $r.breaches[0].added -eq $new.Substring(0, 10) -and -not ($r | ConvertTo-Json -Depth 6).Contains('long text'))
Check 'breach list: a website that is not a plain name is dropped' ($null -eq ($r.breaches | Where-Object name -eq 'NoSite').domain)
Check 'breach list: goes only to the fixed address, whatever is asked' ([Fake]::Sent[-1] -eq 'https://haveibeenpwned.com/api/v3/breaches')
$null = Ask 'ListRecentBreaches' 'blastmap/breaches' 'url=https://evil.example/&domain=evil.example'; Check 'breach list: extra input changes nothing' ([Fake]::Sent[-1] -eq 'https://haveibeenpwned.com/api/v3/breaches')
foreach ($bad in '500 x', '200 <html>blocked</html>', '200 []', '200 {"message":"moved"}', '200 [{"Name":"x"}]', '401 {}', 'ERR') { $W['haveibeenpwned.com/api/v3/breaches'] = $bad; $r = Ask 'ListRecentBreaches' 'blastmap/breaches' ''; if ($r.checked -ne $false) { Check "breach list: '$bad' is not an empty list" $false } }
$W['haveibeenpwned.com/api/v3/breaches'] = '429 {}'; $r = Ask 'ListRecentBreaches' 'blastmap/breaches' ''; Check 'breach list: unclear answers are "not checked"' ($r.checked -eq $false -and $r.reason -eq 'rate_limit')

# ----- live dashboard: holes and news -----
$day = (Get-Date).ToUniversalTime().AddDays(-4).ToString('yyyy-MM-dd')
$W['known_exploited_vulnerabilities.json'] = '200 {"vulnerabilities":[{"cveID":"CVE-2026-1","vendorProject":"Microsoft","product":"Azure","vulnerabilityName":"Bad <b>hole</b>","dateAdded":"' + $day + '","shortDescription":"text","requiredAction":"fix"},{"cveID":"CVE-2020-1","dateAdded":"2020-01-01"}]}'
$r = Ask 'ListAttackedHoles' 'blastmap/attacked' 'url=https://evil.example'; Check 'attacked: recent entries, plain text' ($r.checked -eq $true -and @($r.items).Count -eq 1 -and $r.items[0].id -eq 'CVE-2026-1' -and $r.items[0].name -eq 'Bad hole' -and $r.items[0].fix -eq 'fix')
foreach ($bad in '500 x', '200 <html>', '200 {"vulnerabilities":[]}', '200 {"vulnerabilities":[{"cveID":"x"}]}', 'ERR') { $W['known_exploited_vulnerabilities.json'] = $bad; $r = Ask 'ListAttackedHoles' 'blastmap/attacked' ''; if ($r.checked -ne $false) { Check "attacked: '$bad' is not an empty list" $false } }
$W['services.nvd.nist.gov'] = '200 {"totalResults":3,"vulnerabilities":[{"cve":{"id":"CVE-2026-2","published":"2026-12-20T01:00:00.000","descriptions":[{"lang":"en","value":"low"}],"metrics":{"cvssMetricV31":[{"cvssData":{"baseScore":5}}]}}},{"cve":{"id":"CVE-2026-3","descriptions":[{"lang":"en","value":"high"}],"metrics":{"cvssMetricV40":[{"cvssData":{"baseScore":9.1}}]}}},{"cve":{"id":"CVE-2026-4","descriptions":[{"lang":"en","value":"In the Linux kernel, x"}],"metrics":{}}},{"cve":{"id":"CVE-2026-5","descriptions":[],"metrics":{}}}]}'
$r = Ask 'ListNewHoles' 'blastmap/holes' 'word=azure'; Check 'holes: worst first, kernel notes dropped, no score stays empty' ($r.checked -eq $true -and "$($r.items.id)" -eq 'CVE-2026-3 CVE-2026-2 CVE-2026-5' -and $r.items[0].score -eq 9.1 -and $null -eq $r.items[2].score)
$W['services.nvd.nist.gov'] = '200 {"totalResults":0,"vulnerabilities":[]}'; $r = Ask 'ListNewHoles' 'blastmap/holes' 'word=AWS'; Check 'holes: a clear zero is checked' ($r.checked -eq $true -and @($r.items).Count -eq 0)
$W['services.nvd.nist.gov'] = '403 '; $r = Ask 'ListNewHoles' 'blastmap/holes' 'word=AWS'; Check 'holes: busy is not clean' ($r.reason -eq 'rate_limit')
$before = [Fake]::Sent.Count; $r = Ask 'ListNewHoles' 'blastmap/holes' 'word=Azure%26x=1'; $r2 = Ask 'ListSecurityNews' 'blastmap/news' 'topic=x'; $r3 = Ask 'ListSecurityNews' 'blastmap/news' 'topic=brand&brand=%22%20OR%20x'; $r4 = Ask 'ListSecurityNews' 'blastmap/news' 'topic=brand'
Check 'holes and news: input outside the list is never sent' ("$($r.reason) $($r2.reason) $($r3.reason) $($r4.reason)" -eq 'input input input input' -and [Fake]::Sent.Count -eq $before)
$W['news.google.com'] = '200 <?xml version="1.0"?><rss version="2.0"><channel><title>t</title><item><title>Old &amp; leak - Paper</title><link>https://news.google.com/a</link><pubDate>Thu, 31 Dec 2026 10:00:00 GMT</pubDate></item><item><title>New breach</title><link>https://news.google.com/b</link><pubDate>Fri, 01 Jan 2027 10:00:00 GMT</pubDate></item><item><title>Bad link</title><link>http://x.example</link></item></channel></rss>'
$r = Ask 'ListSecurityNews' 'blastmap/news' 'topic=brand&brand=Contoso%20Pay'; Check 'news: newest first, only https links' ($r.checked -eq $true -and @($r.items).Count -eq 2 -and $r.items[0].title -eq 'New breach' -and $r.items[1].title -eq 'Old & leak - Paper')
Check 'news: the brand goes only to the news search, in quotes' ([Fake]::Sent[-1].StartsWith('https://news.google.com/rss/search?hl=en-US&gl=US&ceid=US:en&q=%22Contoso%20Pay%22%20'))
foreach ($bad in '200 <html><body>consent</body></html>', '200 <!DOCTYPE x [<!ENTITY a "b">]><rss><channel/></rss>', '200 oops', '302 ', 'ERR') { $W['news.google.com'] = $bad; $r = Ask 'ListSecurityNews' 'blastmap/news' 'topic=ai'; if ($r.checked -ne $false) { Check "news: '$bad' is not an empty list" $false } }

# ----- routing -----
$W['check-email/bob%40contoso.com'] = '200 {"Error":"Not found","email":null}'
$r = Ask ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('CheckEmailBreaches'))) 'blastmap/email' 'email=bob%40contoso.com'; Check 'the operation name can arrive as Base64' ($r.checked -eq $true)
$r = Ask '' 'apim/x/blastmap/email' 'email=bob%40contoso.com'; Check 'or be read from the path' ($r.checked -eq $true)
$null = Ask 'DeleteEverything' 'other' 'email=bob%40contoso.com'; Check 'an unknown operation is refused' ($script:code -eq '400')
$sw = Get-Content -Raw (Join-Path $PSScriptRoot '../connector/free-checks.swagger.json') | ConvertFrom-Json; $pr = Get-Content -Raw (Join-Path $PSScriptRoot '../connector/free-checks.properties.json') | ConvertFrom-Json
Check 'the connector asks for no key and only reads' (-not $sw.security -and -not $sw.securityDefinitions.PSObject.Properties.Name -and -not $pr.properties.connectionParameters.PSObject.Properties.Name -and -not ($sw.paths.PSObject.Properties.Value | Where-Object { $_.PSObject.Properties.Name -ne 'get' }))
"# $script:n checks, $script:fail failed"; exit $script:fail
