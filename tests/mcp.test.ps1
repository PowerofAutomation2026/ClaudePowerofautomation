# Runs the MCP script with pretend answers: pwsh tests/mcp.test.ps1
$ErrorActionPreference = 'Stop'
$code = Get-Content -Raw (Join-Path $PSScriptRoot '../connector/blast-map-mcp.csx')
$code = $code.Replace('__APP_URL__', 'https://apps.powerapps.com/play/e/x')
$stub = @'
public interface IScriptContext { HttpRequestMessage Request { get; } Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken t); }
public abstract class ScriptBase { public IScriptContext Context; public CancellationToken CancellationToken; public abstract Task<HttpResponseMessage> ExecuteAsync(); }
public class Fake : IScriptContext {
  public HttpRequestMessage Request { get; set; } public static Dictionary<string, string> Web = new Dictionary<string, string>(); public static List<string> Sent = new List<string>();
  public Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken t) {
    var u = r.RequestUri.AbsoluteUri; lock (Sent) Sent.Add(u); var k = Web.Keys.Where(x => u.Contains(x)).OrderByDescending(x => x.Length).FirstOrDefault(); var v = k == null ? "404 " : Web[k];
    return Task.FromResult(new HttpResponseMessage((HttpStatusCode)int.Parse(v.Substring(0, 3))) { Content = new StringContent(v.Substring(4)) }); }
  public static string Ask(string body, string keys) {
    var q = new HttpRequestMessage(HttpMethod.Post, "https://x/mcp") { Content = new StringContent(body) }; q.Headers.TryAddWithoutValidation("x-blast-keys", keys);
    var r = new Script { Context = new Fake { Request = q } }.ExecuteAsync().GetAwaiter().GetResult(); return (int)r.StatusCode + " " + (r.Content == null ? "" : r.Content.ReadAsStringAsync().Result); }
}
'@
Add-Type -TypeDefinition ($code + "`n" + $stub) -ReferencedAssemblies @([Newtonsoft.Json.Linq.JObject].Assembly.Location, 'System.Net.Http', 'System.Net.Primitives', 'System.Collections', 'System.Linq', 'System.Text.RegularExpressions', 'System.Threading', 'System.Runtime', 'System.Private.Uri', 'System.ObjectModel', 'System.Runtime.Extensions', 'System.IO', 'netstandard', 'System.Linq.Expressions', 'System.ComponentModel', 'System.ComponentModel.TypeConverter', 'System.ComponentModel.Primitives', 'System.Xml.ReaderWriter', 'System.Xml.XDocument', 'System.Numerics.Vectors', 'System.Runtime.Numerics', 'System.Data.Common', 'System.Collections.Concurrent', 'System.Security.Cryptography') -IgnoreWarnings -WarningAction SilentlyContinue
$script:fail = 0; $script:n = 0
function Check($what, $ok) { $script:n++; if ($ok) { "ok $what" } else { $script:fail++; "not ok $what" } }
function Raw($o, $keys = 'h|i|b') { [Fake]::Ask(($o | ConvertTo-Json -Depth 9 -Compress), $keys) }
function Tool($name, $a, $keys = 'h|i|b') { $r = (Raw @{ jsonrpc = '2.0'; id = 1; method = 'tools/call'; params = @{ name = $name; arguments = $a } } $keys).Substring(4) | ConvertFrom-Json; $script:bad = $r.result.isError; $r.result.content[0].text | ConvertFrom-Json }
$W = [Fake]::Web

$i = (Raw @{ jsonrpc = '2.0'; id = 'a'; method = 'initialize'; params = @{ protocolVersion = '2025-06-18' } }).Substring(4) | ConvertFrom-Json
Check 'initialize echoes id and version' ($i.id -eq 'a' -and $i.result.protocolVersion -eq '2025-06-18')
Check 'notification gets 202 without body' ((Raw @{ jsonrpc = '2.0'; method = 'notifications/initialized' }) -eq '202 ')
$t = ((Raw @{ jsonrpc = '2.0'; id = 2; method = 'tools/list' }).Substring(4) | ConvertFrom-Json).result.tools
Check '8 tools, all read only, plain text inputs' ($t.Count -eq 8 -and -not ($t | Where-Object { -not $_.annotations.readOnlyHint -or ($_.inputSchema.properties.PSObject.Properties.Value.type | Where-Object { $_ -ne 'string' }) }))
Check 'bad JSON, method and tool give protocol errors' ([Fake]::Ask('{', '') -match '-32700' -and (Raw @{ id = 1; method = 'zz' }) -match '-32601' -and (Raw @{ id = 1; method = 'tools/call'; params = @{ name = 'lock' } }) -match '-32602')

$W['breachedaccount/ann%40contoso.com'] = '200 [{"Name":"Shop","Title":"Shop <b>x</b>","BreachDate":"2026-01-02","DataClasses":["Passwords"],"IsStealerLog":true}]'
$r = Tool check_email @{ email = 'Ann@contoso.com' }; Check 'email: malware first, link to app' ($r.breaches_found -eq 1 -and $r.breaches[0].risk -match 'ACT NOW' -and $r.breaches[0].source -notmatch '<' -and $r.open_blast_map -match 'blast=ann%40contoso.com')
$r = Tool check_email @{ email = 'bob@contoso.com' }; Check 'email: 404 is no breach, without a promise' ($r.breaches_found -eq 0 -and $r.next_step -match 'not prove' -and -not $script:bad)
$W['breachedaccount/eve'] = '401 {}'; $r = Tool check_email @{ email = 'eve@contoso.com' }; Check 'email: refused key is not clean' ($script:bad -and $r.not_checked)
$r = Tool check_email @{ email = 'ann@contoso.com' } ''; Check 'email: no key is not clean' ($script:bad)
$W['subscribeddomains'] = '200 [{"DomainName":"contoso.com"}]'; $W['breacheddomain/contoso.com'] = '200 {"ann":["Shop"],"bob":["News"]}'; $W['api/v3/breaches'] = '200 [{"Name":"Shop","BreachDate":"2026-01-02","DataClasses":["Passwords"],"IsStealerLog":true},{"Name":"News","BreachDate":"2026-03-02","DataClasses":["Email addresses"]}]'
$r = Tool check_domain @{ domain = 'https://www.Contoso.com/' }; Check 'domain: urgent first' ($r.addresses_in_breaches -eq 2 -and $r.with_password -eq 1 -and $r.most_urgent[0].email -eq 'ann@contoso.com')
$null = Tool check_domain @{ domain = 'other.com' }; Check 'domain: not verified is not clean' ($script:bad)

