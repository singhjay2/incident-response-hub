import os
import sys

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))
from backend.app.main import create_app  # noqa: E402

ADMIN, LEAD, RESP, VIEWER = "dana", "priya", "tom", "leo"


@pytest.fixture()
def client(tmp_path):
    app = create_app(str(tmp_path / "t.db"))
    with TestClient(app) as c:
        yield c


def H(user):
    return {"X-User-Id": user}


def new_incident(c, user=RESP, **kw):
    body = {"title": "DB down", "systemId": "db", "severity": "SEV2", **kw}
    r = c.post("/api/incidents", json=body, headers=H(user))
    assert r.status_code == 201, r.text
    return r.json()["id"]


# ------------------------------------------------------------ auth + public
def test_requires_user_header(client):
    assert client.get("/api/teams").status_code == 401
    assert client.get("/api/teams", headers=H("nobody")).status_code == 401
    assert client.get("/api/teams", headers=H(VIEWER)).status_code == 200


def test_public_endpoints_open_and_status_hides_internal(client):
    assert client.get("/api/health").json() == {"ok": True}
    users = client.get("/api/users").json()
    assert len(users) == 25 and "skills" not in users[0]
    s = client.get("/api/public/status").json()
    assert len(s["systems"]) == 11
    blob = str(s)
    assert "Hypothesis" not in blob and "Rollback of Payments API" not in blob  # internal update stays hidden
    inc = next(i for i in s["incidents"] if i["number"] == "INC-1042")
    assert [u["status"] for u in inc["updates"]] == ["Investigating"]  # external only
    assert "responders" not in inc and "timeline" not in inc


def test_state_and_seed_shape(client):
    st = client.get("/api/state", headers=H(ADMIN)).json()
    assert len(st["teams"]) == 6 and len(st["employees"]) == 25 and len(st["systems"]) == 11 and len(st["incidents"]) == 6
    assert st["meta"]["nextNumber"] == 1045


# ------------------------------------------------------------ incident creation + workflow
def test_create_incident_defaults_and_validation(client):
    iid = new_incident(client)
    inc = client.get(f"/api/incidents/{iid}", headers=H(RESP)).json()
    assert inc["status"] == "Investigating" and inc["number"] == "INC-1045"
    assert inc["roles"]["commander"] == RESP and inc["responders"] == [RESP]
    assert [e["type"] for e in inc["timeline"]] == ["created", "responder", "role"]
    for bad in ({"title": "", "systemId": "db", "severity": "SEV1"},
                {"title": "x", "systemId": "nope", "severity": "SEV1"},
                {"title": "x", "systemId": "db", "severity": "SEV9"},
                {"title": "x" * 141, "systemId": "db", "severity": "SEV1"}):
        assert client.post("/api/incidents", json=bad, headers=H(RESP)).status_code == 400


def test_viewer_cannot_write(client):
    assert client.post("/api/incidents", json={"title": "x", "systemId": "db", "severity": "SEV1"}, headers=H(VIEWER)).status_code == 403
    assert client.post("/api/incidents/inc_1043/notes", json={"text": "hi"}, headers=H(VIEWER)).status_code == 403


def test_status_transitions_and_reopen(client):
    iid = new_incident(client)
    url = f"/api/incidents/{iid}/status"
    assert client.post(url, json={"status": "Resolved"}, headers=H(RESP)).status_code == 409  # invalid jump
    for s in ("Mitigating", "Monitoring", "Resolved"):
        assert client.post(url, json={"status": s}, headers=H(RESP)).status_code == 200
    inc = client.get(f"/api/incidents/{iid}", headers=H(RESP)).json()
    assert inc["resolvedAt"] and inc["overdue"] is None
    r = client.post(url, json={"status": "Investigating"}, headers=H(RESP)).json()["incident"]
    assert r["resolvedAt"] is None and r["reopenCount"] == 1
    assert any("reopened" in e["text"] for e in r["timeline"])
    assert client.post(url, json={"status": "bogus"}, headers=H(RESP)).status_code == 400


def test_severity_change_logged_and_validated(client):
    iid = new_incident(client)
    r = client.post(f"/api/incidents/{iid}/severity", json={"severity": "SEV1"}, headers=H(RESP)).json()["incident"]
    assert r["severity"] == "SEV1" and "SEV2 → SEV1" in r["timeline"][-1]["text"]
    assert client.post(f"/api/incidents/{iid}/severity", json={"severity": "X"}, headers=H(RESP)).status_code == 400


