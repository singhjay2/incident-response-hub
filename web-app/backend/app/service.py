"""Domain logic. A direct port of the frontend's js/store.js so behaviour stays identical,
but enforced server-side against SQLite. All functions take an `acting` employee dict (or None)."""
import re
import secrets
import time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

MIN = 60000

SEVERITIES = ["SEV1", "SEV2", "SEV3", "SEV4"]
SEV_LABEL = {"SEV1": "Critical", "SEV2": "Major", "SEV3": "Minor", "SEV4": "Low"}
STATUSES = ["Investigating", "Identified", "Mitigating", "Monitoring", "Resolved"]
TRANSITIONS = {
    "Investigating": ["Identified", "Mitigating"],
    "Identified": ["Investigating", "Mitigating"],
    "Mitigating": ["Identified", "Monitoring"],
    "Monitoring": ["Mitigating", "Resolved"],
    "Resolved": ["Investigating"],
}
UPDATE_INTERVAL_MIN = {"SEV1": 15, "SEV2": 30, "SEV3": 60, "SEV4": 240}
LEVELS = {1: "Familiar", 2: "Proficient", 3: "Expert"}
ASSIGN_ROLES = ["Owner", "Primary on-call", "Secondary on-call", "Contributor"]
ROLE_WEIGHT = {"Primary on-call": 50, "Owner": 40, "Secondary on-call": 35, "Contributor": 20}
AVAILABILITY = ["On-call", "Available", "Off-shift", "On leave"]
ACCESS = ["admin", "lead", "responder", "viewer"]
INC_ROLES = {"commander": "Incident Commander", "comms": "Communications Lead", "tech": "Tech Lead"}
NOTE_KINDS = {"note": "Note", "hypothesis": "Hypothesis", "ruledout": "Ruled out", "confirmed": "Confirmed cause"}
ACTION_STATUS = ["Open", "In progress", "Done"]

CONSTANTS = {
    "severities": SEVERITIES, "sevLabel": SEV_LABEL, "statuses": STATUSES, "transitions": TRANSITIONS,
    "updateIntervalMin": UPDATE_INTERVAL_MIN, "levels": LEVELS, "assignRoles": ASSIGN_ROLES,
    "availability": AVAILABILITY, "access": ACCESS, "incRoles": INC_ROLES, "noteKinds": NOTE_KINDS,
    "actionStatus": ACTION_STATUS,
}


class ApiError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


def now_ms():
    return int(time.time() * 1000)


def uid(prefix):
    return prefix + "_" + secrets.token_hex(4)


def norm(s):
    return re.sub(r"\s+", " ", "" if s is None else str(s)).strip()


EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


# ---------------------------------------------------------------- loading
class Repo:
    """Loads rows into the same camelCase shapes the frontend store uses."""

    def __init__(self, conn):
        self.c = conn

    def q(self, sql, *args):
        return self.c.execute(sql, args).fetchall()

    def one(self, sql, *args):
        return self.c.execute(sql, args).fetchone()

    # skills
    def skills(self):
        aliases = {}
        for r in self.q("SELECT skill_id, alias FROM skill_aliases"):
            aliases.setdefault(r["skill_id"], []).append(r["alias"])
        return [{"id": r["id"], "name": r["name"], "aliases": aliases.get(r["id"], [])} for r in self.q("SELECT * FROM skills ORDER BY name")]

    def skill(self, sid):
        return next((s for s in self.skills() if s["id"] == sid), None)

    # teams
    def teams(self):
        return [{"id": r["id"], "name": r["name"], "leadId": r["lead_id"], "channel": r["channel"], "description": r["description"]}
                for r in self.q("SELECT * FROM teams ORDER BY name")]

    def team(self, tid):
        r = self.one("SELECT * FROM teams WHERE id=?", tid)
        return {"id": r["id"], "name": r["name"], "leadId": r["lead_id"], "channel": r["channel"], "description": r["description"]} if r else None

    # employees
    def _emp(self, r, skills):
        return {"id": r["id"], "name": r["name"], "email": r["email"], "title": r["title"], "teamId": r["team_id"], "tz": r["tz"],
                "availability": r["availability"], "access": r["access"], "skills": skills.get(r["id"], [])}

    def _emp_skills(self):
        out = {}
        for r in self.q("SELECT * FROM employee_skills ORDER BY level DESC, skill_id"):
            out.setdefault(r["employee_id"], []).append({"skillId": r["skill_id"], "level": r["level"]})
        return out

    def employees(self):
        sk = self._emp_skills()
        return [self._emp(r, sk) for r in self.q("SELECT * FROM employees ORDER BY name")]

    def emp(self, eid):
        if not eid:
            return None
        r = self.one("SELECT * FROM employees WHERE id=?", eid)
        return self._emp(r, self._emp_skills()) if r else None

    def emp_name(self, eid):
        e = self.one("SELECT name FROM employees WHERE id=?", eid)
        if e:
            return e["name"]
        rm = self.one("SELECT name FROM removed_employees WHERE id=?", eid)
        return rm["name"] + " (former)" if rm else "Unknown"

    # systems
    def systems(self):
        req, deps = {}, {}
        for r in self.q("SELECT * FROM system_skills"):
            req.setdefault(r["system_id"], []).append(r["skill_id"])
        for r in self.q("SELECT * FROM system_deps"):
            deps.setdefault(r["system_id"], []).append(r["depends_on"])
        return [{"id": r["id"], "name": r["name"], "ownerTeamId": r["owner_team_id"], "tier": r["tier"], "description": r["description"],
                 "runbook": r["runbook"], "requiredSkills": req.get(r["id"], []), "dependsOn": deps.get(r["id"], [])}
                for r in self.q("SELECT * FROM systems ORDER BY name")]

    def system(self, sid):
        return next((s for s in self.systems() if s["id"] == sid), None)

    def assignments(self):
        return [{"employeeId": r["employee_id"], "systemId": r["system_id"], "role": r["role"]} for r in self.q("SELECT * FROM assignments")]

    # incidents
    def incident_ids(self):
        return [r["id"] for r in self.q("SELECT id FROM incidents ORDER BY started_at DESC")]

    def incident(self, iid):
        r = self.one("SELECT * FROM incidents WHERE id=?", iid)
        if not r:
            return None
        pm = self.one("SELECT * FROM postmortems WHERE incident_id=?", iid)
        return {
            "id": r["id"], "number": r["number"], "title": r["title"], "description": r["description"], "systemId": r["system_id"],
            "severity": r["severity"], "status": r["status"], "customerImpact": r["customer_impact"],
            "skills": [x["skill_id"] for x in self.q("SELECT skill_id FROM incident_skills WHERE incident_id=?", iid)],
            "startedAt": r["started_at"], "resolvedAt": r["resolved_at"],
            "roles": {"commander": r["commander"], "comms": r["comms"], "tech": r["tech"]},
            "responders": [x["employee_id"] for x in self.q("SELECT employee_id FROM incident_responders WHERE incident_id=? ORDER BY seq", iid)],
            "escalationLevel": r["escalation_level"], "reopenCount": r["reopen_count"], "version": r["version"],
            "timeline": [dict(id=x["id"], ts=x["ts"], type=x["type"], text=x["text"], actor=x["actor"])
                         for x in self.q("SELECT * FROM timeline WHERE incident_id=? ORDER BY ts, rowid", iid)],
            "updates": [dict(id=x["id"], ts=x["ts"], audience=x["audience"], status=x["status"], message=x["message"], author=x["author"])
                        for x in self.q("SELECT * FROM updates WHERE incident_id=? ORDER BY ts, rowid", iid)],
            "actions": [dict(id=x["id"], title=x["title"], ownerId=x["owner_id"], due=x["due"], status=x["status"], type=x["type"])
                        for x in self.q("SELECT * FROM actions WHERE incident_id=? ORDER BY seq", iid)],
            "postmortem": None if not pm else {
                "status": pm["status"], "summary": pm["summary"], "impact": pm["impact"], "rootCause": pm["root_cause"],
                "contributing": pm["contributing"], "wentWell": pm["went_well"], "wentBadly": pm["went_badly"], "lessons": pm["lessons"]},
        }

    def incidents(self):
        return [self.incident(i) for i in self.incident_ids()]


