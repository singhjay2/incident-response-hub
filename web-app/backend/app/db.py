"""SQLite connection + schema. Timestamps are epoch milliseconds (same as the frontend)."""
import os
import sqlite3
from contextlib import contextmanager

DB_PATH = os.environ.get("INCIDENTHUB_DB", os.path.join(os.path.dirname(__file__), "..", "incidenthub.db"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS skills (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS skill_aliases (skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE, alias TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY (skill_id, alias));
CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, lead_id TEXT,
  channel TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE, title TEXT NOT NULL DEFAULT '',
  team_id TEXT NOT NULL REFERENCES teams(id), tz TEXT NOT NULL DEFAULT 'UTC',
  availability TEXT NOT NULL, access TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS employee_skills (
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE, skill_id TEXT NOT NULL REFERENCES skills(id),
  level INTEGER NOT NULL CHECK (level IN (1,2,3)), PRIMARY KEY (employee_id, skill_id));
CREATE TABLE IF NOT EXISTS systems (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, owner_team_id TEXT NOT NULL REFERENCES teams(id),
  tier INTEGER NOT NULL CHECK (tier IN (1,2,3)), description TEXT NOT NULL DEFAULT '', runbook TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS system_skills (
  system_id TEXT NOT NULL REFERENCES systems(id) ON DELETE CASCADE, skill_id TEXT NOT NULL REFERENCES skills(id),
  PRIMARY KEY (system_id, skill_id));
CREATE TABLE IF NOT EXISTS system_deps (
  system_id TEXT NOT NULL REFERENCES systems(id) ON DELETE CASCADE, depends_on TEXT NOT NULL REFERENCES systems(id) ON DELETE CASCADE,
  PRIMARY KEY (system_id, depends_on));
CREATE TABLE IF NOT EXISTS assignments (
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  system_id TEXT NOT NULL REFERENCES systems(id) ON DELETE CASCADE,
  role TEXT NOT NULL, PRIMARY KEY (employee_id, system_id));
CREATE TABLE IF NOT EXISTS removed_employees (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  system_id TEXT NOT NULL, severity TEXT NOT NULL, status TEXT NOT NULL, customer_impact TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL, resolved_at INTEGER, commander TEXT, comms TEXT, tech TEXT,
  escalation_level INTEGER NOT NULL DEFAULT 0, reopen_count INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS incident_skills (incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE, skill_id TEXT NOT NULL, PRIMARY KEY (incident_id, skill_id));
CREATE TABLE IF NOT EXISTS incident_responders (
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE, employee_id TEXT NOT NULL, seq INTEGER NOT NULL,
  PRIMARY KEY (incident_id, employee_id));
CREATE TABLE IF NOT EXISTS timeline (
  id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL, type TEXT NOT NULL, text TEXT NOT NULL, actor TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_timeline_inc ON timeline(incident_id, ts);
CREATE TABLE IF NOT EXISTS updates (
  id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL, audience TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL, author TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS actions (
  id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE, seq INTEGER NOT NULL,
  title TEXT NOT NULL, owner_id TEXT NOT NULL, due TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, type TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS postmortems (
  incident_id TEXT PRIMARY KEY REFERENCES incidents(id) ON DELETE CASCADE, status TEXT NOT NULL DEFAULT 'draft',
  summary TEXT NOT NULL DEFAULT '', impact TEXT NOT NULL DEFAULT '', root_cause TEXT NOT NULL DEFAULT '',
  contributing TEXT NOT NULL DEFAULT '', went_well TEXT NOT NULL DEFAULT '', went_badly TEXT NOT NULL DEFAULT '',
  lessons TEXT NOT NULL DEFAULT '');
"""


def connect(path=None):
    conn = sqlite3.connect(path or DB_PATH, check_same_thread=False, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def init_schema(conn):
    conn.executescript(SCHEMA)


@contextmanager
def transaction(conn):
    """Atomic write block; rolls back on any exception (e.g. validation failure mid-way)."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
