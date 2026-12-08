"""v2.3.10: the front-end seeds an empty state (create-only) so that ``terraform init`` never has to lock or
write the state container, and the executor refuses a state the front-end filled with resources."""
import json
import os
import pathlib
import shutil
import subprocess

import pytest

from conftest import ALICE, World
from tfmcp.storage import BlobStore, Conflict, Forbidden, MemoryStore

KEY = "dev/demo.tfstate"
CRAFTED = {"version": 4, "serial": 7, "lineage": "11111111-2222-3333-4444-555555555555", "outputs": {},
           "resources": [{"mode": "managed", "type": "azurerm_storage_account", "name": "victim",
                          "provider": 'provider["registry.terraform.io/hashicorp/azurerm"]', "instances": [{"attributes": {"id": "/x"}}]}]}


def test_first_plan_seeds_an_empty_state_before_init_and_never_overwrites(world):
    assert not world.state.exists(KEY)
    world.plan()
    seed = json.loads(world.state.get(KEY)[0])
    assert seed["version"] == 4 and seed["serial"] == 0 and seed["resources"] == [] and seed["outputs"] == {}
    assert len(seed["lineage"]) == 36 and "terraform_version" not in seed
    assert world.events("state_seeded")[0]["deployment"] == "demo" and world.tf.commands()[0] == "init"
    world.plan()                                                      # second plan: the blob is left alone
    assert json.loads(world.state.get(KEY)[0])["lineage"] == seed["lineage"] and len(world.events("state_seeded")) == 1
    world.plan(name="other")
    assert json.loads(world.state.get("dev/other.tfstate")[0])["lineage"] != seed["lineage"]   # a fresh lineage each time


class CreateOnlyStore(MemoryStore):
    """The front-end's view of 'tfstate': read + create. Any other write is refused like Azure does (403)."""

    def __init__(self, can_create=True):
        super().__init__()
        self.can_create = can_create
        self.writes = []

    def put(self, key, data, *, if_match=None, if_none_match=False):
        self.writes.append((key, if_none_match))
        if not if_none_match or not self.can_create or key in self._data:
            raise Forbidden(f"{key}: AuthorizationPermissionMismatch")
        return super().put(key, data, if_none_match=True)

    def delete(self, key, *, if_match=None):
        raise Forbidden(key)


def test_seeding_only_needs_create_permission(world):
    store = CreateOnlyStore()
    world.svc.state = store
    world.plan()
    world.plan()
    assert store.writes == [(KEY, True)]                              # one conditional create, nothing else, ever


def test_missing_role_gives_an_actionable_error(world):
    world.svc.state = CreateOnlyStore(can_create=False)
    op = world.svc.plan_deployment(ALICE, "storage-account", "demo", None, "dev")
    assert op["status"] == "failed" and "init" not in world.tf.commands()
    for text in ("Azure Terraform MCP State seed", "Install.cmd", "few minutes", "tfstate"):
        assert text in op["error"]
    assert world.events("state_seed_refused")


def test_lost_race_is_not_an_error(world):
    class Racy(CreateOnlyStore):
        def put(self, key, data, *, if_match=None, if_none_match=False):
            MemoryStore.put(self, key, b'{"version":4,"serial":0,"lineage":"x","resources":[]}')   # the other replica wins
            if os.environ.get("RACE_AS_CONFLICT"):
                raise Conflict(key)
            raise Forbidden(key)                                      # create-only role: an existing blob answers 403

    for flag in ("", "1"):
        os.environ["RACE_AS_CONFLICT"] = flag
        try:
            w = World()
            w.svc.state = Racy()
            w.plan()
        finally:
            os.environ.pop("RACE_AS_CONFLICT")


def test_executor_refuses_a_state_with_resources_that_no_apply_wrote(world):
    """A compromised front-end pre-creates a state full of resources for a name nobody has deployed yet."""
    world.state.put(KEY, json.dumps(CRAFTED).encode(), if_none_match=True)
    plan = world.plan()
    world.approve(ALICE, plan["plan_id"])
    op = world.svc.apply_plan(ALICE, plan["plan_id"])
    assert op["status"] == "failed" and "already contains resources" in op["error"] and "apply" not in world.tf.commands()
    assert any("no apply ever ran" in e["reason"] for e in world.events("apply_refused"))
    # the marker lives in the control store, which the front-end cannot write: a forged deployment record does not help
    world.data.put_json("deployments/dev/demo.json", {"environment": "dev", "deployment": "demo", "status": "active",
                                                      "template": "storage-account", "owner_oid": ALICE.oid, "tfvars": {}})
    world.data.put_json("history/dev/demo/1-x.json", {"action": "apply"})
    plan = world.plan()
    world.approve(ALICE, plan["plan_id"])
    assert world.svc.apply_plan(ALICE, plan["plan_id"])["status"] == "failed" and "apply" not in world.tf.commands()


