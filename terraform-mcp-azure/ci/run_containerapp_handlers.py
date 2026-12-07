"""Run the recorded `az containerapp ...` calls through the REAL Azure CLI command code (validators + handlers),
against an in-memory stand-in for Azure Resource Manager. Nothing leaves this machine.

ci/validate_az_commands.py stops after argument parsing. This goes one step further for the commands that have never
run against Azure from these scripts: the CLI's own validators and its custom code run, and the request bodies it
would send are checked (identity, registry, secrets, environment variables, ingress, auth config, job template).

Input: one argument per scenario - the fake az log(s) of consecutive script runs, comma separated (first run, re-run).
ci/test-deploy-script.sh keeps them when HANDLER_LOG_DIR is set; ci/validate-az-commands.sh does all of it:
  AZ_PYTHON=.azcli/bin/python ci/validate-az-commands.sh
It cannot catch: what the real service answers (quotas, image pull, container start, replication delays)."""
import contextlib
import io
import json
import os
import re
import sys
import base64
import subprocess
import tempfile
import warnings

warnings.simplefilter("ignore")
SUB = "11111111-1111-1111-1111-111111111111"
cfg = tempfile.mkdtemp(prefix="azcfg-")
os.environ["AZURE_CONFIG_DIR"] = cfg
os.environ["AZURE_CORE_COLLECT_TELEMETRY"] = "no"
os.environ["AZURE_EXTENSION_USE_DYNAMIC_INSTALL"] = "no"
os.environ["AZURE_EXTENSION_DIR"] = tempfile.mkdtemp(prefix="azext-")
with open(os.path.join(cfg, "azureProfile.json"), "w", encoding="utf-8") as f:
    json.dump({"installationId": "0", "subscriptions": [{
        "id": SUB, "name": "ci", "state": "Enabled", "isDefault": True, "tenantId": "22222222-2222-2222-2222-222222222222",
        "environmentName": "AzureCloud", "user": {"name": "ci@example.com", "type": "user"}, "managedByTenants": []}]}, f)

from azure.cli.core import get_default_cli  # noqa: E402
from azure.cli.core.azclierror import HTTPError  # noqa: E402
import azure.cli.command_modules.containerapp._clients as clients  # noqa: E402
import azure.cli.command_modules.containerapp._utils as utils  # noqa: E402

STORE: dict[str, dict] = {}
SENT: list[tuple[str, str, dict | None]] = []


class Resp:
    def __init__(self, status, body=None, headers=None):
        self.status_code, self._body, self.headers = status, body, headers or {}
        self.text = "" if body is None else json.dumps(body)
        self.ok = status < 400
        self.reason = "fake"

    def json(self):
        return self._body


def merge(dst, src):
    for k, v in src.items():
        if isinstance(v, dict) and isinstance(dst.get(k), dict):
            merge(dst[k], v)
        else:
            dst[k] = v
    return dst


def fake_send(cli_ctx, method, url, headers=None, uri_parameters=None, body=None, **kw):
    path = re.sub(r"^https://[^/]+", "", url).split("?")[0].rstrip("/")
    key = path.lower()
    data = json.loads(body) if body else None
    SENT.append((method, path, data))
    name = path.rsplit("/", 1)[-1]
    if method == "GET":
        if key.endswith("/workloadprofilestates"):
            return Resp(200, {"value": [{"name": "Consumption", "properties": {}}]})
        if key in STORE:
            return Resp(200, json.loads(json.dumps(STORE[key])))
        raise HTTPError(f"Not Found({{\"error\":{{\"code\":\"ResourceNotFound\",\"message\":\"{name} not found\"}}}})", Resp(404, {}))
    if method == "POST" and key.endswith("/listsecrets"):
        parent = key[: -len("/listsecrets")]
        return Resp(200, {"value": STORE.get(parent, {}).get("_secrets", [])})
    if method in ("PUT", "PATCH"):
        current = STORE.get(key, {}) if method == "PATCH" or key in STORE else {}
        new = merge(json.loads(json.dumps(current)), data) if method == "PATCH" else data
        new.setdefault("properties", {})
        new.update(id=path, name=name)
        new.setdefault("location", current.get("location", "eastus2"))
        new["properties"]["provisioningState"] = "Succeeded"
        conf = new["properties"].get("configuration") or {}
        if conf.get("secrets"):
            new["_secrets"] = [s for s in conf["secrets"]]
        elif current.get("_secrets") and method == "PATCH":
            new["_secrets"] = current["_secrets"]
        if "/containerapps/" in key and "/authconfigs/" not in key and (conf.get("ingress") or {}).get("targetPort"):
            conf["ingress"]["fqdn"] = f"{name}.fake.eastus2.azurecontainerapps.io"
        if "/managedenvironments/" in key:
            new["properties"].setdefault("workloadProfiles", [{"name": "Consumption", "workloadProfileType": "Consumption"}])
        STORE[key] = new
        return Resp(200, json.loads(json.dumps(new)))
    raise AssertionError(f"request not expected: {method} {path}")