def test_roles_and_responders(client):
    iid = new_incident(client)
    base = f"/api/incidents/{iid}"
    r = client.put(f"{base}/roles/comms", json={"employeeId": "hana"}, headers=H(RESP)).json()["incident"]
    assert r["roles"]["comms"] == "hana" and "hana" in r["responders"]  # auto-joins
    r = client.put(f"{base}/roles/commander", json={"employeeId": "priya"}, headers=H(RESP)).json()["incident"]
    assert r["roles"]["commander"] == "priya" and "handed off" in r["timeline"][-1]["text"]  # single commander
    assert client.post(f"{base}/responders", json={"employeeId": "hana"}, headers=H(RESP)).status_code == 409  # no duplicates
    r = client.delete(f"{base}/responders/hana", headers=H(RESP)).json()["incident"]
    assert r["roles"]["comms"] is None and "vacated" in r["timeline"][-1]["text"]


def test_notes_updates_actions(client):
    iid = new_incident(client)
    base = f"/api/incidents/{iid}"
    assert client.post(f"{base}/notes", json={"kind": "hypothesis", "text": "  "}, headers=H(RESP)).status_code == 400
    r = client.post(f"{base}/notes", json={"kind": "hypothesis", "text": "pool exhausted"}, headers=H(RESP)).json()["incident"]
    assert r["timeline"][-1]["text"] == "Hypothesis: pool exhausted"
    assert client.post(f"{base}/updates", json={"message": ""}, headers=H(RESP)).status_code == 400
    r = client.post(f"{base}/updates", json={"message": "Looking", "audience": "external"}, headers=H(RESP)).json()["incident"]
    assert r["updates"][-1]["audience"] == "external"
    ext = [i for i in client.get("/api/public/status").json()["incidents"] if i["id"] == iid][0]
    assert ext["updates"][0]["message"] == "Looking"
    assert client.post(f"{base}/actions", json={"title": "Fix", "ownerId": "ghost"}, headers=H(RESP)).status_code == 400
    assert client.post(f"{base}/actions", json={"title": "Fix", "ownerId": "raj", "due": "tomorrow"}, headers=H(RESP)).status_code == 400
    r = client.post(f"{base}/actions", json={"title": "Fix", "ownerId": "raj", "due": "2030-01-01", "type": "followup"}, headers=H(RESP)).json()["incident"]
    aid = r["actions"][-1]["id"]
    r = client.patch(f"{base}/actions/{aid}", json={"status": "Done", "ownerId": "tom"}, headers=H(RESP)).json()["incident"]
    a = r["actions"][-1]
    assert a["status"] == "Done" and a["ownerId"] == "tom"
    assert client.patch(f"{base}/actions/{aid}", json={"status": "Bad"}, headers=H(RESP)).status_code == 400


def test_timeline_is_append_only(client):
    iid = new_incident(client)
    assert client.delete(f"/api/incidents/{iid}/timeline/x", headers=H(ADMIN)).status_code in (404, 405)
    assert client.put(f"/api/incidents/{iid}/timeline", json={}, headers=H(ADMIN)).status_code in (404, 405)


def test_overdue_update_flag(client):
    inc = client.get("/api/incidents/inc_1042", headers=H(RESP)).json()
    assert inc["overdue"]["overdue"] is True and inc["overdue"]["intervalMin"] == 15  # SEV1, last update 28 min ago


def test_escalation_chain(client):
    chain = client.get("/api/systems/payapi/escalation-chain", headers=H(RESP)).json()
    labels = [c["label"] for c in chain]
    # Priya is both owner and team lead for Payments, so she appears once (as owner)
    assert labels == ["Primary on-call", "Secondary on-call", "System owner", "Engineering Director"]
    iid = new_incident(client, systemId="notify")  # no primary on-call
    seen = []
    while True:
        r = client.post(f"/api/incidents/{iid}/escalate", headers=H(RESP))
        if r.status_code != 200:
            assert r.status_code == 409 and "No further escalation" in r.json()["error"]
            break
        seen.append(r.json()["label"])
    assert seen[0] == "Secondary on-call" or seen[0] == "System owner"
    assert "Engineering Director" in seen