def public_user(e):
    return {k: e[k] for k in ("id", "name", "email", "title", "teamId", "tz", "availability", "access")} if e else None


# ---------------------------------------------------------------- permissions
def role(acting):
    return acting["access"] if acting else "viewer"


def can_work(acting):
    return role(acting) != "viewer"


def can_manage_skills(acting):
    return role(acting) in ("admin", "lead")


def can_edit_team(acting, team_id):
    r = role(acting)
    return r == "admin" or (r == "lead" and acting is not None and acting["teamId"] == team_id)


def require(cond, msg, status=403):
    if not cond:
        raise ApiError(msg, status)


def deny_work(acting):
    require(can_work(acting), "Viewers have read-only access.")


# ---------------------------------------------------------------- time helpers
def local_hour(tz, ts=None):
    try:
        return datetime.fromtimestamp((ts or now_ms()) / 1000, ZoneInfo(tz)).hour
    except Exception:  # unknown tz or missing tzdata
        return 12


# ---------------------------------------------------------------- skills
def normalize_skill(repo, name, acting, create=True):
    n = norm(name).lower()
    if not n:
        raise ApiError("Skill name is required.")
    for s in repo.skills():
        if s["name"].lower() == n or any(a.lower() == n for a in s["aliases"]):
            return s, False
    if not create:
        raise ApiError("No matching skill.", 404)
    require(can_manage_skills(acting), "Only admins and team leads can add new skills.")
    sid = uid("sk")
    repo.c.execute("INSERT INTO skills(id,name) VALUES(?,?)", (sid, norm(name)))
    return {"id": sid, "name": norm(name), "aliases": []}, True


def add_skill(repo, acting, name, alias_csv=""):
    require(can_manage_skills(acting), "Only admins and team leads can manage skills.")
    n = norm(name)
    if not n:
        raise ApiError("Skill name is required.")
    try:
        existing, _ = normalize_skill(repo, n, acting, create=False)
        raise ApiError('"%s" already exists as "%s".' % (n, existing["name"]), 409)
    except ApiError as e:
        if e.status != 404:
            raise
    sid = uid("sk")
    repo.c.execute("INSERT INTO skills(id,name) VALUES(?,?)", (sid, n))
    aliases = []
    for a in (norm(x).lower() for x in str(alias_csv or "").split(",")):
        if not a or a in aliases:
            continue
        try:
            normalize_skill(repo, a, acting, create=False)
        except ApiError:
            aliases.append(a)
            repo.c.execute("INSERT INTO skill_aliases VALUES(?,?)", (sid, a))
    return {"id": sid, "name": n, "aliases": aliases}


def skill_usage(repo, sid):
    return {
        "people": repo.one("SELECT COUNT(*) n FROM employee_skills WHERE skill_id=?", sid)["n"],
        "systems": repo.one("SELECT COUNT(*) n FROM system_skills WHERE skill_id=?", sid)["n"],
    }


def delete_skill(repo, acting, sid):
    require(can_manage_skills(acting), "Only admins and team leads can manage skills.")
    require(repo.skill(sid), "Skill not found.", 404)
    u = skill_usage(repo, sid)
    if u["people"] or u["systems"]:
        raise ApiError("This skill is still used by %d people and %d systems." % (u["people"], u["systems"]), 409)
    repo.c.execute("DELETE FROM skills WHERE id=?", (sid,))


# ---------------------------------------------------------------- teams
def save_team(repo, acting, d, team_id=None):
    existing = repo.team(team_id) if team_id else None
    if team_id and not existing:
        raise ApiError("Team not found.", 404)
    name = norm(d.get("name"))
    if not name:
        raise ApiError("Team name is required.")
    if repo.one("SELECT 1 FROM teams WHERE lower(name)=lower(?) AND id<>?", name, team_id or ""):
        raise ApiError("A team with this name already exists.", 409)
    require(can_edit_team(acting, existing["id"]) if existing else role(acting) == "admin", "You do not have permission to do this.")
    lead = d.get("leadId") or None
    if lead and not repo.emp(lead):
        raise ApiError("Unknown team lead.")
    if existing:
        repo.c.execute("UPDATE teams SET name=?,lead_id=?,channel=?,description=? WHERE id=?",
                       (name, lead, norm(d.get("channel")), norm(d.get("description")), team_id))
        return team_id
    tid = uid("team")
    repo.c.execute("INSERT INTO teams(id,name,lead_id,channel,description) VALUES(?,?,?,?,?)",
                   (tid, name, lead, norm(d.get("channel")), norm(d.get("description"))))
    return tid