clients.send_raw_request = fake_send
utils._is_resource_provider_registered = lambda *a, **k: True
utils._ensure_location_allowed = lambda *a, **k: None
utils.validate_environment_location = lambda cmd, location, *a, **k: location
for mod_name in ("containerapp_decorator", "containerapp_env_decorator", "containerapp_job_decorator", "custom", "_utils"):
    mod = sys.modules.get(f"azure.cli.command_modules.containerapp.{mod_name}") or __import__(
        f"azure.cli.command_modules.containerapp.{mod_name}", fromlist=["x"])
    for fn, repl in (("create_acrpull_role_assignment", lambda *a, **k: None), ("_ensure_location_allowed", lambda *a, **k: None),
                     ("validate_environment_location", lambda cmd, location, *a, **k: location),
                     ("_validate_subscription_registered", lambda *a, **k: None), ("register_provider_if_needed", lambda *a, **k: None)):
        if hasattr(mod, fn):
            setattr(mod, fn, repl)

import copy  # noqa: E402
import azure.cli.command_modules.containerapp._models as models  # noqa: E402

# Every az call is its own process in real life. Here they share one, and the CLI's code changes some of its
# module-level request templates in place - so they are put back before every call.
PRISTINE = {k: copy.deepcopy(v) for k, v in vars(models).items() if isinstance(v, (dict, list)) and not k.startswith("_")}


def reset_models():
    for k, v in PRISTINE.items():
        cur = getattr(models, k)
        cur.clear()
        cur.update(copy.deepcopy(v)) if isinstance(cur, dict) else cur.extend(copy.deepcopy(v))


def body_of(kind, name):
    return STORE.get(f"/subscriptions/{SUB}/resourcegroups/rg-aztfmcp/providers/microsoft.app/{kind}/{name}".lower())


failed, ran = [], 0