# ------------------------------------------------------------ recommendations / graph / coverage
def test_recommendation_ranking(client):
    recs = client.get("/api/recommendations", params={"systemId": "payapi"}, headers=H(RESP)).json()
    names = [r["emp"]["id"] for r in recs]
    assert names[0] == "tom"  # primary on-call + experts + on-call now
    assert names.index("priya") < names.index("lucas")  # owner above contributor who is off-shift
    elena = client.get("/api/recommendations", params={"systemId": "db"}, headers=H(RESP)).json()
    assert [r["emp"]["id"] for r in elena][-1] == "elena"  # on leave ranked last
    assert next(r for r in elena if r["emp"]["id"] == "elena")["unavailable"] is True
    assert client.get("/api/recommendations", params={"systemId": "zzz"}, headers=H(RESP)).status_code == 404


def test_blast_radius_and_cycle_protection(client):
    b = client.get("/api/systems/db/blast-radius", headers=H(RESP)).json()
    down = {s["id"] for s in b["downstream"]}
    assert {"auth", "payapi", "checkout", "gateway", "web"} <= down
    assert {t["team"]["id"] for t in b["teams"]} >= {"plat", "pay", "idn"}
    # db -> payapi would close a loop (payapi depends on db)
    r = client.put("/api/systems/db", headers=H(ADMIN), json={**client.get("/api/systems/db", headers=H(ADMIN)).json(), "dependsOn": ["payapi"]})
    assert r.status_code == 400 and "circular" in r.json()["error"]
    r = client.put("/api/systems/db", headers=H(ADMIN), json={**client.get("/api/systems/db", headers=H(ADMIN)).json(), "dependsOn": ["db"]})
    assert r.status_code == 400


def test_coverage_gaps(client):
    gaps = {g["system"]["id"]: [i["type"] for i in g["issues"]] for g in client.get("/api/coverage-gaps", headers=H(RESP)).json()}
    assert "noPrimary" in gaps["notify"]
    assert "noExpert" in gaps["pipeline"]
    assert "busFactor" in gaps["search"]


def test_people_search_filters(client):
    r = client.get("/api/employees", params={"skill": "kafka", "level": 3, "onlyAvail": True}, headers=H(RESP)).json()
    assert r and all(any(s["skillId"] == "kafka" and s["level"] == 3 for s in e["skills"]) for e in r)
    assert all(e["availability"] in ("On-call", "Available") for e in r)
    assert client.get("/api/employees", params={"q": "ZZZZ"}, headers=H(RESP)).json() == []
    assert client.get("/api/employees", params={"q": "priya"}, headers=H(RESP)).json()[0]["id"] == "priya"


# ------------------------------------------------------------ directory CRUD + permissions
def test_skill_normalisation_and_permissions(client):
    r = client.post("/api/skills/normalize", json={"name": "k8s"}, headers=H(RESP)).json()
    assert r["skill"]["id"] == "k8s" and r["created"] is False
    assert client.post("/api/skills/normalize", json={"name": "Brand New"}, headers=H(RESP)).status_code == 403  # responder can't create
    assert client.post("/api/skills", json={"name": "Postgres"}, headers=H(ADMIN)).status_code == 409  # alias dup
    r = client.post("/api/skills", json={"name": "Rust", "aliases": "rustlang, rs"}, headers=H(ADMIN))
    assert r.status_code == 201 and r.json()["skill"]["aliases"] == ["rustlang", "rs"]
    assert client.delete("/api/skills/k8s", headers=H(ADMIN)).status_code == 409  # in use
    assert client.delete(f"/api/skills/{r.json()['skill']['id']}", headers=H(ADMIN)).status_code == 200


def emp_body(**kw):
    return {"name": "New Person", "email": "new.person@acme.example", "teamId": "pay", "availability": "Available", "access": "responder",
            "skills": [{"skillId": "java", "level": 2}], **kw}