def delete_team(repo, acting, tid):
    require(role(acting) == "admin", "Only admins can delete teams.")
    require(repo.team(tid), "Team not found.", 404)
    n = repo.one("SELECT COUNT(*) n FROM employees WHERE team_id=?", tid)["n"]
    s = repo.one("SELECT COUNT(*) n FROM systems WHERE owner_team_id=?", tid)["n"]
    if n or s:
        raise ApiError("This team still has %d employees and %d systems. Reassign them first." % (n, s), 409)
    repo.c.execute("DELETE FROM teams WHERE id=?", (tid,))


# ---------------------------------------------------------------- employees
def save_employee(repo, acting, d, emp_id=None):
    existing = repo.emp(emp_id) if emp_id else None
    if emp_id and not existing:
        raise ApiError("Employee not found.", 404)
    name, email = norm(d.get("name")), norm(d.get("email")).lower()
    if not name:
        raise ApiError("Name is required.")
    if not email or not EMAIL_RE.match(email):
        raise ApiError("A valid email address is required.")
    if repo.one("SELECT 1 FROM employees WHERE lower(email)=? AND id<>?", email, emp_id or ""):
        raise ApiError("Another employee already uses this email.", 409)
    team_id = d.get("teamId")
    if not repo.team(team_id):
        raise ApiError("Please choose a team.")
    require(can_edit_team(acting, team_id) and (not existing or can_edit_team(acting, existing["teamId"])),
            "You do not have permission to edit this team.")
    avail, access = d.get("availability"), d.get("access")
    if avail not in AVAILABILITY:
        raise ApiError("Invalid availability.")
    if access not in ACCESS:
        raise ApiError("Invalid access role.")
    if role(acting) != "admin" and access in ("admin", "lead") and not (existing and existing["access"] == access):
        raise ApiError("Only admins can grant admin or lead access.", 403)
    seen, skills = set(), []
    for s in d.get("skills") or []:
        if not repo.skill(s.get("skillId")):
            raise ApiError("Unknown skill selected.")
        try:
            lvl = int(s.get("level"))
        except (TypeError, ValueError):
            lvl = 0
        if lvl not in (1, 2, 3):
            raise ApiError("Skill level must be Familiar, Proficient or Expert.")
        if s["skillId"] in seen:
            raise ApiError('"%s" is listed twice.' % repo.skill(s["skillId"])["name"])
        seen.add(s["skillId"])
        skills.append((s["skillId"], lvl))
    vals = (name, email, norm(d.get("title")), team_id, d.get("tz") or "UTC", avail, access)
    eid = emp_id
    if existing:
        repo.c.execute("UPDATE employees SET name=?,email=?,title=?,team_id=?,tz=?,availability=?,access=? WHERE id=?", vals + (emp_id,))
        repo.c.execute("DELETE FROM employee_skills WHERE employee_id=?", (emp_id,))
    else:
        eid = uid("emp")
        repo.c.execute("INSERT INTO employees(name,email,title,team_id,tz,availability,access,id) VALUES(?,?,?,?,?,?,?,?)", vals + (eid,))
    for sid, lvl in skills:
        repo.c.execute("INSERT INTO employee_skills VALUES(?,?,?)", (eid, sid, lvl))
    return eid


def set_availability(repo, acting, emp_id, value):
    e = repo.emp(emp_id)
    if not e:
        raise ApiError("Employee not found.", 404)
    if value not in AVAILABILITY:
        raise ApiError("Invalid availability.")
    require((acting and acting["id"] == emp_id) or can_edit_team(acting, e["teamId"]),
            "You can only change your own availability or your team's.")
    repo.c.execute("UPDATE employees SET availability=? WHERE id=?", (value, emp_id))


def delete_employee(repo, acting, emp_id):
    e = repo.emp(emp_id)
    if not e:
        raise ApiError("Employee not found.", 404)
    require(can_edit_team(acting, e["teamId"]), "You do not have permission to delete this employee.")
    if acting and acting["id"] == emp_id:
        raise ApiError("You cannot delete the user you are acting as.", 409)
    repo.c.execute("INSERT OR REPLACE INTO removed_employees VALUES(?,?)", (emp_id, e["name"]))  # keep history readable
    repo.c.execute("UPDATE teams SET lead_id=NULL WHERE lead_id=?", (emp_id,))
    repo.c.execute("DELETE FROM employees WHERE id=?", (emp_id,))  # cascades skills + assignments


# ---------------------------------------------------------------- systems + assignments
def would_cycle(repo, sys_id, deps):
    systems = {s["id"]: s for s in repo.systems()}
    seen, stack = set(), list(deps)
    while stack:
        cur = stack.pop()
        if cur == sys_id:
            return True
        if cur in seen:
            continue
        seen.add(cur)
        stack.extend(systems.get(cur, {}).get("dependsOn", []))
    return False


def active_incidents_for(repo, sys_id):
    return repo.q("SELECT id FROM incidents WHERE system_id=? AND status<>'Resolved'", sys_id)


def save_system(repo, acting, d, sys_id=None):
    existing = repo.system(sys_id) if sys_id else None
    if sys_id and not existing:
        raise ApiError("System not found.", 404)
    name = norm(d.get("name"))
    if not name:
        raise ApiError("System name is required.")
    if repo.one("SELECT 1 FROM systems WHERE lower(name)=lower(?) AND id<>?", name, sys_id or ""):
        raise ApiError("A system with this name already exists.", 409)
    owner = d.get("ownerTeamId")
    if not repo.team(owner):
        raise ApiError("Every system needs exactly one owning team.")
    require(can_edit_team(acting, owner) and (not existing or can_edit_team(acting, existing["ownerTeamId"])),
            "You do not have permission to edit this team's systems.")
    try:
        tier = int(d.get("tier"))
    except (TypeError, ValueError):
        tier = 0
    if tier not in (1, 2, 3):
        raise ApiError("Tier must be 1, 2 or 3.")
    req = list(dict.fromkeys(d.get("requiredSkills") or []))
    if any(not repo.skill(s) for s in req):
        raise ApiError("Unknown required skill.")
    deps = list(dict.fromkeys(d.get("dependsOn") or []))
    if any(not repo.system(x) for x in deps):
        raise ApiError("Unknown dependency.")
    if existing:
        if sys_id in deps:
            raise ApiError("A system cannot depend on itself.")
        if would_cycle(repo, sys_id, deps):
            raise ApiError("These dependencies would create a circular dependency.")
    sid = sys_id or uid("sys")
    vals = (name, owner, tier, norm(d.get("description")), norm(d.get("runbook")))
    if existing:
        repo.c.execute("UPDATE systems SET name=?,owner_team_id=?,tier=?,description=?,runbook=? WHERE id=?", vals + (sid,))
        repo.c.execute("DELETE FROM system_skills WHERE system_id=?", (sid,))
        repo.c.execute("DELETE FROM system_deps WHERE system_id=?", (sid,))
    else:
        repo.c.execute("INSERT INTO systems(name,owner_team_id,tier,description,runbook,id) VALUES(?,?,?,?,?,?)", vals + (sid,))
    for s in req:
        repo.c.execute("INSERT INTO system_skills VALUES(?,?)", (sid, s))
    # New systems can't be in a cycle (nothing depends on them yet), so deps are accepted on create as well.
    for x in deps:
        repo.c.execute("INSERT INTO system_deps VALUES(?,?)", (sid, x))
    return sid


