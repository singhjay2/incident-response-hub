"""IncidentHub REST API (FastAPI + SQLite). Also serves the static frontend from the project root.

Auth model (matches the frontend's "Acting as" switcher): send `X-User-Id: <employee id>`.
Roles (admin / lead / responder / viewer) are enforced server-side. Public routes need no header."""
import os
from contextlib import asynccontextmanager

from fastapi import Body, Depends, FastAPI, Header, Request
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from . import db, seed, service as svc
from .service import ApiError, Repo

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def _bootstrap(path=None):
    conn = db.connect(path)
    db.init_schema(conn)
    if conn.execute("SELECT COUNT(*) n FROM employees").fetchone()["n"] == 0:
        with db.transaction(conn):
            seed.seed(conn)
    conn.close()


@asynccontextmanager
async def lifespan(app):
    _bootstrap(app.state.db_path)
    yield


def create_app(db_path=None):
    app = FastAPI(title="IncidentHub API", version="1.0.0", lifespan=lifespan)
    app.state.db_path = db_path or db.DB_PATH

    @app.exception_handler(ApiError)
    async def api_error(_req: Request, e: ApiError):
        return JSONResponse({"ok": False, "error": e.message}, status_code=e.status)

    # ---------------- dependencies ----------------
    def get_repo(request: Request):
        conn = db.connect(request.app.state.db_path)
        try:
            yield Repo(conn)
        finally:
            conn.close()

    def get_user(repo: Repo = Depends(get_repo), x_user_id: str | None = Header(default=None)):
        if not x_user_id:
            raise ApiError("Missing X-User-Id header.", 401)
        e = repo.emp(x_user_id)
        if not e:
            raise ApiError("Unknown user.", 401)
        return e

    def write(repo: Repo, fn):
        """Run fn inside one atomic transaction; validation errors roll everything back."""
        with db.transaction(repo.c):
            return fn()

    def incident_view(repo, iid):
        inc = repo.incident(iid)
        if not inc:
            raise ApiError("Incident not found.", 404)
        inc["overdue"] = svc.overdue_info(inc)
        return inc

    # ---------------- meta / auth ----------------
    @app.get("/api/health")
    def health():
        return {"ok": True}

    @app.get("/api/constants")
    def constants():
        return svc.CONSTANTS

    @app.get("/api/users")
    def users(repo: Repo = Depends(get_repo)):
        """Public list used by the 'Acting as' picker."""
        return [svc.public_user(e) for e in repo.employees()]

    @app.get("/api/me")
    def me(user=Depends(get_user)):
        return svc.public_user(user)

    @app.post("/api/reset-demo")
    def reset_demo(repo: Repo = Depends(get_repo), user=Depends(get_user)):
        svc.require(user["access"] == "admin", "Only admins can reset demo data.")
        write(repo, lambda: seed.seed(repo.c))
        return {"ok": True}

    @app.get("/api/state")
    def state(repo: Repo = Depends(get_repo), user=Depends(get_user)):
        """Whole dataset in the frontend store's shape (handy for a first load)."""
        removed = {r["id"]: r["name"] for r in repo.q("SELECT * FROM removed_employees")}
        return {
            "meta": {"currentUserId": user["id"], "nextNumber": int(repo.one("SELECT value FROM meta WHERE key='next_number'")["value"])},
            "teams": repo.teams(), "employees": repo.employees(), "systems": repo.systems(), "skills": repo.skills(),
            "assignments": repo.assignments(), "incidents": [incident_view(repo, i) for i in repo.incident_ids()], "removedNames": removed,
        }

    # ---------------- skills ----------------
    @app.get("/api/skills")
    def skills_list(repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return [dict(s, usage=svc.skill_usage(repo, s["id"])) for s in repo.skills()]

    @app.post("/api/skills", status_code=201)
    def skills_add(body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        s = write(repo, lambda: svc.add_skill(repo, user, body.get("name"), body.get("aliases", "")))
        return {"ok": True, "skill": s}

    @app.post("/api/skills/normalize")
    def skills_normalize(body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        """Map free text ('k8s', 'postgres') to the canonical skill; creates it if allowed and `create` is true."""
        s, created = write(repo, lambda: svc.normalize_skill(repo, body.get("name"), user, create=body.get("create", True)))
        return {"ok": True, "skill": s, "created": created}

    @app.delete("/api/skills/{sid}")
    def skills_delete(sid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        write(repo, lambda: svc.delete_skill(repo, user, sid))
        return {"ok": True}

    # ---------------- teams ----------------
    @app.get("/api/teams")
    def teams_list(repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return repo.teams()

    @app.post("/api/teams", status_code=201)
    def teams_create(body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return {"ok": True, "id": write(repo, lambda: svc.save_team(repo, user, body))}

    @app.put("/api/teams/{tid}")
    def teams_update(tid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return {"ok": True, "id": write(repo, lambda: svc.save_team(repo, user, body, tid))}

    @app.delete("/api/teams/{tid}")
    def teams_delete(tid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        write(repo, lambda: svc.delete_team(repo, user, tid))
        return {"ok": True}

    # ---------------- employees / people search ----------------
    @app.get("/api/employees")
    def employees_list(q: str = "", team: str = "", avail: str = "", sys: str = "", skill: str = "", level: int = 1,
                       onlyAvail: bool = False, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return svc.search_people(repo, {"q": q, "team": team, "avail": avail, "sys": sys, "skill": skill, "level": level, "onlyAvail": onlyAvail})

    @app.get("/api/employees/{eid}")
    def employees_get(eid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        e = repo.emp(eid)
        if not e:
            raise ApiError("Employee not found.", 404)
        e["assignments"] = [a for a in repo.assignments() if a["employeeId"] == eid]
        e["incidentIds"] = [r["incident_id"] for r in repo.q("SELECT incident_id FROM incident_responders WHERE employee_id=?", eid)]
        return e

    @app.post("/api/employees", status_code=201)
    def employees_create(body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return {"ok": True, "id": write(repo, lambda: svc.save_employee(repo, user, body))}

    @app.put("/api/employees/{eid}")
    def employees_update(eid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return {"ok": True, "id": write(repo, lambda: svc.save_employee(repo, user, body, eid))}

    @app.patch("/api/employees/{eid}/availability")
    def employees_availability(eid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        write(repo, lambda: svc.set_availability(repo, user, eid, body.get("availability")))
        return {"ok": True}

    @app.delete("/api/employees/{eid}")
    def employees_delete(eid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        write(repo, lambda: svc.delete_employee(repo, user, eid))
        return {"ok": True}

    # ---------------- systems ----------------
    @app.get("/api/systems")
    def systems_list(repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return [dict(s, status=svc.system_status(repo, s["id"])) for s in repo.systems()]

    @app.get("/api/systems/{sid}")
    def systems_get(sid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        s = repo.system(sid)
        if not s:
            raise ApiError("System not found.", 404)
        s["status"] = svc.system_status(repo, sid)
        s["assignments"] = [a for a in repo.assignments() if a["systemId"] == sid]
        s["incidentIds"] = [r["id"] for r in repo.q("SELECT id FROM incidents WHERE system_id=? ORDER BY started_at DESC", sid)]
        return s

    @app.post("/api/systems", status_code=201)
    def systems_create(body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return {"ok": True, "id": write(repo, lambda: svc.save_system(repo, user, body))}

    @app.put("/api/systems/{sid}")
    def systems_update(sid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return {"ok": True, "id": write(repo, lambda: svc.save_system(repo, user, body, sid))}

    @app.delete("/api/systems/{sid}")
    def systems_delete(sid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        write(repo, lambda: svc.delete_system(repo, user, sid))
        return {"ok": True}

    @app.put("/api/systems/{sid}/assignments/{eid}")
    def assignment_set(sid: str, eid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        write(repo, lambda: svc.set_assignment(repo, user, eid, sid, body.get("role")))
        return {"ok": True}

    @app.delete("/api/systems/{sid}/assignments/{eid}")
    def assignment_remove(sid: str, eid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        write(repo, lambda: svc.remove_assignment(repo, user, eid, sid))
        return {"ok": True}

    @app.get("/api/systems/{sid}/blast-radius")
    def systems_blast(sid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        if not repo.system(sid):
            raise ApiError("System not found.", 404)
        return {**svc.blast(repo, sid), "teams": svc.related_teams(repo, sid)}

    @app.get("/api/systems/{sid}/escalation-chain")
    def systems_chain(sid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        if not repo.system(sid):
            raise ApiError("System not found.", 404)
        return svc.escalation_chain(repo, sid)

    # ---------------- insight endpoints ----------------
    @app.get("/api/recommendations")
    def recommendations(systemId: str, skills: str = "", exclude: str = "", repo: Repo = Depends(get_repo), user=Depends(get_user)):
        """Ranked responder suggestions for a failing system, each with the reasons it was suggested."""
        if not repo.system(systemId):
            raise ApiError("System not found.", 404)
        return svc.recommend(repo, systemId, [s for s in skills.split(",") if s], [s for s in exclude.split(",") if s])

    @app.get("/api/coverage-gaps")
    def coverage(repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return svc.coverage_gaps(repo)

    @app.get("/api/metrics")
    def metrics(repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return svc.metrics(repo)

    @app.get("/api/at-risk-systems")
    def at_risk(repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return svc.at_risk_systems(repo)

    # ---------------- incidents ----------------
    @app.get("/api/incidents")
    def incidents_list(status: str = "", severity: str = "", systemId: str = "", q: str = "", active: bool | None = None,
                       page: int = 1, pageSize: int = 25, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        ql = q.strip().lower()
        systems = {s["id"]: s["name"] for s in repo.systems()}
        items = []
        for iid in repo.incident_ids():
            inc = incident_view(repo, iid)
            if status and inc["status"] != status:
                continue
            if severity and inc["severity"] != severity:
                continue
            if systemId and inc["systemId"] != systemId:
                continue
            if active is True and inc["status"] == "Resolved":
                continue
            if active is False and inc["status"] != "Resolved":
                continue
            if ql and ql not in (inc["title"] + " " + inc["number"] + " " + systems.get(inc["systemId"], "")).lower():
                continue
            items.append(inc)
        # active incidents first, then by severity, then newest
        items.sort(key=lambda i: (i["status"] == "Resolved", i["severity"], -i["startedAt"]))
        pageSize = max(1, min(pageSize, 200))
        start = (max(page, 1) - 1) * pageSize
        return {"total": len(items), "page": page, "pageSize": pageSize, "items": items[start:start + pageSize]}

    @app.post("/api/incidents", status_code=201)
    def incidents_create(body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        iid = write(repo, lambda: svc.create_incident(repo, user, body))
        return {"ok": True, "id": iid, "incident": incident_view(repo, iid)}

    @app.get("/api/incidents/{iid}")
    def incidents_get(iid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        inc = incident_view(repo, iid)
        inc["blast"] = svc.blast(repo, inc["systemId"]) if repo.system(inc["systemId"]) else {"downstream": [], "upstream": []}
        inc["relatedTeams"] = svc.related_teams(repo, inc["systemId"])
        return inc

    def mutate(repo, iid, fn):
        write(repo, fn)
        return {"ok": True, "incident": incident_view(repo, iid)}

    @app.post("/api/incidents/{iid}/status")
    def inc_status(iid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return mutate(repo, iid, lambda: svc.change_status(repo, user, iid, body.get("status")))

    @app.post("/api/incidents/{iid}/severity")
    def inc_severity(iid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return mutate(repo, iid, lambda: svc.change_severity(repo, user, iid, body.get("severity")))

    @app.post("/api/incidents/{iid}/responders", status_code=201)
    def inc_add_responder(iid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        def go():
            svc.add_responder(repo, user, iid, body.get("employeeId"))
            if body.get("notify"):
                svc.notify(repo, user, iid, body.get("employeeId"))
        return mutate(repo, iid, go)

    @app.delete("/api/incidents/{iid}/responders/{eid}")
    def inc_remove_responder(iid: str, eid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return mutate(repo, iid, lambda: svc.remove_responder(repo, user, iid, eid))

    @app.put("/api/incidents/{iid}/roles/{role}")
    def inc_role(iid: str, role: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return mutate(repo, iid, lambda: svc.assign_role(repo, user, iid, role, body.get("employeeId")))

    @app.post("/api/incidents/{iid}/notify")
    def inc_notify(iid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return mutate(repo, iid, lambda: svc.notify(repo, user, iid, body.get("employeeId")))

    @app.post("/api/incidents/{iid}/escalate")
    def inc_escalate(iid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        c = write(repo, lambda: svc.escalate(repo, user, iid))
        return {"ok": True, "who": c["emp"], "label": c["label"], "incident": incident_view(repo, iid)}

    @app.post("/api/incidents/{iid}/involve-system")
    def inc_involve(iid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        who = write(repo, lambda: svc.involve_system_oncall(repo, user, iid, body.get("systemId")))
        return {"ok": True, "who": who, "incident": incident_view(repo, iid)}

    @app.get("/api/incidents/{iid}/recommendations")
    def inc_recs(iid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        inc = incident_view(repo, iid)
        return svc.recommend(repo, inc["systemId"], inc["skills"], inc["responders"])

    @app.post("/api/incidents/{iid}/notes", status_code=201)
    def inc_note(iid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return mutate(repo, iid, lambda: svc.add_note(repo, user, iid, body.get("kind", "note"), body.get("text")))

    @app.post("/api/incidents/{iid}/updates", status_code=201)
    def inc_update(iid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return mutate(repo, iid, lambda: svc.post_update(repo, user, iid, body))

    @app.post("/api/incidents/{iid}/actions", status_code=201)
    def inc_action_add(iid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return mutate(repo, iid, lambda: svc.add_action(repo, user, iid, body))

    @app.patch("/api/incidents/{iid}/actions/{aid}")
    def inc_action_patch(iid: str, aid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        def go():
            if "status" in body:
                svc.set_action_status(repo, user, iid, aid, body["status"])
            if "ownerId" in body:
                svc.set_action_owner(repo, user, iid, aid, body["ownerId"])
        return mutate(repo, iid, go)

    @app.post("/api/incidents/{iid}/postmortem/generate")
    def pm_generate(iid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return mutate(repo, iid, lambda: svc.generate_postmortem(repo, user, iid))

    @app.put("/api/incidents/{iid}/postmortem")
    def pm_save(iid: str, body: dict = Body(...), repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return mutate(repo, iid, lambda: svc.save_postmortem(repo, user, iid, body))

    @app.get("/api/incidents/{iid}/postmortem.md")
    def pm_markdown(iid: str, repo: Repo = Depends(get_repo), user=Depends(get_user)):
        return PlainTextResponse(svc.postmortem_markdown(repo, iid), media_type="text/markdown",
                                 headers={"Content-Disposition": 'attachment; filename="%s-postmortem.md"' % iid})

    # ---------------- public status page (no auth, no internal data) ----------------
    @app.get("/api/public/status")
    def public_status(repo: Repo = Depends(get_repo)):
        return svc.public_status(repo)

    # ---------------- static frontend (only the app files, never backend/ or sess1.txt) ----------------
    @app.get("/", include_in_schema=False)
    def index():
        return FileResponse(os.path.join(ROOT, "index.html"))

    for folder in ("css", "js"):
        if os.path.isdir(os.path.join(ROOT, folder)):
            app.mount("/" + folder, StaticFiles(directory=os.path.join(ROOT, folder)), name=folder)

    return app


app = create_app()