def test_employee_crud_validation_and_history(client):
    r = client.post("/api/employees", json=emp_body(), headers=H(LEAD))
    assert r.status_code == 201
    eid = r.json()["id"]
    assert client.post("/api/employees", json=emp_body(email="NEW.person@acme.example"), headers=H(LEAD)).status_code == 409  # dup email, case-insens.
    assert client.post("/api/employees", json=emp_body(email="bad"), headers=H(LEAD)).status_code == 400
    assert client.post("/api/employees", json=emp_body(email="a@b.co", skills=[{"skillId": "java", "level": 5}]), headers=H(LEAD)).status_code == 400
    assert client.post("/api/employees", json=emp_body(email="a@b.co", skills=[{"skillId": "java", "level": 1}, {"skillId": "java", "level": 2}]), headers=H(LEAD)).status_code == 400
    assert client.post("/api/employees", json=emp_body(email="c@d.co", teamId="plat"), headers=H(LEAD)).status_code == 403  # other team
    assert client.post("/api/employees", json=emp_body(email="e@f.co", access="admin"), headers=H(LEAD)).status_code == 403  # privilege grant
    assert client.post("/api/employees", json=emp_body(email="g@h.co"), headers=H(RESP)).status_code == 403
    # deleting removes their assignments but records the name
    client.put("/api/systems/payapi/assignments/" + eid, json={"role": "Contributor"}, headers=H(LEAD))
    assert client.delete(f"/api/employees/{eid}", headers=H(LEAD)).status_code == 200
    st = client.get("/api/state", headers=H(ADMIN)).json()
    assert not any(a["employeeId"] == eid for a in st["assignments"])
    assert st["removedNames"][eid] == "New Person"


def test_removed_employee_stays_visible_in_incident_log(client):
    # kenji is a responder on resolved INC-1038; delete them and the timeline text/names remain
    assert client.delete("/api/employees/kenji", headers=H(ADMIN)).status_code == 200
    inc = client.get("/api/incidents/inc_1038", headers=H(ADMIN)).json()
    assert "kenji" in inc["responders"]
    assert any("Kenji Watanabe" in e["actor"] for e in inc["timeline"])
    assert client.get("/api/state", headers=H(ADMIN)).json()["removedNames"]["kenji"] == "Kenji Watanabe"


def test_cannot_delete_self_or_team_with_members(client):
    assert client.delete("/api/employees/dana", headers=H(ADMIN)).status_code == 409
    r = client.delete("/api/teams/pay", headers=H(ADMIN))
    assert r.status_code == 409 and "employees" in r.json()["error"]
    assert client.delete("/api/teams/pay", headers=H(LEAD)).status_code == 403


def test_team_and_system_crud(client):
    assert client.post("/api/teams", json={"name": "payments"}, headers=H(ADMIN)).status_code == 409  # case-insens. dup
    assert client.post("/api/teams", json={"name": "SRE", "channel": "#sre"}, headers=H(LEAD)).status_code == 403
    tid = client.post("/api/teams", json={"name": "SRE", "channel": "#sre"}, headers=H(ADMIN)).json()["id"]
    body = {"name": "Billing Svc", "ownerTeamId": tid, "tier": 2, "requiredSkills": ["java"], "dependsOn": ["db"]}
    r = client.post("/api/systems", json=body, headers=H(ADMIN))
    assert r.status_code == 201
    sid = r.json()["id"]
    assert client.post("/api/systems", json={**body, "name": "billing svc"}, headers=H(ADMIN)).status_code == 409
    assert client.post("/api/systems", json={**body, "name": "x", "tier": 9}, headers=H(ADMIN)).status_code == 400
    assert client.post("/api/systems", json={**body, "name": "y", "ownerTeamId": None}, headers=H(ADMIN)).status_code == 400
    assert client.put(f"/api/systems/{sid}/assignments/tom", json={"role": "Wizard"}, headers=H(ADMIN)).status_code == 400
    assert client.put(f"/api/systems/{sid}/assignments/tom", json={"role": "Owner"}, headers=H(ADMIN)).status_code == 200
    assert client.put(f"/api/systems/{sid}/assignments/tom", json={"role": "Owner"}, headers=H(RESP)).status_code == 403
    assert client.delete(f"/api/systems/{sid}/assignments/tom", headers=H(ADMIN)).status_code == 200
    assert client.delete(f"/api/systems/{sid}", headers=H(ADMIN)).status_code == 200


def test_cannot_delete_system_with_active_incident_and_deps_cleaned(client):
    assert client.delete("/api/systems/payapi", headers=H(ADMIN)).status_code == 409  # INC-1042 active
    assert client.delete("/api/systems/pipeline", headers=H(ADMIN)).status_code == 200  # only resolved history
    assert client.delete("/api/systems/cache", headers=H(ADMIN)).status_code == 200
    systems = {s["id"]: s for s in client.get("/api/systems", headers=H(ADMIN)).json()}
    assert "cache" not in systems["auth"]["dependsOn"]