def delete_system(repo, acting, sys_id):
    s = repo.system(sys_id)
    if not s:
        raise ApiError("System not found.", 404)
    require(can_edit_team(acting, s["ownerTeamId"]), "You do not have permission to delete this system.")
    if active_incidents_for(repo, sys_id):
        raise ApiError("This system has an active incident and cannot be deleted.", 409)
    repo.c.execute("DELETE FROM systems WHERE id=?", (sys_id,))  # cascades deps/skills/assignments; incident history is kept


def set_assignment(repo, acting, emp_id, sys_id, role_):
    s = repo.system(sys_id)
    if not s or not repo.emp(emp_id):
        raise ApiError("Unknown employee or system.", 404)
    if role_ not in ASSIGN_ROLES:
        raise ApiError("Invalid role.")
    require(can_edit_team(acting, s["ownerTeamId"]), "Only the owning team's lead or an admin can change assignments.")
    repo.c.execute("INSERT INTO assignments VALUES(?,?,?) ON CONFLICT(employee_id,system_id) DO UPDATE SET role=excluded.role",
                   (emp_id, sys_id, role_))


def remove_assignment(repo, acting, emp_id, sys_id):
    s = repo.system(sys_id)
    if not s:
        raise ApiError("Unknown system.", 404)
    require(can_edit_team(acting, s["ownerTeamId"]), "Only the owning team's lead or an admin can change assignments.")
    repo.c.execute("DELETE FROM assignments WHERE employee_id=? AND system_id=?", (emp_id, sys_id))


# ---------------------------------------------------------------- graph
def blast(repo, sys_id):
    systems = {s["id"]: s for s in repo.systems()}
    down, seen, queue = [], {sys_id}, [sys_id]
    while queue:
        cur = queue.pop(0)
        for s in systems.values():
            if cur in s["dependsOn"] and s["id"] not in seen:
                seen.add(s["id"])
                down.append(s)
                queue.append(s["id"])
    up, seen_u, queue = [], {sys_id}, [sys_id]
    while queue:
        s = systems.get(queue.pop(0))
        for d in (s["dependsOn"] if s else []):
            if d in seen_u:
                continue
            seen_u.add(d)
            if d in systems:
                up.append(systems[d])
                queue.append(d)
    return {"downstream": down, "upstream": up}


def related_teams(repo, sys_id):
    sys_ = repo.system(sys_id)
    if not sys_:
        return []
    teams = {t["id"]: t for t in repo.teams()}
    out = {}

    def add(s, why):
        t = teams.get(s["ownerTeamId"])
        if t:
            out.setdefault(t["id"], {"team": t, "systems": [], "why": why})["systems"].append(s)

    add(sys_, "owner")
    b = blast(repo, sys_id)
    for s in b["upstream"]:
        add(s, "upstream")
    for s in b["downstream"]:
        add(s, "downstream")
    return list(out.values())


def at_risk_systems(repo):
    out = {}
    for i in repo.incidents():
        if i["status"] != "Resolved" and i["severity"] in ("SEV1", "SEV2"):
            for s in blast(repo, i["systemId"])["downstream"]:
                out.setdefault(s["id"], []).append(i["id"])
    return out


# ---------------------------------------------------------------- queries
def overdue_info(inc):
    if inc["status"] == "Resolved":
        return None
    interval = UPDATE_INTERVAL_MIN[inc["severity"]] * MIN
    last = max([u["ts"] for u in inc["updates"]] + [inc["startedAt"]])
    due = last + interval
    n = now_ms()
    return {"last": last, "due": due, "overdue": n > due, "overdueByMs": n - due, "intervalMin": UPDATE_INTERVAL_MIN[inc["severity"]]}


def system_status(repo, sys_id):
    act = [repo.incident(r["id"]) for r in active_incidents_for(repo, sys_id)]
    if not act:
        return {"level": "ok", "label": "Operational", "incidentId": None}
    act.sort(key=lambda i: i["severity"])
    top = act[0]
    m = {"SEV1": ("major", "Major outage"), "SEV2": ("partial", "Partial outage"), "SEV3": ("degraded", "Degraded performance"), "SEV4": ("degraded", "Degraded performance")}
    return {"level": m[top["severity"]][0], "label": m[top["severity"]][1], "incidentId": top["id"]}


def metrics(repo):
    incs = repo.incidents()
    done = [i for i in incs if i["resolvedAt"]]
    by_sev = {s: 0 for s in SEVERITIES}
    by_sys = {}
    for i in incs:
        by_sev[i["severity"]] += 1
        by_sys[i["systemId"]] = by_sys.get(i["systemId"], 0) + 1
    systems = {s["id"]: s for s in repo.systems()}
    return {
        "total": len(incs), "active": sum(1 for i in incs if i["status"] != "Resolved"),
        "mttr": sum(i["resolvedAt"] - i["startedAt"] for i in done) / len(done) if done else None,
        "bySev": by_sev,
        "bySys": sorted(({"system": systems[k], "count": v} for k, v in by_sys.items() if k in systems), key=lambda x: -x["count"]),
    }


def search_people(repo, f):
    f = f or {}
    q = norm(f.get("q")).lower()
    try:
        min_level = int(f.get("level") or 1)
    except ValueError:
        min_level = 1
    skills = {s["id"]: s["name"] for s in repo.skills()}
    asg = repo.assignments()
    out = []
    for e in repo.employees():
        if f.get("team") and e["teamId"] != f["team"]:
            continue
        if f.get("avail") and e["availability"] != f["avail"]:
            continue
        if f.get("onlyAvail") and e["availability"] not in ("On-call", "Available"):
            continue
        if f.get("sys") and not any(a["employeeId"] == e["id"] and a["systemId"] == f["sys"] for a in asg):
            continue
        if f.get("skill") and not any(s["skillId"] == f["skill"] and s["level"] >= min_level for s in e["skills"]):
            continue
        if q:
            hay = " ".join([e["name"], e["title"], e["email"]] + [skills.get(s["skillId"], "") for s in e["skills"]]).lower()
            if q not in hay:
                continue
        out.append(e)
    rank = {"On-call": 0, "Available": 1, "Off-shift": 2, "On leave": 3}

    def lvl(e):
        return next((s["level"] for s in e["skills"] if s["skillId"] == f.get("skill")), 0)

    out.sort(key=lambda e: (-lvl(e) if f.get("skill") else 0, rank[e["availability"]], e["name"]))
    return out