def test_state_marker_follows_the_deployment_lifecycle(world):
    world.apply(ALICE, world.plan()["plan_id"])
    assert world.control.get_json("applied/dev/demo.json")["plan_id"]
    world.state.put(KEY, json.dumps(CRAFTED).encode())                # what a real apply leaves behind: resources
    world.apply(ALICE, world.plan(variables={"replication_type": "GRS"})["plan_id"])      # update: allowed
    op = world.svc.plan_destroy(ALICE, "demo", "dev")
    world.apply(ALICE, op["result"]["plan_id"])
    assert not world.control.exists("applied/dev/demo.json") and not world.state.exists(KEY)
    world.state.put(KEY, json.dumps(CRAFTED).encode(), if_none_match=True)     # the freed name is seeded with a crafted state
    plan = world.plan()
    world.approve(ALICE, plan["plan_id"])
    assert "already contains resources" in world.svc.apply_plan(ALICE, plan["plan_id"])["error"]


def test_upgrade_baseline_trusts_states_that_existed_before_this_version():
    w = World()
    assert w.control.get_json("applied-baseline.json")["states"] == 0          # fresh install: nothing to mark
    w.control.delete("applied-baseline.json")                                  # as on an install made by 2.3.9
    w.state.put("dev/old.tfstate", json.dumps(CRAFTED).encode())
    w.state.put("dev/empty.tfstate", json.dumps({**CRAFTED, "resources": []}).encode())
    assert w.svc._baseline_state_markers() is True
    assert w.control.get_json("applied/dev/old.json")["baseline"] is True and not w.control.exists("applied/dev/empty.json")
    w.state.put("dev/late.tfstate", json.dumps(CRAFTED).encode())              # created after the baseline: not trusted
    assert w.svc._baseline_state_markers() is True and not w.control.exists("applied/dev/late.json")
    w.svc._check_state_provenance("dev", "old")
    with pytest.raises(Exception, match="already contains resources"):
        w.svc._check_state_provenance("dev", "late")


def test_executor_pins_a_missing_state_before_apply(world):
    """No blob at apply time: the executor creates the empty state itself, so nothing can be slipped in afterwards."""
    plan = world.plan()
    world.state.delete(KEY)
    world.apply(ALICE, plan["plan_id"])
    assert json.loads(world.state.get(KEY)[0])["resources"] == []
    with pytest.raises(Conflict):
        world.state.put(KEY, json.dumps(CRAFTED).encode(), if_none_match=True)


def test_drift_never_seeds_a_lost_state(world):
    world.apply(ALICE, world.plan()["plan_id"])
    world.state.delete(KEY)
    op = world.svc.detect_drift(ALICE, "demo", "dev")
    assert op["status"] == "failed" and "state" in op["error"] and "missing" in op["error"] and not world.state.exists(KEY)


def test_blobstore_maps_403_to_forbidden_and_creates_conditionally():
    from azure.core.exceptions import HttpResponseError, ResourceExistsError

    class Blob:
        def __init__(self, error=None):
            self.error, self.kwargs = error, None

        def upload_blob(self, data, **kwargs):
            self.kwargs = kwargs
            if self.error:
                raise self.error
            return {"etag": '"1"'}

        def exists(self):
            return True

    class Container:
        def __init__(self, blob):
            self.blob = blob

        def get_blob_client(self, key):
            return self.blob

    ok = Blob()
    assert BlobStore(Container(ok)).put("k", b"x", if_none_match=True) == '"1"' and ok.kwargs == {"overwrite": False}
    assert BlobStore(Container(ok)).exists("k") is True
    denied = HttpResponseError(message="AuthorizationPermissionMismatch")
    denied.status_code = 403
    with pytest.raises(Forbidden):
        BlobStore(Container(Blob(denied))).put("k", b"x", if_none_match=True)
    with pytest.raises(Conflict):
        BlobStore(Container(Blob(ResourceExistsError(message="BlobAlreadyExists")))).put("k", b"x", if_none_match=True)


TERRAFORM = os.environ.get("TERRAFORM_BIN") or shutil.which("terraform")


@pytest.mark.skipif(not TERRAFORM, reason="needs the terraform binary (set TERRAFORM_BIN)")
def test_real_terraform_accepts_the_seed_and_keeps_its_lineage(world, tmp_path: pathlib.Path):
    """The exact bytes the server seeds are a state Terraform reads, plans against and continues (same lineage)."""
    world.plan()
    seed = world.state.get(KEY)[0]
    (tmp_path / "main.tf").write_text('resource "terraform_data" "x" {\n  input = "a"\n}\n')
    (tmp_path / "terraform.tfstate").write_bytes(seed)
    env = {**os.environ, "TF_IN_AUTOMATION": "1", "CHECKPOINT_DISABLE": "1"}

    def tf(*args):
        return subprocess.run([TERRAFORM, *args], cwd=tmp_path, env=env, capture_output=True, text=True, timeout=120)

    assert tf("init", "-input=false", "-no-color").returncode == 0
    plan = tf("plan", "-input=false", "-no-color", "-lock=false", "-out=tfplan", "-detailed-exitcode")
    assert plan.returncode == 2, plan.stdout + plan.stderr
    assert (tmp_path / "terraform.tfstate").read_bytes() == seed              # init + plan wrote nothing
    applied = tf("apply", "-input=false", "-no-color", "tfplan")
    assert applied.returncode == 0, applied.stdout + applied.stderr
    after = json.loads((tmp_path / "terraform.tfstate").read_text())
    assert after["lineage"] == json.loads(seed)["lineage"] and after["serial"] > 0 and len(after["resources"]) == 1
