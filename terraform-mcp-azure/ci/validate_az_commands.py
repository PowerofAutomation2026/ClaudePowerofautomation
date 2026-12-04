"""Parse every recorded az invocation with the REAL Azure CLI argument parser (no login, no network, nothing runs).

Input: files with one JSON array of az arguments per line - what the fake az (ci/fake-az/az) records while
ci/test-deploy-script.sh and ci/test-installer.sh drive the PowerShell scripts through their scenarios.
Run with the Python that has azure-cli installed (see ci/validate-az-commands.sh).

It catches: unknown commands, unknown / renamed flags, missing required flags, invalid choices, wrong value counts.
It cannot catch: wrong --query paths, wrong JSON bodies, service-side behaviour, and anything in a code path the
scenarios do not execute. Commands of an extension that is not installed are reported as SKIPPED, not as OK."""
import contextlib
import io
import json
import os
import sys
import tempfile
import warnings

warnings.simplefilter("ignore")
os.environ.setdefault("AZURE_CONFIG_DIR", tempfile.mkdtemp(prefix="azcfg-"))
os.environ["AZURE_CORE_COLLECT_TELEMETRY"] = "no"
os.environ["AZURE_EXTENSION_USE_DYNAMIC_INSTALL"] = "no"

from azure.cli.core import get_default_cli  # noqa: E402
from azure.cli.core.commands import AzCliCommandInvoker  # noqa: E402


class Parsed(BaseException):  # BaseException: the CLI's own error handler must not swallow it
    pass


def _stop(self, parsed_ns):  # reached only after argparse accepted the command line
    raise Parsed()


AzCliCommandInvoker._validation = _stop
NEVER = {("login",), ("logout",), ("extension", "add"), ("extension", "remove"), ("upgrade",), ("config", "set")}
dummy = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
dummy.write("{}")
dummy.close()


def words(args):
    out = []
    for a in args:
        if a.startswith("-"):
            break
        out.append(a)
    return tuple(out)


def signature(args):
    return (words(args), tuple(sorted({a for a in args if a.startswith("-") and not a.lstrip("-").replace(".", "").isdigit()})))


seen, bad, skipped, ok = {}, [], [], 0
for path in sys.argv[1:]:
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if line:
            args = json.loads(line)
            seen.setdefault(signature(args), args)
for sig, args in sorted(seen.items()):
    w = sig[0]
    if any(w[:len(n)] == n for n in NEVER):
        skipped.append((args, "not parsed on purpose (would act on this machine)"))
        continue
    args = [("@" + dummy.name if a.startswith("@") and len(a) > 1 else a) for a in args]
    err = io.StringIO()
    code = None
    try:
        with contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
            code = get_default_cli().invoke(args, out_file=io.StringIO())
    except Parsed:
        ok += 1
        continue
    except SystemExit as e:
        code = e.code
    except Exception as e:  # noqa: BLE001
        err.write(f"{type(e).__name__}: {e}")
    text = " ".join(err.getvalue().split())
    if "is not in the" in text and "command group" in text and w[:1] == ("containerapp",):
        skipped.append((args, "containerapp extension is not installed in this CLI"))
    elif "--help" in sig[1] or "-h" in sig[1]:
        ok += 1
    else:
        bad.append((args, code, text[:600]))
for args, why in skipped:
    print(f"SKIPPED  az {' '.join(words(args))}  ({why})")
for args, code, text in bad:
    print(f"MISMATCH az {' '.join(args)[:300]}\n         exit {code}: {text}")
print(f"{ok} distinct az command lines accepted by the real parser, {len(skipped)} skipped, {len(bad)} rejected")
sys.exit(1 if bad else 0)