# ---------------------------------------------------------------- recommendation engine
def recommend(repo, system_id, skills=None, exclude_ids=()):
    sys_ = repo.system(system_id)
    need = list(skills) if skills else (sys_["requiredSkills"] if sys_ else [])
    exclude = set(exclude_ids or [])
    related = blast(repo, system_id) if sys_ else {"upstream": [], "downstream": []}
    related_ids = [s["id"] for s in related["upstream"] + related["downstream"]]
    skill_names = {s["id"]: s["name"] for s in repo.skills()}
    systems = {s["id"]: s for s in repo.systems()}
    asg = repo.assignments()
    out = []
    for e in repo.employees():
        if e["id"] in exclude:
            continue
        score = relevance = 0
        reasons = []
        a = next((x for x in asg if x["employeeId"] == e["id"] and x["systemId"] == system_id), None)
        if a and sys_:
            w = ROLE_WEIGHT[a["role"]]
            score += w
            relevance += w
            reasons.append({"k": "role", "t": "%s for %s" % (a["role"], sys_["name"])})
        sk, matched = 0, []
        for sid in need:
            es = next((s for s in e["skills"] if s["skillId"] == sid), None)
            if es:
                sk += es["level"] * 8
                matched.append("%s (%s)" % (skill_names.get(sid, sid), LEVELS[es["level"]]))
        sk = min(sk, 40)
        if sk:
            score += sk
            relevance += sk
            reasons.append({"k": "skill", "t": ", ".join(matched)})
        if not a:
            dep = next((x for x in asg if x["employeeId"] == e["id"] and x["systemId"] in related_ids), None)
            if dep:
                score += 10
                relevance += 10
                reasons.append({"k": "dep", "t": "%s on related system %s" % (dep["role"], systems[dep["systemId"]]["name"])})
        if relevance <= 0:
            continue
        unavailable = False
        if e["availability"] == "On-call":
            score += 15
            reasons.append({"k": "avail", "t": "On-call now"})
        elif e["availability"] == "Available":
            score += 10
            reasons.append({"k": "avail", "t": "Available"})
            h = local_hour(e["tz"])
            if h < 7 or h >= 22:
                score -= 8
                reasons.append({"k": "warn", "t": "Night-time in " + e["tz"].split("/")[-1].replace("_", " ")})
        elif e["availability"] == "Off-shift":
            score -= 20
            reasons.append({"k": "warn", "t": "Off-shift"})
        else:
            score -= 100
            unavailable = True
            reasons.append({"k": "warn", "t": "On leave"})
        out.append({"emp": e, "score": score, "reasons": reasons, "unavailable": unavailable})
    out.sort(key=lambda r: (r["unavailable"], -r["score"], r["emp"]["name"]))
    return out


# ---------------------------------------------------------------- coverage + escalation
def coverage_gaps(repo):
    res = []
    skill_names = {s["id"]: s["name"] for s in repo.skills()}
    emps = {e["id"]: e for e in repo.employees()}
    asg_all = repo.assignments()
    for sys_ in repo.systems():
        issues = []
        asg = [a for a in asg_all if a["systemId"] == sys_["id"] and a["employeeId"] in emps]
        if not any(a["role"] == "Primary on-call" for a in asg):
            issues.append({"type": "noPrimary", "text": "No primary on-call assigned"})
        if not any(a["role"] == "Owner" for a in asg):
            issues.append({"type": "noOwner", "text": "No individual owner assigned"})
        for sid in sys_["requiredSkills"]:
            experts = [emps[a["employeeId"]] for a in asg if any(s["skillId"] == sid and s["level"] == 3 for s in emps[a["employeeId"]]["skills"])]
            if not experts:
                issues.append({"type": "noExpert", "text": "No expert in " + skill_names.get(sid, sid)})
            elif len(experts) == 1:
                issues.append({"type": "busFactor", "text": "Only one expert in %s (%s)" % (skill_names.get(sid, sid), experts[0]["name"])})
        if issues:
            res.append({"system": sys_, "issues": issues})
    w = {"noPrimary": 4, "noExpert": 3, "noOwner": 2}
    res.sort(key=lambda g: (-sum(w.get(i["type"], 1) for i in g["issues"]), g["system"]["name"]))
    return res


def escalation_chain(repo, system_id):
    sys_ = repo.system(system_id)
    chain, seen = [], set()
    if not sys_:
        return chain

    def push(e, label):
        if e and e["id"] not in seen and e["availability"] != "On leave":
            seen.add(e["id"])
            chain.append({"emp": e, "label": label})

    asg = [a for a in repo.assignments() if a["systemId"] == system_id]
    for r, label in (("Primary on-call", "Primary on-call"), ("Secondary on-call", "Secondary on-call"), ("Owner", "System owner")):
        for a in asg:
            if a["role"] == r:
                push(repo.emp(a["employeeId"]), label)
    team = repo.team(sys_["ownerTeamId"])
    if team:
        push(repo.emp(team["leadId"]), "Team lead")
    director = next((e for e in repo.employees() if re.search("director", e["title"], re.I)), None)
    push(director, "Engineering Director")
    return chain


# ---------------------------------------------------------------- incident mutations
def log(repo, inc_id, type_, text, who):
    repo.c.execute("INSERT INTO timeline VALUES(?,?,?,?,?,?)", (uid("tl"), inc_id, now_ms(), type_, text, who))


def actor(acting):
    return acting["name"] if acting else "System"


def _inc_or_404(repo, inc_id):
    inc = repo.incident(inc_id)
    if not inc:
        raise ApiError("Incident not found.", 404)
    return inc


def _touch(repo, inc_id):
    repo.c.execute("UPDATE incidents SET version=version+1 WHERE id=?", (inc_id,))


def _add_responder(repo, inc_id, emp_id):
    n = repo.one("SELECT COALESCE(MAX(seq),-1)+1 n FROM incident_responders WHERE incident_id=?", inc_id)["n"]
    repo.c.execute("INSERT INTO incident_responders VALUES(?,?,?)", (inc_id, emp_id, n))


