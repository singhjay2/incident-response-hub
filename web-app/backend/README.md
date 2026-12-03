# IncidentHub backend

FastAPI + SQLite. Business rules are a server-side port of `js/store.js`, so behaviour matches the frontend.

## Run

```powershell
pip install -r backend/requirements.txt
python -m uvicorn backend.app.main:app --port 8000
```

Open http://localhost:8000 (frontend) or http://localhost:8000/docs (interactive API docs).
The database `backend/incidenthub.db` is created and seeded with the demo data on first start.
Set `INCIDENTHUB_DB` to use another path. `POST /api/reset-demo` (admin) restores the demo data.

## Tests

```powershell
python -m pytest backend/tests -q
```

## Auth

Mirrors the frontend's "Acting as" switcher: send `X-User-Id: <employee id>` (ids from `GET /api/users`, e.g. `dana` = admin,
`priya` = lead, `tom` = responder, `leo` = viewer). Roles are enforced on the server. No header gives 401.
Public routes (no header): `/api/health`, `/api/constants`, `/api/users`, `/api/public/status`.
This is demo-grade identity, not real authentication: put SSO/JWT in front before exposing it.

## Endpoints (all under `/api`)

| Area | Routes |
|---|---|
| State | `GET /state` (whole dataset in the frontend store's shape), `GET /me`, `POST /reset-demo` |
| Skills | `GET/POST /skills`, `POST /skills/normalize`, `DELETE /skills/{id}` |
| Teams | `GET/POST /teams`, `PUT/DELETE /teams/{id}` |
| People | `GET /employees?q&team&avail&sys&skill&level&onlyAvail`, `GET/PUT/DELETE /employees/{id}`, `POST /employees`, `PATCH /employees/{id}/availability` |
| Systems | `GET/POST /systems`, `GET/PUT/DELETE /systems/{id}`, `PUT/DELETE /systems/{id}/assignments/{empId}`, `GET /systems/{id}/blast-radius`, `GET /systems/{id}/escalation-chain` |
| Insight | `GET /recommendations?systemId&skills&exclude`, `GET /coverage-gaps`, `GET /metrics`, `GET /at-risk-systems` |
| Incidents | `GET/POST /incidents`, `GET /incidents/{id}`, `POST .../status`, `.../severity`, `.../responders`, `DELETE .../responders/{emp}`, `PUT .../roles/{role}`, `POST .../notify`, `.../escalate`, `.../involve-system`, `.../notes`, `.../updates`, `.../actions`, `PATCH .../actions/{id}`, `GET .../recommendations` |
| Postmortem | `POST .../postmortem/generate`, `PUT .../postmortem`, `GET .../postmortem.md` |
| Public | `GET /public/status` (external updates and system health only) |

Errors are `{"ok": false, "error": "..."}` with 400 validation, 401 no user, 403 permission, 404 missing, 409 conflict.
Writes run in one transaction, so a failed request changes nothing. The timeline is append-only (no edit/delete routes).

## Not done yet

- The frontend still uses localStorage. Wiring it to this API means making `js/store.js` async (fetch calls) and polling for live updates.
- Paging is simulated (a timeline entry), same as the frontend. No Slack/email integration.
- CSV import and the 5-whys section are not built.