def run_scenario(label, files):
    """One scenario = the az calls of one or more consecutive script runs against the same (initially empty) subscription."""
    global ran
    STORE.clear()
    SENT.clear()

    def check(what, ok):
        if not ok:
            failed.append(f"[{label}] request body check failed: {what}")

    calls = []
    for path in files:
        for line in open(path, encoding="utf-8"):
            line = line.strip()
            if line:
                args = json.loads(line)
                if args[:1] == ["containerapp"] and "-h" not in args and "--help" not in args:
                    calls.append(args)
    for args in calls:
        reset_models()
        words = []
        for a in args:
            if a.startswith("-"):
                break
            words.append(a)
        is_show = words[-1] == "show"
        out, err = io.StringIO(), io.StringIO()
        try:
            with contextlib.redirect_stderr(err), contextlib.redirect_stdout(out):
                code = get_default_cli().invoke(list(args), out_file=out)
        except SystemExit as e:
            code = e.code
        except Exception as e:  # noqa: BLE001
            err.write(f"{type(e).__name__}: {e}")
            code = 1
        if code not in (0, None):
            if is_show:
                continue      # the scripts use "show" as an existence test
            failed.append(f"[{label}] az {' '.join(args)[:260]}\n     exit {code}: {' '.join(err.getvalue().split())[:500]}")
        else:
            ran += 1
    if os.environ.get("HANDLER_DEBUG"):
        for m, p, d in SENT:
            if m != "GET":
                print("SENT", label, m, p.rsplit("providers/", 1)[-1], json.dumps(d)[:int(os.environ["HANDLER_DEBUG"])])

    for app_name, identity in (("ca-aztfmcp-approval", "id-aztfmcp-apply"), ("ca-aztfmcp", "id-aztfmcp-plan")):
        app = body_of("containerApps", app_name)
        check(f"{app_name} was created", app is not None)
        if not app:
            continue
        conf, tpl = app["properties"]["configuration"], app["properties"]["template"]
        ids = [k.lower() for k in (app.get("identity") or {}).get("userAssignedIdentities", {})]
        check(f"{app_name}: user-assigned identity {identity} only", len(ids) == 1 and ids[0].endswith(identity) and app["identity"]["type"] == "UserAssigned")
        reg = (conf.get("registries") or [{}])[0]
        check(f"{app_name}: one registry, pulled with the identity, no password",
              len(conf.get("registries") or []) == 1 and (reg.get("identity") or "").lower().endswith(identity) and not reg.get("passwordSecretRef"))
        check(f"{app_name}: ingress on 8080", int(conf["ingress"]["targetPort"]) == 8080 and conf["ingress"].get("transport") == "http")
        c = tpl["containers"][0]
        check(f"{app_name}: the image's own start command is used", not c.get("command") and not c.get("args"))
        env = {e["name"]: e for e in c.get("env", [])}
        check(f"{app_name}: AZURE_CLIENT_ID set", bool(env.get("AZURE_CLIENT_ID", {}).get("value")))
        check(f"{app_name}: ENVIRONMENTS_B64 decodes", bool(env.get("ENVIRONMENTS_B64", {}).get("value")) and
              isinstance(json.loads(base64.b64decode(env["ENVIRONMENTS_B64"]["value"])), dict))
        check(f"{app_name}: termination grace period 600", tpl.get("terminationGracePeriodSeconds") == 600)
        secrets = {s["name"] for s in app.get("_secrets", [])}
        for e in env.values():
            if e.get("secretRef"):
                check(f"{app_name}: secret '{e['secretRef']}' referenced by {e['name']} exists", e["secretRef"] in secrets)
        if app_name == "ca-aztfmcp" and "CONNECTOR_AUTH" in env:
            check("front-end: connector secret is a secret reference", env.get("CONNECTOR_CLIENT_SECRET", {}).get("secretRef") == "connector-secret")
            check("front-end: facade state key is a secret reference", env.get("FACADE_STATE_KEY", {}).get("secretRef") == "facade-state-key")
            check("front-end: PUBLIC_BASE_URL is its own address", re.fullmatch(r"https://[a-z0-9.-]+", env.get("PUBLIC_BASE_URL", {}).get("value", "")) is not None)
    auth = body_of("containerApps", "ca-aztfmcp/authConfigs/current")
    check("auth config written", auth is not None)
    if auth:
        p = auth["properties"]
        aad = p["identityProviders"]["azureActiveDirectory"]
        check("auth: enabled", p["platform"]["enabled"] is True)
        check("auth: unauthenticated action set", p["globalValidation"].get("unauthenticatedClientAction") in ("AllowAnonymous", "Return401"))
        check("auth: v2.0 issuer of the tenant", re.fullmatch(r"https://login\.microsoftonline\.com/[0-9a-f-]{36}/v2\.0", aad["registration"]["openIdIssuer"]) is not None)
        check("auth: two allowed audiences (GUID and api://GUID)", len(aad["validation"]["allowedAudiences"]) == 2 and aad["validation"]["allowedAudiences"][1].startswith("api://"))
    for job_name, role, identity in (("caj-aztfmcp-reaper", "approval", "id-aztfmcp-apply"), ("caj-aztfmcp-drift", "frontend", "id-aztfmcp-plan")):
        job = body_of("jobs", job_name)
        if not job:
            continue        # only scenarios with -EnableScheduledJobs create them
        c = job["properties"]["template"]["containers"][0]
        env = {e["name"]: e for e in c.get("env", [])}
        check(f"{job_name}: runs 'python server.py job ...'", c.get("command") == ["python"] and c.get("args", [])[:2] == ["server.py", "job"])
        check(f"{job_name}: schedule trigger", job["properties"]["configuration"]["triggerType"].lower() == "schedule" and
              bool(job["properties"]["configuration"]["scheduleTriggerConfig"]["cronExpression"]))
        check(f"{job_name}: role {role}", env.get("TFMCP_ROLE", {}).get("value") == role)
        check(f"{job_name}: identity {identity}", [k for k in job["identity"]["userAssignedIdentities"]][0].lower().endswith(identity))
        check(f"{job_name}: no reference to a secret the job does not have", not [e for e in env.values() if e.get("secretRef")])
        check(f"{job_name}: no OAuth facade settings (a job serves no requests and has no connector secret)", "CONNECTOR_AUTH" not in env)
        # the job starts the same server.py: its settings must load from exactly these variables
        if SERVER_DIR:
            plain = {k: v.get("value", "") for k, v in env.items()}
            r = subprocess.run([sys.executable, "-c", "import sys; sys.path.insert(0, sys.argv[1]); from tfmcp.config import Settings; import os; Settings.from_env()",
                                SERVER_DIR], env={**plain, "PATH": os.environ.get("PATH", "")}, capture_output=True, text=True)
            check(f"{job_name}: server settings load from the job's variables ({r.stderr.strip().splitlines()[-1] if r.returncode else 'ok'})", r.returncode == 0)


SERVER_DIR = os.environ.get("TFMCP_SERVER_DIR", "")     # optional: also load the server's Settings from the job variables
for i, arg in enumerate(sys.argv[1:], 1):
    files = arg.split(",")
    run_scenario(" + ".join(os.path.splitext(os.path.basename(f))[0] for f in files), files)

for f in failed:
    print("HANDLER FAILURE", f)
print(f"{ran} az containerapp calls ran through the real CLI command code, {len(failed)} problem(s)")
sys.exit(1 if failed else 0)