def create_incident(repo, acting, d):
    deny_work(acting)
    title = norm(d.get("title"))
    if not title:
        raise ApiError("A title is required.")
    if len(title) > 140:
        raise ApiError("Title must be 140 characters or fewer.")
    sys_ = repo.system(d.get("systemId"))
    if not sys_:
        raise ApiError("Please choose the affected system.")
    if d.get("severity") not in SEVERITIES:
        raise ApiError("Please choose a severity.")
    n = int(repo.one("SELECT value FROM meta WHERE key='next_number'")["value"])
    repo.c.execute("UPDATE meta SET value=? WHERE key='next_number'", (str(n + 1),))
    iid, number = "inc_%d" % n, "INC-%d" % n
    who = actor(acting)
    repo.c.execute(
        "INSERT INTO incidents(id,number,title,description,system_id,severity,status,customer_impact,started_at,commander) VALUES(?,?,?,?,?,?,?,?,?,?)",
        (iid, number, title, str(d.get("description") or "").strip()[:4000], sys_["id"], d["severity"], "Investigating",
         str(d.get("customerImpact") or "").strip()[:1000], now_ms(), acting["id"] if acting else None))
    for s in dict.fromkeys(d.get("skills") or []):
        if repo.skill(s):
            repo.c.execute("INSERT INTO incident_skills VALUES(?,?)", (iid, s))
    log(repo, iid, "created", "Incident declared: %s (%s on %s)" % (title, d["severity"], sys_["name"]), who)
    if acting:
        _add_responder(repo, iid, acting["id"])
        log(repo, iid, "responder", acting["name"] + " joined the incident", who)
        log(repo, iid, "role", acting["name"] + " assigned as Incident Commander", who)
    for rid in d.get("responderIds") or []:
        if repo.emp(rid) and not repo.one("SELECT 1 FROM incident_responders WHERE incident_id=? AND employee_id=?", iid, rid):
            _add_responder(repo, iid, rid)
            log(repo, iid, "responder", repo.emp_name(rid) + " added as a suggested responder", who)
    return iid


def change_status(repo, acting, inc_id, status):
    deny_work(acting)
    inc = _inc_or_404(repo, inc_id)
    if status not in STATUSES:
        raise ApiError("Unknown status.")
    if status not in TRANSITIONS[inc["status"]]:
        raise ApiError("Cannot move from %s to %s." % (inc["status"], status), 409)
    frm = inc["status"]
    if status == "Resolved":
        repo.c.execute("UPDATE incidents SET status=?, resolved_at=? WHERE id=?", (status, now_ms(), inc_id))
    elif frm == "Resolved":
        repo.c.execute("UPDATE incidents SET status=?, resolved_at=NULL, reopen_count=reopen_count+1 WHERE id=?", (status, inc_id))
    else:
        repo.c.execute("UPDATE incidents SET status=? WHERE id=?", (status, inc_id))
    if frm == "Resolved":
        log(repo, inc_id, "status", "Incident reopened: Resolved → " + status, actor(acting))
    else:
        log(repo, inc_id, "status", "Status changed: %s → %s" % (frm, status), actor(acting))
    _touch(repo, inc_id)


def change_severity(repo, acting, inc_id, sev):
    deny_work(acting)
    inc = _inc_or_404(repo, inc_id)
    if sev not in SEVERITIES:
        raise ApiError("Invalid severity.")
    if sev == inc["severity"]:
        return
    repo.c.execute("UPDATE incidents SET severity=? WHERE id=?", (sev, inc_id))
    log(repo, inc_id, "severity", "Severity changed: %s → %s" % (inc["severity"], sev), actor(acting))
    _touch(repo, inc_id)


def add_responder(repo, acting, inc_id, emp_id):
    deny_work(acting)
    inc = _inc_or_404(repo, inc_id)
    e = repo.emp(emp_id)
    if not e:
        raise ApiError("Employee not found.", 404)
    if emp_id in inc["responders"]:
        raise ApiError(e["name"] + " is already on this incident.", 409)
    _add_responder(repo, inc_id, emp_id)
    log(repo, inc_id, "responder", e["name"] + " joined the incident", actor(acting))
    _touch(repo, inc_id)


def remove_responder(repo, acting, inc_id, emp_id):
    deny_work(acting)
    inc = _inc_or_404(repo, inc_id)
    if emp_id not in inc["responders"]:
        raise ApiError("Not a responder.", 404)
    held = [r for r, v in inc["roles"].items() if v == emp_id]
    for r in held:
        repo.c.execute("UPDATE incidents SET %s=NULL WHERE id=?" % r, (inc_id,))  # r comes from a fixed key set
    repo.c.execute("DELETE FROM incident_responders WHERE incident_id=? AND employee_id=?", (inc_id, emp_id))
    suffix = " (vacated: %s)" % ", ".join(INC_ROLES[r] for r in held) if held else ""
    log(repo, inc_id, "responder", repo.emp_name(emp_id) + " left the incident" + suffix, actor(acting))
    _touch(repo, inc_id)


def assign_role(repo, acting, inc_id, role_, emp_id):
    deny_work(acting)
    inc = _inc_or_404(repo, inc_id)
    if role_ not in INC_ROLES:
        raise ApiError("Unknown role.")
    prev = inc["roles"][role_]
    if not emp_id:
        if not prev:
            return
        repo.c.execute("UPDATE incidents SET %s=NULL WHERE id=?" % role_, (inc_id,))
        log(repo, inc_id, "role", "%s removed as %s" % (repo.emp_name(prev), INC_ROLES[role_]), actor(acting))
        _touch(repo, inc_id)
        return
    e = repo.emp(emp_id)
    if not e:
        raise ApiError("Employee not found.", 404)
    if prev == emp_id:
        return
    if emp_id not in inc["responders"]:
        _add_responder(repo, inc_id, emp_id)
        log(repo, inc_id, "responder", e["name"] + " joined the incident", actor(acting))
    repo.c.execute("UPDATE incidents SET %s=? WHERE id=?" % role_, (emp_id, inc_id))  # one holder per role
    msg = "%s handed off: %s → %s" % (INC_ROLES[role_], repo.emp_name(prev), e["name"]) if prev else "%s assigned as %s" % (e["name"], INC_ROLES[role_])
    log(repo, inc_id, "role", msg, actor(acting))
    _touch(repo, inc_id)