$W['hudsonrock'] = '200 {"employees":2,"last_employee_compromised":"2026-12-01T10:00:00.000Z"}'
$r = Tool check_dark_web @{ domain = 'contoso.com'; company = 'Contoso' }; Check 'dark web: counts, and leak sites are said to be not read' ($r.staff_computers_in_malware_logs -eq 2 -and $r.latest_staff_computer -eq '2026-12-01' -and $r.NOT_checked[0] -match 'ransomware' -and $null -eq $r.ransomware_mentions)
Check 'dark web: the tracker with closed terms is not used' (-not ((Get-Content (Join-Path $PSScriptRoot '../connector/blast-map-mcp.csx') -Raw) -match 'ransomware\.live'))
foreach ($x in '500 x', '200 {"message":"moved"}', '200 {"employees":"many"}') { $W['hudsonrock'] = $x; $null = Tool check_dark_web @{ domain = 'contoso.com'; company = 'Contoso' }; Check "dark web: unclear answer is not clean ($x)" ($script:bad) }

$W['api.ipapi.is'] = '200 {"is_tor":false,"is_vpn":true,"is_proxy":false,"is_datacenter":true,"vpn":{"service":"NordVPN"},"abuse":{"email":"a@b.c"}}'
$r = Tool check_address @{ ip = '8.8.8.8' }; Check 'address: VPN' ($r.verdict -match 'VPN NordVPN' -and $r.abuse_contact -eq 'a@b.c')
$W['api.ipapi.is'] = '200 {"company":{"name":"X"}}'; $r = Tool check_address @{ ip = '8.8.8.8' }; Check 'address: no flags is not "no VPN"' ($r.verdict -match 'Not checked')
foreach ($x in '10.0.0.1', '100.64.1.1', 'fe80::1', 'x') { $null = Tool check_address @{ ip = $x }; Check "address: $x is not sent" ($script:bad) }

$W['dns.google'] = '200 {"Status":3}'; $W['name=contoso.net'] = '200 {"Status":0,"Answer":[{"type":2}]}'; $W['name=contoso.org'] = '500 '
$r = Tool find_fake_websites @{ domain = 'contoso.com' }; Check 'websites: taken and unclear' ("$($r.registered)" -eq 'contoso.net' -and $r.names_not_checked -eq 1)
$W['search.brave.com'] = '200 {"web":{"results":[]}}'; $W['site%3Ainstagram.com'] = '200 {"web":{"results":[{"url":"https://www.instagram.com/contoso_support/"},{"url":"https://evil.com/contoso"}]}}'
$r = Tool find_fake_accounts @{ brand = 'Contoso' }; Check 'accounts: only real network pages' (@($r.pages_from_outside).Count -eq 1 -and $r.pages_from_outside[0].common_trick)

$new = (Get-Date).ToUniversalTime().AddDays(-3).ToString('yyyy-MM-dd'); $W['rdap.org/domain/'] = "200 {`"events`":[{`"eventAction`":`"registration`",`"eventDate`":`"2011-01-01T00:00:00Z`"}]}"; $W['rdap.org/domain/c0ntoso.com'] = "200 {`"events`":[{`"eventAction`":`"registration`",`"eventDate`":`"${new}T00:00:00Z`"}]}"
$r = Tool check_suspicious_message @{ message = 'Urgent: pay at https://c0ntoso.com/pay now'; company_domain = 'contoso.com' }; Check 'scam: new lookalike' ($r.verdict -match 'LIKELY' -and "$($r.websites[0].signs)" -match '3 day' -and "$($r.websites[0].signs)" -match 'Looks like')
$r = Tool check_suspicious_message @{ message = '<a href="https://evil.example/x">www.mybank.com</a>' }; Check 'scam: shown and real link differ' ($r.verdict -match 'LIKELY')
$r = Tool check_suspicious_message @{ message = 'Lunch? https://intranet.contoso.com/menu and https://www.bbc.co.uk/news'; company_domain = 'contoso.com' }; Check 'scam: normal message is not called a scam' ($r.verdict -match '^No clear' )
Check 'scam: the links themselves are never opened' (-not ([Fake]::Sent | Where-Object { $_ -match '^https://(c0ntoso|evil|www\.bbc|intranet)' }))
foreach ($s in 'leaked_password', 'malware_login', 'unknown_sign_in', 'no_password_leaked', 'fake_website', 'fake_account', 'company_on_leak_site', 'scam_message') { $r = Tool make_action_plan @{ situation = $s }; if ($script:bad -or $r.steps_in_order.Count -lt 3) { Check "plan $s" $false } }
$r = Tool make_action_plan @{ situation = 'malware_login' }; Check 'plan: malware cleans the device before the password' ($r.steps_in_order[0] -match 'Disconnect')
"# $script:n checks, $script:fail failed"; exit $script:fail
