# Compiles the connector scripts the way Power Platform does: .NET Standard 2.0, and all its documented namespaces imported at once.
# https://learn.microsoft.com/connectors/custom-connectors/write-code   Run: pwsh tests/compile.test.ps1 (downloads reference files from nuget.org)
param([string]$Cache = (Join-Path ([IO.Path]::GetTempPath()) 'occ-netstandard-refs'))
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
$packages = @(@('netstandard.library', '2.0.3', 'build/netstandard2.0/ref'), @('newtonsoft.json', '13.0.3', 'lib/netstandard2.0'), @('microsoft.extensions.logging.abstractions', '2.1.1', 'lib/netstandard2.0'), @('system.drawing.common', '4.7.0', 'ref/netstandard2.0'))
$refs = foreach ($p in $packages) {
  $dir = Join-Path $Cache "$($p[0]).$($p[1])"
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force $Cache | Out-Null; $z = "$dir.zip"; Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/$($p[0])/$($p[1])/$($p[0]).$($p[1]).nupkg" -OutFile $z; Expand-Archive $z $dir }
  Get-ChildItem (Join-Path $dir $p[2]) -Filter *.dll | ForEach-Object { [Microsoft.CodeAnalysis.MetadataReference]::CreateFromFile($_.FullName) }
}
$usings = 'System', 'System.Collections', 'System.Collections.Generic', 'System.Diagnostics', 'System.IO', 'System.IO.Compression', 'System.Linq', 'System.Net', 'System.Net.Http', 'System.Net.Http.Headers', 'System.Net.Security', 'System.Security.Authentication', 'System.Security.Cryptography', 'System.Text', 'System.Text.RegularExpressions', 'System.Threading', 'System.Threading.Tasks', 'System.Web', 'System.Xml', 'System.Xml.Linq', 'System.Drawing', 'System.Drawing.Drawing2D', 'System.Drawing.Imaging', 'Microsoft.Extensions.Logging', 'Newtonsoft.Json', 'Newtonsoft.Json.Linq'
$base = (($usings | ForEach-Object { "using $_;" }) -join "`n") + "`n" + @'
public interface IScriptContext { string CorrelationId { get; } string OperationId { get; } HttpRequestMessage Request { get; } ILogger Logger { get; } Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken); }
public abstract class ScriptBase { public IScriptContext Context { get; } public CancellationToken CancellationToken { get; } public static StringContent CreateJsonContent(string serializedJson) { return null; } public abstract Task<HttpResponseMessage> ExecuteAsync(); }
'@
$parse = [Microsoft.CodeAnalysis.CSharp.CSharpParseOptions]::new([Microsoft.CodeAnalysis.CSharp.LanguageVersion]::CSharp7_3)
$opt = [Microsoft.CodeAnalysis.CSharp.CSharpCompilationOptions]::new([Microsoft.CodeAnalysis.OutputKind]::DynamicallyLinkedLibrary)
$fail = 0
foreach ($f in Get-ChildItem (Join-Path $PSScriptRoot '../connector') -Filter *.csx) {
  $code = (($usings | ForEach-Object { "using $_;" }) -join "`n") + "`n#line 1 `"$($f.Name)`"`n" + (Get-Content -Raw $f.FullName)
  $trees = [Microsoft.CodeAnalysis.SyntaxTree[]]@($base, $code | ForEach-Object { [Microsoft.CodeAnalysis.CSharp.CSharpSyntaxTree]::ParseText([string]$_, $parse) })
  $c = [Microsoft.CodeAnalysis.CSharp.CSharpCompilation]::Create('x', $trees, [Microsoft.CodeAnalysis.MetadataReference[]]$refs, $opt)
  $bad = @($c.GetDiagnostics() | Where-Object { $_.Severity -eq 'Error' })
  if ($bad) { $fail++; "not ok $($f.Name)"; $bad | Select-Object -First 10 | ForEach-Object { "   $_" } } else { "ok $($f.Name)" }
}
if ($fail) { exit 1 }