def notify(repo, acting, inc_id, emp_id):
    deny_work(acting)
    _inc_or_404(repo, inc_id)
    e = repo.emp(emp_id)
    if not e:
        raise ApiError("Employee not found.", 404)
    t = repo.team(e["teamId"])
    via = " via " + t["channel"] if t and t["channel"] else ""
    log(repo, inc_id, "notify", "Paged %s%s (simulated)" % (e["name"], via), actor(acting))
    _touch(repo, inc_id)


def escalate(repo, acting, inc_id):
    deny_work(acting)
    inc = _inc_or_404(repo, inc_id)
    chain = escalation_chain(repo, inc["systemId"])
    for i in range(inc["escalationLevel"] or 0, len(chain)):
        c = chain[i]
        if c["emp"]["id"] not in inc["responders"]:
            _add_responder(repo, inc_id, c["emp"]["id"])
            repo.c.execute("UPDATE incidents SET escalation_level=? WHERE id=?", (i + 1, inc_id))
            log(repo, inc_id, "escalation", "Escalated to %s (%s)" % (c["emp"]["name"], c["label"]), actor(acting))
            _touch(repo, inc_id)
            return c
    raise ApiError("No further escalation levels are available.", 409)


def involve_system_oncall(repo, acting, inc_id, sys_id):
    deny_work(acting)
    inc = _inc_or_404(repo, inc_id)
    if not repo.system(sys_id):
        raise ApiError("System not found.", 404)
    rec = next((r for r in recommend(repo, sys_id, exclude_ids=inc["responders"])
                if not r["unavailable"] and any(x["k"] == "role" for x in r["reasons"])), None)
    if not rec:
        raise ApiError("No available person is assigned to that system.", 409)
    _add_responder(repo, inc_id, rec["emp"]["id"])
    log(repo, inc_id, "responder", "%s joined the incident (on-call for %s)" % (rec["emp"]["name"], repo.system(sys_id)["name"]), actor(acting))
    _touch(repo, inc_id)
    return rec["emp"]


def add_note(repo, acting, inc_id, kind, text):
    deny_work(acting)
    _inc_or_404(repo, inc_id)
    t = str(text or "").strip()
    if not t:
        raise ApiError("Please write something first.")
    if len(t) > 2000:
        raise ApiError("Entries are limited to 2000 characters.")
    if kind not in NOTE_KINDS:
        kind = "note"
    prefix = {"note": "", "hypothesis": "Hypothesis: ", "ruledout": "Ruled out: ", "confirmed": "Confirmed cause: "}[kind]
    log(repo, inc_id, kind, prefix + t, actor(acting))
    _touch(repo, inc_id)


def post_update(repo, acting, inc_id, d):
    deny_work(acting)
    inc = _inc_or_404(repo, inc_id)
    m = str(d.get("message") or "").strip()
    if not m:
        raise ApiError("An update needs a message.")
    if len(m) > 2000:
        raise ApiError("Updates are limited to 2000 characters.")
    audience = "external" if d.get("audience") == "external" else "internal"
    repo.c.execute("INSERT INTO updates VALUES(?,?,?,?,?,?,?)", (uid("up"), inc_id, now_ms(), audience, inc["status"], m, actor(acting)))
    log(repo, inc_id, "update", "Posted %s update: %s" % (audience, m), actor(acting))
    _touch(repo, inc_id)


def add_action(repo, acting, inc_id, d):
    deny_work(acting)
    _inc_or_404(repo, inc_id)
    title = norm(d.get("title"))
    if not title:
        raise ApiError("An action needs a title.")
    if not repo.emp(d.get("ownerId")):
        raise ApiError("Please choose an owner.")
    due = d.get("due") or ""
    if due and not re.match(r"^\d{4}-\d{2}-\d{2}$", due):
        raise ApiError("Invalid due date.")
    seq = repo.one("SELECT COALESCE(MAX(seq),-1)+1 n FROM actions WHERE incident_id=?", inc_id)["n"]
    aid = uid("ac")
    repo.c.execute("INSERT INTO actions VALUES(?,?,?,?,?,?,?,?)",
                   (aid, inc_id, seq, title, d["ownerId"], due, "Open", "followup" if d.get("type") == "followup" else "mitigation"))
    log(repo, inc_id, "action", "Action added: %s (owner: %s)" % (title, repo.emp_name(d["ownerId"])), actor(acting))
    _touch(repo, inc_id)
    return aid


def _action(repo, inc_id, action_id):
    a = repo.one("SELECT * FROM actions WHERE id=? AND incident_id=?", action_id, inc_id)
    if not a:
        raise ApiError("Action not found.", 404)
    return a


def set_action_status(repo, acting, inc_id, action_id, status):
    deny_work(acting)
    _inc_or_404(repo, inc_id)
    a = _action(repo, inc_id, action_id)
    if status not in ACTION_STATUS:
        raise ApiError("Invalid status.")
    if a["status"] == status:
        return
    log(repo, inc_id, "action", 'Action "%s": %s → %s' % (a["title"], a["status"], status), actor(acting))
    repo.c.execute("UPDATE actions SET status=? WHERE id=?", (status, action_id))
    _touch(repo, inc_id)


def set_action_owner(repo, acting, inc_id, action_id, owner_id):
    deny_work(acting)
    _inc_or_404(repo, inc_id)
    a = _action(repo, inc_id, action_id)
    if not repo.emp(owner_id):
        raise ApiError("Action or owner not found.", 404)
    if a["owner_id"] == owner_id:
        return
    log(repo, inc_id, "action", 'Action "%s" reassigned: %s → %s' % (a["title"], repo.emp_name(a["owner_id"]), repo.emp_name(owner_id)), actor(acting))
    repo.c.execute("UPDATE actions SET owner_id=? WHERE id=?", (owner_id, action_id))
    _touch(repo, inc_id)


# ---------------------------------------------------------------- postmortem
def dur_text(ms):
    m = max(0, round(ms / MIN))
    h = m // 60
    return "%dh %dm" % (h, m % 60) if h else "%dm" % m