def test_availability_permissions(client):
    assert client.patch("/api/employees/tom/availability", json={"availability": "Off-shift"}, headers=H("tom")).status_code == 200  # self
    assert client.patch("/api/employees/aisha/availability", json={"availability": "Off-shift"}, headers=H("tom")).status_code == 403
    assert client.patch("/api/employees/aisha/availability", json={"availability": "Off-shift"}, headers=H(LEAD)).status_code == 200  # own team lead
    assert client.patch("/api/employees/aisha/availability", json={"availability": "Asleep"}, headers=H(LEAD)).status_code == 400


# ------------------------------------------------------------ postmortem
def test_postmortem_generate_save_export(client):
    iid = "inc_1044"
    r = client.post(f"/api/incidents/{iid}/postmortem/generate", headers=H(RESP)).json()["incident"]
    pm = r["postmortem"]
    assert pm["status"] == "draft" and "rebalance loop" in pm["rootCause"]
    pm["summary"] = "Edited summary"
    r = client.put(f"/api/incidents/{iid}/postmortem", json={**pm, "status": "published"}, headers=H(RESP)).json()["incident"]
    assert r["postmortem"]["summary"] == "Edited summary" and r["postmortem"]["status"] == "published"
    md = client.get(f"/api/incidents/{iid}/postmortem.md", headers=H(RESP))
    assert md.status_code == 200 and md.text.startswith("# Postmortem: INC-1044") and "Edited summary" in md.text
    assert "| Action | Type | Owner | Due | Status |" in md.text


# ------------------------------------------------------------ list/filter/pagination + integrity
def test_incident_list_filters_and_order(client):
    r = client.get("/api/incidents", headers=H(RESP)).json()
    assert r["total"] == 6
    assert [i["severity"] for i in r["items"][:3]] == ["SEV1", "SEV2", "SEV3"]  # active first, by severity
    assert all(i["status"] != "Resolved" for i in client.get("/api/incidents", params={"active": True}, headers=H(RESP)).json()["items"])
    assert client.get("/api/incidents", params={"severity": "SEV1", "active": False}, headers=H(RESP)).json()["total"] == 1
    assert client.get("/api/incidents", params={"q": "search"}, headers=H(RESP)).json()["total"] == 1
    assert client.get("/api/incidents", params={"q": "nothing-matches"}, headers=H(RESP)).json()["items"] == []
    p = client.get("/api/incidents", params={"pageSize": 2, "page": 3}, headers=H(RESP)).json()
    assert p["total"] == 6 and len(p["items"]) == 2


def test_input_stored_verbatim_not_executed(client):
    xss = "<script>alert(1)</script>"
    iid = new_incident(client, title=xss)
    inc = client.get(f"/api/incidents/{iid}", headers=H(RESP)).json()
    assert inc["title"] == xss  # API returns JSON data; the frontend escapes on render


def test_failed_write_rolls_back(client):
    before = client.get("/api/state", headers=H(ADMIN)).json()["meta"]["nextNumber"]
    client.post("/api/incidents", json={"title": "x", "systemId": "db", "severity": "BAD"}, headers=H(RESP))
    assert client.get("/api/state", headers=H(ADMIN)).json()["meta"]["nextNumber"] == before
    # employee with a bad skill must not be half-created
    n = len(client.get("/api/employees", headers=H(ADMIN)).json())
    client.post("/api/employees", json=emp_body(email="z@z.co", skills=[{"skillId": "java", "level": 2}, {"skillId": "nope", "level": 1}]), headers=H(ADMIN))
    assert len(client.get("/api/employees", headers=H(ADMIN)).json()) == n


def test_reset_demo_admin_only(client):
    new_incident(client)
    assert client.post("/api/reset-demo", headers=H(RESP)).status_code == 403
    assert client.post("/api/reset-demo", headers=H(ADMIN)).status_code == 200
    assert client.get("/api/incidents", headers=H(ADMIN)).json()["total"] == 6


def test_frontend_served_but_not_backend_files(client):
    assert client.get("/").status_code == 200 and "IncidentHub" in client.get("/").text
    assert client.get("/js/store.js").status_code == 200
    assert client.get("/sess1.txt").status_code == 404
    assert client.get("/backend/app/main.py").status_code == 404