def fmt_ts(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%Y-%m-%d %H:%M UTC")


def generate_postmortem(repo, acting, inc_id):
    deny_work(acting)
    inc = _inc_or_404(repo, inc_id)
    sys_ = repo.system(inc["systemId"]) or {"name": "Unknown system"}
    tl = inc["timeline"]

    def pick(t):
        return [re.sub(r"^(Confirmed cause|Ruled out|Hypothesis): ", "", e["text"]) for e in tl if e["type"] == t]

    downstream = [s["name"] for s in blast(repo, inc["systemId"])["downstream"]] if repo.system(inc["systemId"]) else []
    team_ids = {(repo.emp(r) or {}).get("teamId") for r in inc["responders"]} - {None}
    teams = [repo.team(t)["name"] for t in team_ids if repo.team(t)]
    confirmed, ruled = pick("confirmed"), pick("ruledout")
    esc = sum(1 for e in tl if e["type"] == "escalation")
    followups = [a for a in inc["actions"] if a["type"] == "followup"]
    cmd = inc["roles"]["commander"]
    pm = dict(
        status="draft",
        summary="%s: %s. %s was affected at %s severity. The incident began on %s%s" % (
            inc["number"], inc["title"], sys_["name"], inc["severity"], fmt_ts(inc["startedAt"]),
            " and was resolved after %s." % dur_text(inc["resolvedAt"] - inc["startedAt"]) if inc["resolvedAt"] else " and is still active."),
        impact=(inc["customerImpact"] or "Customer impact not recorded.") + (" Downstream systems potentially affected: %s." % ", ".join(downstream) if downstream else ""),
        root_cause="\n".join(confirmed) if confirmed else "Root cause not yet confirmed.",
        contributing=("Ruled out during investigation:\n- " + "\n- ".join(ruled)) if ruled else "",
        went_well="%d responders from %d team(s) (%s) engaged.%s" % (
            len(inc["responders"]), len(teams), ", ".join(teams), " An Incident Commander (%s) was in place." % repo.emp_name(cmd) if cmd else ""),
        went_badly=("%d escalation(s) were needed. " % esc if esc else "") + ("The incident was reopened %d time(s). " % inc["reopenCount"] if inc["reopenCount"] else "")
        + "(Add: what slowed detection, diagnosis or recovery?)",
        lessons="\n".join("- %s (%s)" % (a["title"], repo.emp_name(a["ownerId"])) for a in followups) if followups else "(Add follow-up actions to prevent recurrence.)",
    )
    repo.c.execute(
        "INSERT INTO postmortems VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(incident_id) DO UPDATE SET status=excluded.status, summary=excluded.summary,"
        " impact=excluded.impact, root_cause=excluded.root_cause, contributing=excluded.contributing, went_well=excluded.went_well,"
        " went_badly=excluded.went_badly, lessons=excluded.lessons",
        (inc_id, pm["status"], pm["summary"], pm["impact"], pm["root_cause"], pm["contributing"], pm["went_well"], pm["went_badly"], pm["lessons"]))
    log(repo, inc_id, "note", "Postmortem draft generated from the timeline", actor(acting))
    _touch(repo, inc_id)


def save_postmortem(repo, acting, inc_id, d):
    deny_work(acting)
    _inc_or_404(repo, inc_id)
    f = lambda k: str(d.get(k) or "")[:8000]  # noqa: E731
    status = "published" if d.get("status") == "published" else "draft"
    repo.c.execute(
        "INSERT INTO postmortems VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(incident_id) DO UPDATE SET status=excluded.status, summary=excluded.summary,"
        " impact=excluded.impact, root_cause=excluded.root_cause, contributing=excluded.contributing, went_well=excluded.went_well,"
        " went_badly=excluded.went_badly, lessons=excluded.lessons",
        (inc_id, status, f("summary"), f("impact"), f("rootCause"), f("contributing"), f("wentWell"), f("wentBadly"), f("lessons")))
    _touch(repo, inc_id)


def postmortem_markdown(repo, inc_id):
    inc = _inc_or_404(repo, inc_id)
    pm = inc["postmortem"] or {}
    sys_ = repo.system(inc["systemId"]) or {"name": "Unknown"}

    def f(v):
        return v.strip() if v and v.strip() else "_Not provided_"

    cmd = inc["roles"]["commander"]
    lines = [
        "# Postmortem: %s %s" % (inc["number"], inc["title"]), "",
        "- **Severity:** %s (%s)" % (inc["severity"], SEV_LABEL[inc["severity"]]),
        "- **System:** " + sys_["name"],
        "- **Started:** " + fmt_ts(inc["startedAt"]),
        "- **Resolved:** " + ("%s (%s)" % (fmt_ts(inc["resolvedAt"]), dur_text(inc["resolvedAt"] - inc["startedAt"])) if inc["resolvedAt"] else "Still active"),
        "- **Commander:** " + (repo.emp_name(cmd) if cmd else "None"),
        "- **Status:** " + pm.get("status", "draft"), "",
        "## Summary", f(pm.get("summary")), "", "## Impact", f(pm.get("impact")), "", "## Root cause", f(pm.get("rootCause")), "",
        "## Contributing factors", f(pm.get("contributing")), "", "## What went well", f(pm.get("wentWell")), "",
        "## What went badly", f(pm.get("wentBadly")), "", "## Lessons and follow-ups", f(pm.get("lessons")), "", "## Timeline", "",
    ]
    for e in inc["timeline"]:
        lines.append("- %s [%s] %s (%s)" % (fmt_ts(e["ts"]), e["type"], e["text"], e["actor"]))
    lines += ["", "## Action items", "", "| Action | Type | Owner | Due | Status |", "|---|---|---|---|---|"]
    for a in inc["actions"]:
        lines.append("| %s | %s | %s | %s | %s |" % (a["title"].replace("|", "/"), a["type"], repo.emp_name(a["ownerId"]), a["due"] or "-", a["status"]))
    return "\n".join(lines)


# ---------------------------------------------------------------- public status page
def public_status(repo):
    """Only external updates and system health; no internal notes, people or timeline."""
    systems = []
    for s in repo.systems():
        st = system_status(repo, s["id"])
        systems.append({"id": s["id"], "name": s["name"], "description": s["description"], "level": st["level"], "label": st["label"]})
    incidents = []
    for inc in repo.incidents():
        ext = [u for u in inc["updates"] if u["audience"] == "external"]
        if inc["status"] == "Resolved" and not ext:
            continue
        sys_ = repo.system(inc["systemId"])
        incidents.append({
            "id": inc["id"], "number": inc["number"], "title": inc["title"], "status": inc["status"], "severity": inc["severity"],
            "system": sys_["name"] if sys_ else None, "startedAt": inc["startedAt"], "resolvedAt": inc["resolvedAt"],
            "updates": [{"ts": u["ts"], "status": u["status"], "message": u["message"]} for u in sorted(ext, key=lambda u: -u["ts"])],
        })
    return {"systems": systems, "incidents": incidents}
