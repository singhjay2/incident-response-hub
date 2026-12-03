/* Data store + all business logic (no DOM). Persisted to localStorage. */
(function (IH) {
  'use strict';

  const C = IH.consts = {
    SEVERITIES: ['SEV1', 'SEV2', 'SEV3', 'SEV4'],
    SEV_LABEL: { SEV1: 'Critical', SEV2: 'Major', SEV3: 'Minor', SEV4: 'Low' },
    STATUSES: ['Investigating', 'Identified', 'Mitigating', 'Monitoring', 'Resolved'],
    TRANSITIONS: {
      Investigating: ['Identified', 'Mitigating'],
      Identified: ['Investigating', 'Mitigating'],
      Mitigating: ['Identified', 'Monitoring'],
      Monitoring: ['Mitigating', 'Resolved'],
      Resolved: ['Investigating']
    },
    UPDATE_INTERVAL_MIN: { SEV1: 15, SEV2: 30, SEV3: 60, SEV4: 240 },
    LEVELS: { 1: 'Familiar', 2: 'Proficient', 3: 'Expert' },
    ASSIGN_ROLES: ['Owner', 'Primary on-call', 'Secondary on-call', 'Contributor'],
    ROLE_WEIGHT: { 'Primary on-call': 50, 'Owner': 40, 'Secondary on-call': 35, 'Contributor': 20 },
    AVAILABILITY: ['On-call', 'Available', 'Off-shift', 'On leave'],
    ACCESS: ['admin', 'lead', 'responder', 'viewer'],
    INC_ROLES: { commander: 'Incident Commander', comms: 'Communications Lead', tech: 'Tech Lead' },
    NOTE_KINDS: { note: 'Note', hypothesis: 'Hypothesis', ruledout: 'Ruled out', confirmed: 'Confirmed cause' },
    ACTION_STATUS: ['Open', 'In progress', 'Done'],
    TIMEZONES: ['UTC', 'America/Los_Angeles', 'America/Chicago', 'America/New_York', 'America/Mexico_City', 'America/Sao_Paulo',
      'Europe/London', 'Europe/Berlin', 'Europe/Madrid', 'Europe/Rome', 'Europe/Prague', 'Africa/Lagos', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Seoul', 'Asia/Tokyo', 'Australia/Sydney']
  };

  let S = null, KEY = 'incidenthub.v1';
  const listeners = [];
  const store = IH.store = {};

  // ---------- helpers ----------
  const uid = (p) => p + '_' + Math.random().toString(36).slice(2, 9);
  const ok = (extra) => Object.assign({ ok: true }, extra || {});
  const err = (msg) => ({ ok: false, error: msg });
  const norm = (s) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
  const find = (arr, id) => arr.find((x) => x.id === id) || null;
  const MIN = 60000;

  function persist() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage unavailable: keep in memory */ } }
  function commit() { persist(); listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } }); }

  store.init = function (opts) {
    opts = opts || {};
    KEY = opts.key || KEY;
    let loaded = null;
    if (!opts.fresh) {
      try { const raw = localStorage.getItem(KEY); if (raw) loaded = JSON.parse(raw); } catch (e) { loaded = null; }
    }
    if (loaded && loaded.meta && loaded.meta.version === 1) S = loaded;
    else { S = IH.buildSeed(opts.now); persist(); }
  };
  store.key = () => KEY;
  store.subscribe = (fn) => listeners.push(fn);
  store.reload = function () { try { const raw = localStorage.getItem(KEY); if (raw) S = JSON.parse(raw); } catch (e) { /* ignore */ } };
  store.reset = function (now) { S = IH.buildSeed(now); commit(); };
  store.data = () => S;

  // ---------- lookups ----------
  store.team = (id) => find(S.teams, id);
  store.emp = (id) => find(S.employees, id);
  store.sys = (id) => find(S.systems, id);
  store.skill = (id) => find(S.skills, id);
  store.inc = (id) => find(S.incidents, id);
  store.skillName = (id) => (store.skill(id) || { name: id }).name;
  store.teamName = (id) => (store.team(id) || { name: 'Unknown team' }).name;
  store.empName = (id) => {
    const e = store.emp(id);
    if (e) return e.name;
    return S.removedNames[id] ? S.removedNames[id] + ' (former)' : 'Unknown';
  };
  store.assignmentsOf = (empId) => S.assignments.filter((a) => a.employeeId === empId && store.sys(a.systemId));
  store.assignmentsFor = (sysId) => S.assignments.filter((a) => a.systemId === sysId && store.emp(a.employeeId));
  store.membersOf = (teamId) => S.employees.filter((e) => e.teamId === teamId);
  store.systemsOf = (teamId) => S.systems.filter((s) => s.ownerTeamId === teamId);

  // ---------- current user + permissions ----------
  store.currentUser = () => store.emp(S.meta.currentUserId) || S.employees.find((e) => e.access === 'admin') || S.employees[0] || null;
  store.setCurrentUser = function (id) { S.meta.currentUserId = id; commit(); };
  store.role = () => { const u = store.currentUser(); return u ? u.access : 'viewer'; };
  store.isAdmin = () => store.role() === 'admin';
  store.canWork = () => store.role() !== 'viewer';
  store.canManageSkills = () => ['admin', 'lead'].includes(store.role());
  store.canEditTeam = (teamId) => {
    const r = store.role(), u = store.currentUser();
    return r === 'admin' || (r === 'lead' && !!u && u.teamId === teamId);
  };
  const actor = () => { const u = store.currentUser(); return u ? u.name : 'System'; };
  const denyWork = () => (store.canWork() ? null : err('Viewers have read-only access.'));

  // ---------- time helpers ----------
  store.localHour = function (tz, ts) {
    try { return Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }).format(ts || Date.now())); } catch (e) { return 12; }
  };
  store.localTime = function (tz, ts) {
    try { return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).format(ts || Date.now()); } catch (e) { return '--:--'; }
  };
  store.today = function () {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };

  // ---------- skills ----------
  store.normalizeSkill = function (name, opts) {
    const n = norm(name).toLowerCase();
    if (!n) return err('Skill name is required.');
    const hit = S.skills.find((s) => s.name.toLowerCase() === n || s.aliases.some((a) => a.toLowerCase() === n));
    if (hit) return ok({ skill: hit, created: false });
    if (opts && opts.create === false) return err('No matching skill.');
    if (!store.canManageSkills()) return err('Only admins and team leads can add new skills.');
    const skill = { id: uid('sk'), name: norm(name), aliases: [] };
    S.skills.push(skill);
    commit();
    return ok({ skill: skill, created: true });
  };
  store.addSkill = function (name, aliasCsv) {
    if (!store.canManageSkills()) return err('Only admins and team leads can manage skills.');
    const n = norm(name);
    if (!n) return err('Skill name is required.');
    const existing = store.normalizeSkill(n, { create: false });
    if (existing.ok) return err('"' + n + '" already exists as "' + existing.skill.name + '".');
    const aliases = [];
    String(aliasCsv || '').split(',').map((a) => norm(a).toLowerCase()).filter(Boolean).forEach((a) => {
      if (!aliases.includes(a) && !store.normalizeSkill(a, { create: false }).ok) aliases.push(a);
    });
    const skill = { id: uid('sk'), name: n, aliases: aliases };
    S.skills.push(skill);
    commit();
    return ok({ skill: skill });
  };
  store.skillUsage = (id) => ({
    people: S.employees.filter((e) => e.skills.some((s) => s.skillId === id)).length,
    systems: S.systems.filter((s) => s.requiredSkills.includes(id)).length
  });
  store.deleteSkill = function (id) {
    if (!store.canManageSkills()) return err('Only admins and team leads can manage skills.');
    const u = store.skillUsage(id);
    if (u.people || u.systems) return err('This skill is still used by ' + u.people + ' people and ' + u.systems + ' systems.');
    S.skills = S.skills.filter((s) => s.id !== id);
    commit();
    return ok();
  };

  // ---------- teams ----------
  store.saveTeam = function (d) {
    const existing = d.id ? store.team(d.id) : null;
    if (d.id && !existing) return err('Team not found.');
    const name = norm(d.name);
    if (!name) return err('Team name is required.');
    if (S.teams.some((t) => t.id !== d.id && t.name.toLowerCase() === name.toLowerCase())) return err('A team with this name already exists.');
    if (existing ? !store.canEditTeam(existing.id) : !store.isAdmin()) return err('You do not have permission to do this.');
    if (d.leadId && !store.emp(d.leadId)) return err('Unknown team lead.');
    const rec = existing || { id: uid('team') };
    rec.name = name; rec.leadId = d.leadId || null; rec.channel = norm(d.channel); rec.description = norm(d.description);
    if (!existing) S.teams.push(rec);
    commit();
    return ok({ id: rec.id });
  };
  store.deleteTeam = function (id) {
    if (!store.isAdmin()) return err('Only admins can delete teams.');
    const n = store.membersOf(id).length, s = store.systemsOf(id).length;
    if (n || s) return err('This team still has ' + n + ' employees and ' + s + ' systems. Reassign them first.');
    S.teams = S.teams.filter((t) => t.id !== id);
    commit();
    return ok();
  };

  // ---------- employees ----------
  store.saveEmployee = function (d) {
    const existing = d.id ? store.emp(d.id) : null;
    if (d.id && !existing) return err('Employee not found.');
    const name = norm(d.name), email = norm(d.email).toLowerCase();
    if (!name) return err('Name is required.');
    if (!email || !isEmail(email)) return err('A valid email address is required.');
    if (S.employees.some((e) => e.id !== d.id && e.email.toLowerCase() === email)) return err('Another employee already uses this email.');
    if (!store.team(d.teamId)) return err('Please choose a team.');
    if (!store.canEditTeam(d.teamId) || (existing && !store.canEditTeam(existing.teamId))) return err('You do not have permission to edit this team.');
    if (!C.AVAILABILITY.includes(d.availability)) return err('Invalid availability.');
    if (!C.ACCESS.includes(d.access)) return err('Invalid access role.');
    if (!store.isAdmin() && (d.access === 'admin' || d.access === 'lead') && !(existing && existing.access === d.access)) return err('Only admins can grant admin or lead access.');
    const seen = new Set(), skills = [];
    for (const s of d.skills || []) {
      if (!store.skill(s.skillId)) return err('Unknown skill selected.');
      const lvl = Number(s.level);
      if (![1, 2, 3].includes(lvl)) return err('Skill level must be Familiar, Proficient or Expert.');
      if (seen.has(s.skillId)) return err('"' + store.skillName(s.skillId) + '" is listed twice.');
      seen.add(s.skillId);
      skills.push({ skillId: s.skillId, level: lvl });
    }
    const rec = existing || { id: uid('emp') };
    Object.assign(rec, { name: name, email: email, title: norm(d.title), teamId: d.teamId, tz: d.tz || 'UTC', availability: d.availability, access: d.access, skills: skills });
    if (!existing) S.employees.push(rec);
    commit();
    return ok({ id: rec.id });
  };
  store.setAvailability = function (empId, value) {
    const e = store.emp(empId);
    if (!e) return err('Employee not found.');
    if (!C.AVAILABILITY.includes(value)) return err('Invalid availability.');
    const me = store.currentUser();
    if (!(me && me.id === empId) && !store.canEditTeam(e.teamId)) return err('You can only change your own availability or your team\'s.');
    e.availability = value;
    commit();
    return ok();
  };
  store.deleteEmployee = function (id) {
    const e = store.emp(id);
    if (!e) return err('Employee not found.');
    if (!store.canEditTeam(e.teamId)) return err('You do not have permission to delete this employee.');
    if (S.meta.currentUserId === id) return err('You cannot delete the user you are acting as.');
    S.removedNames[id] = e.name;           // keep incident history readable
    S.employees = S.employees.filter((x) => x.id !== id);
    S.assignments = S.assignments.filter((a) => a.employeeId !== id);
    S.teams.forEach((t) => { if (t.leadId === id) t.leadId = null; });
    commit();
    return ok();
  };

  // ---------- systems + assignments ----------
  store.wouldCycle = function (sysId, deps) {
    // would giving `sysId` the dependencies `deps` create a loop?
    const seen = new Set();
    const stack = (deps || []).slice();
    while (stack.length) {
      const cur = stack.pop();
      if (cur === sysId) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      const s = store.sys(cur);
      if (s) s.dependsOn.forEach((d) => stack.push(d));
    }
    return false;
  };
  store.saveSystem = function (d) {
    const existing = d.id ? store.sys(d.id) : null;
    if (d.id && !existing) return err('System not found.');
    const name = norm(d.name);
    if (!name) return err('System name is required.');
    if (S.systems.some((s) => s.id !== d.id && s.name.toLowerCase() === name.toLowerCase())) return err('A system with this name already exists.');
    if (!store.team(d.ownerTeamId)) return err('Every system needs exactly one owning team.');
    if (!store.canEditTeam(d.ownerTeamId) || (existing && !store.canEditTeam(existing.ownerTeamId))) return err('You do not have permission to edit this team\'s systems.');
    const tier = Number(d.tier);
    if (![1, 2, 3].includes(tier)) return err('Tier must be 1, 2 or 3.');
    const req = Array.from(new Set(d.requiredSkills || []));
    if (req.some((id) => !store.skill(id))) return err('Unknown required skill.');
    const deps = Array.from(new Set(d.dependsOn || []));
    if (deps.some((id) => !store.sys(id))) return err('Unknown dependency.');
    if (existing) {
      if (deps.includes(existing.id)) return err('A system cannot depend on itself.');
      if (store.wouldCycle(existing.id, deps)) return err('These dependencies would create a circular dependency.');
    }
    const rec = existing || { id: uid('sys') };
    Object.assign(rec, { name: name, ownerTeamId: d.ownerTeamId, tier: tier, description: norm(d.description), requiredSkills: req, dependsOn: deps, runbook: norm(d.runbook) });
    if (!existing) S.systems.push(rec);
    commit();
    return ok({ id: rec.id });
  };
  store.deleteSystem = function (id) {
    const s = store.sys(id);
    if (!s) return err('System not found.');
    if (!store.canEditTeam(s.ownerTeamId)) return err('You do not have permission to delete this system.');
    if (store.activeIncidentsFor(id).length) return err('This system has an active incident and cannot be deleted.');
    S.systems = S.systems.filter((x) => x.id !== id);
    S.systems.forEach((x) => { x.dependsOn = x.dependsOn.filter((d) => d !== id); });
    S.assignments = S.assignments.filter((a) => a.systemId !== id);
    commit();
    return ok();
  };
  store.setAssignment = function (empId, sysId, role) {
    const s = store.sys(sysId);
    if (!s || !store.emp(empId)) return err('Unknown employee or system.');
    if (!C.ASSIGN_ROLES.includes(role)) return err('Invalid role.');
    if (!store.canEditTeam(s.ownerTeamId)) return err('Only the owning team\'s lead or an admin can change assignments.');
    const a = S.assignments.find((x) => x.employeeId === empId && x.systemId === sysId);
    if (a) a.role = role; else S.assignments.push({ employeeId: empId, systemId: sysId, role: role });
    commit();
    return ok();
  };
  store.removeAssignment = function (empId, sysId) {
    const s = store.sys(sysId);
    if (!s) return err('Unknown system.');
    if (!store.canEditTeam(s.ownerTeamId)) return err('Only the owning team\'s lead or an admin can change assignments.');
    S.assignments = S.assignments.filter((x) => !(x.employeeId === empId && x.systemId === sysId));
    commit();
    return ok();
  };

  // ---------- graph: blast radius ----------
  store.blast = function (sysId) {
    const down = [], up = [];
    const seen = new Set([sysId]), q = [sysId];
    while (q.length) {
      const cur = q.shift();
      S.systems.forEach((s) => { if (s.dependsOn.includes(cur) && !seen.has(s.id)) { seen.add(s.id); down.push(s); q.push(s.id); } });
    }
    const seenU = new Set([sysId]), qu = [sysId];
    while (qu.length) {
      const s = store.sys(qu.shift());
      (s ? s.dependsOn : []).forEach((d) => {
        if (seenU.has(d)) return;
        seenU.add(d);
        const ds = store.sys(d);
        if (ds) { up.push(ds); qu.push(d); }
      });
    }
    return { downstream: down, upstream: up };
  };

  // ---------- incidents: queries ----------
  const isActive = (i) => i.status !== 'Resolved';
  store.activeIncidents = () => S.incidents.filter(isActive);
  store.resolvedIncidents = () => S.incidents.filter((i) => !isActive(i));
  store.activeIncidentsFor = (sysId) => S.incidents.filter((i) => isActive(i) && i.systemId === sysId);
  store.incidentsFor = (sysId) => S.incidents.filter((i) => i.systemId === sysId);
  store.incidentsOfEmployee = (empId) => S.incidents.filter((i) => i.responders.includes(empId));
  store.sortedTimeline = (inc) => inc.timeline.slice().sort((a, b) => a.ts - b.ts);
  store.overdueInfo = function (inc) {
    if (!isActive(inc)) return null;
    const interval = C.UPDATE_INTERVAL_MIN[inc.severity] * MIN;
    const last = inc.updates.reduce((m, u) => Math.max(m, u.ts), inc.startedAt);
    const due = last + interval;
    return { last: last, due: due, overdue: Date.now() > due, overdueByMs: Date.now() - due, intervalMin: C.UPDATE_INTERVAL_MIN[inc.severity] };
  };
  store.systemStatus = function (sysId) {
    const act = store.activeIncidentsFor(sysId);
    if (!act.length) return { level: 'ok', label: 'Operational', incident: null };
    act.sort((a, b) => a.severity.localeCompare(b.severity));
    const top = act[0];
    const map = { SEV1: ['major', 'Major outage'], SEV2: ['partial', 'Partial outage'], SEV3: ['degraded', 'Degraded performance'], SEV4: ['degraded', 'Degraded performance'] };
    return { level: map[top.severity][0], label: map[top.severity][1], incident: top };
  };
  store.atRiskSystems = function () {
    // systems that depend (even indirectly) on a system with an active SEV1/SEV2
    const out = {};
    S.incidents.filter((i) => isActive(i) && (i.severity === 'SEV1' || i.severity === 'SEV2')).forEach((i) => {
      store.blast(i.systemId).downstream.forEach((s) => { (out[s.id] = out[s.id] || []).push(i); });
    });
    return out;
  };
  store.metrics = function () {
    const done = S.incidents.filter((i) => i.resolvedAt);
    const bySev = { SEV1: 0, SEV2: 0, SEV3: 0, SEV4: 0 };
    const bySys = {};
    S.incidents.forEach((i) => { bySev[i.severity]++; bySys[i.systemId] = (bySys[i.systemId] || 0) + 1; });
    return {
      total: S.incidents.length, active: store.activeIncidents().length,
      mttr: done.length ? done.reduce((a, i) => a + (i.resolvedAt - i.startedAt), 0) / done.length : null,
      bySev: bySev,
      bySys: Object.keys(bySys).map((id) => ({ system: store.sys(id), count: bySys[id] })).filter((x) => x.system).sort((a, b) => b.count - a.count)
    };
  };

  // ---------- people search ----------
  store.searchPeople = function (f) {
    f = f || {};
    const q = norm(f.q).toLowerCase();
    const minLevel = Number(f.level) || 1;
    let list = S.employees.filter((e) => {
      if (f.team && e.teamId !== f.team) return false;
      if (f.avail && e.availability !== f.avail) return false;
      if (f.onlyAvail && !['On-call', 'Available'].includes(e.availability)) return false;
      if (f.sys && !S.assignments.some((a) => a.employeeId === e.id && a.systemId === f.sys)) return false;
      if (f.skill && !e.skills.some((s) => s.skillId === f.skill && s.level >= minLevel)) return false;
      if (q) {
        const hay = (e.name + ' ' + e.title + ' ' + e.email + ' ' + e.skills.map((s) => store.skillName(s.skillId)).join(' ')).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const rank = { 'On-call': 0, 'Available': 1, 'Off-shift': 2, 'On leave': 3 };
    list.sort((a, b) => {
      if (f.skill) {
        const la = a.skills.find((s) => s.skillId === f.skill).level, lb = b.skills.find((s) => s.skillId === f.skill).level;
        if (la !== lb) return lb - la;
      }
      if (rank[a.availability] !== rank[b.availability]) return rank[a.availability] - rank[b.availability];
      return a.name.localeCompare(b.name);
    });
    return list;
  };

  // ---------- recommendation engine ----------
  store.recommend = function (opts) {
    const systemId = opts.systemId, sys = store.sys(systemId);
    const need = opts.skills && opts.skills.length ? opts.skills : (sys ? sys.requiredSkills : []);
    const exclude = new Set(opts.excludeIds || []);
    const related = sys ? store.blast(systemId) : { upstream: [], downstream: [] };
    const relatedIds = related.upstream.concat(related.downstream).map((s) => s.id);
    const out = [];
    S.employees.forEach((e) => {
      if (exclude.has(e.id)) return;
      let score = 0, relevance = 0;
      const reasons = [];
      const a = S.assignments.find((x) => x.employeeId === e.id && x.systemId === systemId);
      if (a && sys) { score += C.ROLE_WEIGHT[a.role]; relevance += C.ROLE_WEIGHT[a.role]; reasons.push({ k: 'role', t: a.role + ' for ' + sys.name }); }
      let sk = 0;
      const matched = [];
      need.forEach((sid) => {
        const es = e.skills.find((s) => s.skillId === sid);
        if (es) { sk += es.level * 8; matched.push(store.skillName(sid) + ' (' + C.LEVELS[es.level] + ')'); }
      });
      sk = Math.min(sk, 40);
      if (sk) { score += sk; relevance += sk; reasons.push({ k: 'skill', t: matched.join(', ') }); }
      if (!a) {
        const dep = S.assignments.find((x) => x.employeeId === e.id && relatedIds.includes(x.systemId));
        if (dep) { score += 10; relevance += 10; reasons.push({ k: 'dep', t: dep.role + ' on related system ' + store.sys(dep.systemId).name }); }
      }
      if (relevance <= 0) return;
      let unavailable = false;
      if (e.availability === 'On-call') { score += 15; reasons.push({ k: 'avail', t: 'On-call now' }); }
      else if (e.availability === 'Available') {
        score += 10; reasons.push({ k: 'avail', t: 'Available' });
        const h = store.localHour(e.tz);
        if (h < 7 || h >= 22) { score -= 8; reasons.push({ k: 'warn', t: 'Night-time in ' + e.tz.split('/').pop().replace(/_/g, ' ') }); }
      } else if (e.availability === 'Off-shift') { score -= 20; reasons.push({ k: 'warn', t: 'Off-shift' }); }
      else { score -= 100; unavailable = true; reasons.push({ k: 'warn', t: 'On leave' }); }
      out.push({ emp: e, score: score, reasons: reasons, unavailable: unavailable });
    });
    out.sort((x, y) => (x.unavailable - y.unavailable) || (y.score - x.score) || x.emp.name.localeCompare(y.emp.name));
    return out;
  };
  store.recommendFor = (inc) => store.recommend({ systemId: inc.systemId, skills: inc.skills, excludeIds: inc.responders });

  // teams worth involving: owning team + teams owning related systems
  store.relatedTeams = function (systemId) {
    const sys = store.sys(systemId);
    if (!sys) return [];
    const map = new Map();
    const add = (s, why) => {
      const t = store.team(s.ownerTeamId);
      if (!t) return;
      if (!map.has(t.id)) map.set(t.id, { team: t, systems: [], why: why });
      map.get(t.id).systems.push(s);
    };
    add(sys, 'owner');
    const b = store.blast(systemId);
    b.upstream.forEach((s) => add(s, 'upstream'));
    b.downstream.forEach((s) => add(s, 'downstream'));
    return Array.from(map.values());
  };

  // ---------- coverage gaps ----------
  store.coverageGaps = function () {
    const res = [];
    S.systems.forEach((sys) => {
      const issues = [];
      const asg = store.assignmentsFor(sys.id);
      if (!asg.some((a) => a.role === 'Primary on-call')) issues.push({ type: 'noPrimary', text: 'No primary on-call assigned' });
      if (!asg.some((a) => a.role === 'Owner')) issues.push({ type: 'noOwner', text: 'No individual owner assigned' });
      sys.requiredSkills.forEach((sid) => {
        const experts = asg.map((a) => store.emp(a.employeeId)).filter((e) => e && e.skills.some((s) => s.skillId === sid && s.level === 3));
        if (experts.length === 0) issues.push({ type: 'noExpert', text: 'No expert in ' + store.skillName(sid) });
        else if (experts.length === 1) issues.push({ type: 'busFactor', text: 'Only one expert in ' + store.skillName(sid) + ' (' + experts[0].name + ')' });
      });
      if (issues.length) res.push({ system: sys, issues: issues });
    });
    const weight = (g) => g.issues.reduce((n, i) => n + (i.type === 'noPrimary' ? 4 : i.type === 'noExpert' ? 3 : i.type === 'noOwner' ? 2 : 1), 0);
    res.sort((a, b) => weight(b) - weight(a) || a.system.name.localeCompare(b.system.name));
    return res;
  };

  // ---------- escalation ----------
  store.escalationChain = function (systemId) {
    const sys = store.sys(systemId), chain = [], seen = new Set();
    if (!sys) return chain;
    const push = (e, label) => { if (e && !seen.has(e.id) && e.availability !== 'On leave') { seen.add(e.id); chain.push({ emp: e, label: label }); } };
    const asg = store.assignmentsFor(systemId);
    asg.filter((a) => a.role === 'Primary on-call').forEach((a) => push(store.emp(a.employeeId), 'Primary on-call'));
    asg.filter((a) => a.role === 'Secondary on-call').forEach((a) => push(store.emp(a.employeeId), 'Secondary on-call'));
    asg.filter((a) => a.role === 'Owner').forEach((a) => push(store.emp(a.employeeId), 'System owner'));
    const team = store.team(sys.ownerTeamId);
    if (team) push(store.emp(team.leadId), 'Team lead');
    push(S.employees.find((e) => /director/i.test(e.title)), 'Engineering Director');
    return chain;
  };

  // ---------- incidents: mutations ----------
  function log(inc, type, text, who) { inc.timeline.push({ id: uid('tl'), ts: Date.now(), type: type, text: text, actor: who || actor() }); }
  function withInc(id, fn) {
    const d = denyWork(); if (d) return d;
    const inc = store.inc(id);
    if (!inc) return err('Incident not found.');
    const r = fn(inc);
    if (r && r.ok === false) return r;
    commit();
    return r || ok();
  }

  store.createIncident = function (d) {
    const dn = denyWork(); if (dn) return dn;
    const title = norm(d.title);
    if (!title) return err('A title is required.');
    if (title.length > 140) return err('Title must be 140 characters or fewer.');
    const sys = store.sys(d.systemId);
    if (!sys) return err('Please choose the affected system.');
    if (!C.SEVERITIES.includes(d.severity)) return err('Please choose a severity.');
    const me = store.currentUser();
    const inc = {
      id: 'inc_' + S.meta.nextNumber, number: 'INC-' + S.meta.nextNumber, title: title, description: String(d.description || '').trim().slice(0, 4000),
      systemId: sys.id, severity: d.severity, status: 'Investigating', customerImpact: String(d.customerImpact || '').trim().slice(0, 1000),
      skills: (d.skills || []).filter((s) => store.skill(s)), startedAt: Date.now(), resolvedAt: null,
      roles: { commander: null, comms: null, tech: null }, responders: [], escalationLevel: 0, reopenCount: 0,
      timeline: [], updates: [], actions: [], postmortem: null
    };
    S.meta.nextNumber++;
    log(inc, 'created', 'Incident declared: ' + title + ' (' + d.severity + ' on ' + sys.name + ')');
    if (me) {
      inc.responders.push(me.id);
      inc.roles.commander = me.id;
      log(inc, 'responder', me.name + ' joined the incident');
      log(inc, 'role', me.name + ' assigned as Incident Commander');
    }
    (d.responderIds || []).forEach((id) => {
      if (store.emp(id) && !inc.responders.includes(id)) { inc.responders.push(id); log(inc, 'responder', store.empName(id) + ' added as a suggested responder'); }
    });
    S.incidents.unshift(inc);
    commit();
    return ok({ id: inc.id });
  };

  store.changeStatus = (id, status) => withInc(id, (inc) => {
    if (!C.STATUSES.includes(status)) return err('Unknown status.');
    if (!C.TRANSITIONS[inc.status].includes(status)) return err('Cannot move from ' + inc.status + ' to ' + status + '.');
    const from = inc.status;
    inc.status = status;
    if (status === 'Resolved') inc.resolvedAt = Date.now();
    if (from === 'Resolved') { inc.resolvedAt = null; inc.reopenCount = (inc.reopenCount || 0) + 1; log(inc, 'status', 'Incident reopened: Resolved → ' + status); }
    else log(inc, 'status', 'Status changed: ' + from + ' → ' + status);
  });

  store.changeSeverity = (id, sev) => withInc(id, (inc) => {
    if (!C.SEVERITIES.includes(sev)) return err('Invalid severity.');
    if (sev === inc.severity) return ok();
    const from = inc.severity;
    inc.severity = sev;
    log(inc, 'severity', 'Severity changed: ' + from + ' → ' + sev);
  });

  store.addResponder = (id, empId, quiet) => withInc(id, (inc) => {
    const e = store.emp(empId);
    if (!e) return err('Employee not found.');
    if (inc.responders.includes(empId)) return err(e.name + ' is already on this incident.');
    inc.responders.push(empId);
    log(inc, 'responder', e.name + ' joined the incident' + (quiet ? '' : ''));
  });

  store.holdsRoles = (inc, empId) => Object.keys(inc.roles).filter((r) => inc.roles[r] === empId);
  store.removeResponder = (id, empId) => withInc(id, (inc) => {
    if (!inc.responders.includes(empId)) return err('Not a responder.');
    const held = store.holdsRoles(inc, empId);
    held.forEach((r) => { inc.roles[r] = null; });
    inc.responders = inc.responders.filter((x) => x !== empId);
    log(inc, 'responder', store.empName(empId) + ' left the incident' + (held.length ? ' (vacated: ' + held.map((r) => C.INC_ROLES[r]).join(', ') + ')' : ''));
  });

  store.assignRole = (id, role, empId) => withInc(id, (inc) => {
    if (!C.INC_ROLES[role]) return err('Unknown role.');
    const prev = inc.roles[role];
    if (!empId) {
      if (!prev) return ok();
      inc.roles[role] = null;
      log(inc, 'role', store.empName(prev) + ' removed as ' + C.INC_ROLES[role]);
      return;
    }
    const e = store.emp(empId);
    if (!e) return err('Employee not found.');
    if (prev === empId) return ok();
    if (!inc.responders.includes(empId)) { inc.responders.push(empId); log(inc, 'responder', e.name + ' joined the incident'); }
    inc.roles[role] = empId;           // one holder per role
    log(inc, 'role', prev ? C.INC_ROLES[role] + ' handed off: ' + store.empName(prev) + ' → ' + e.name : e.name + ' assigned as ' + C.INC_ROLES[role]);
  });

  store.notify = (id, empId) => withInc(id, (inc) => {
    const e = store.emp(empId);
    if (!e) return err('Employee not found.');
    const t = store.team(e.teamId);
    log(inc, 'notify', 'Paged ' + e.name + (t && t.channel ? ' via ' + t.channel : '') + ' (simulated)');
  });

  store.escalate = (id) => withInc(id, (inc) => {
    const chain = store.escalationChain(inc.systemId);
    for (let i = inc.escalationLevel || 0; i < chain.length; i++) {
      if (!inc.responders.includes(chain[i].emp.id)) {
        const c = chain[i];
        inc.responders.push(c.emp.id);
        inc.escalationLevel = i + 1;
        log(inc, 'escalation', 'Escalated to ' + c.emp.name + ' (' + c.label + ')');
        return ok({ who: c.emp, label: c.label });
      }
    }
    return err('No further escalation levels are available.');
  });

  store.involveSystemOncall = (id, sysId) => withInc(id, (inc) => {
    const rec = store.recommend({ systemId: sysId, excludeIds: inc.responders }).find((r) => !r.unavailable && r.reasons.some((x) => x.k === 'role'));
    if (!rec) return err('No available person is assigned to that system.');
    inc.responders.push(rec.emp.id);
    log(inc, 'responder', rec.emp.name + ' joined the incident (on-call for ' + store.sys(sysId).name + ')');
    return ok({ who: rec.emp });
  });

  store.addNote = (id, kind, text) => withInc(id, (inc) => {
    const t = String(text || '').trim();
    if (!t) return err('Please write something first.');
    if (t.length > 2000) return err('Entries are limited to 2000 characters.');
    if (!C.NOTE_KINDS[kind]) kind = 'note';
    const prefix = { note: '', hypothesis: 'Hypothesis: ', ruledout: 'Ruled out: ', confirmed: 'Confirmed cause: ' }[kind];
    log(inc, kind, prefix + t);
  });

  store.postUpdate = (id, d) => withInc(id, (inc) => {
    const m = String(d.message || '').trim();
    if (!m) return err('An update needs a message.');
    if (m.length > 2000) return err('Updates are limited to 2000 characters.');
    const audience = d.audience === 'external' ? 'external' : 'internal';
    inc.updates.push({ id: uid('up'), ts: Date.now(), audience: audience, status: inc.status, message: m, author: actor() });
    log(inc, 'update', 'Posted ' + audience + ' update: ' + m);
  });

  store.addAction = (id, d) => withInc(id, (inc) => {
    const title = norm(d.title);
    if (!title) return err('An action needs a title.');
    if (!store.emp(d.ownerId)) return err('Please choose an owner.');
    if (d.due && !/^\d{4}-\d{2}-\d{2}$/.test(d.due)) return err('Invalid due date.');
    inc.actions.push({ id: uid('ac'), title: title, ownerId: d.ownerId, due: d.due || '', status: 'Open', type: d.type === 'followup' ? 'followup' : 'mitigation' });
    log(inc, 'action', 'Action added: ' + title + ' (owner: ' + store.empName(d.ownerId) + ')');
  });
  store.setActionStatus = (id, actionId, status) => withInc(id, (inc) => {
    const a = inc.actions.find((x) => x.id === actionId);
    if (!a) return err('Action not found.');
    if (!C.ACTION_STATUS.includes(status)) return err('Invalid status.');
    if (a.status === status) return ok();
    log(inc, 'action', 'Action "' + a.title + '": ' + a.status + ' → ' + status);
    a.status = status;
  });
  store.setActionOwner = (id, actionId, ownerId) => withInc(id, (inc) => {
    const a = inc.actions.find((x) => x.id === actionId);
    if (!a || !store.emp(ownerId)) return err('Action or owner not found.');
    if (a.ownerId === ownerId) return ok();
    log(inc, 'action', 'Action "' + a.title + '" reassigned: ' + store.empName(a.ownerId) + ' → ' + store.empName(ownerId));
    a.ownerId = ownerId;
  });

  // ---------- postmortem ----------
  const durText = (ms) => {
    const m = Math.max(0, Math.round(ms / MIN)), h = Math.floor(m / 60);
    return h ? h + 'h ' + (m % 60) + 'm' : m + 'm';
  };
  store.generatePostmortem = function (id) {
    const d = denyWork(); if (d) return d;
    const inc = store.inc(id);
    if (!inc) return err('Incident not found.');
    const sys = store.sys(inc.systemId) || { name: 'Unknown system' };
    const tl = store.sortedTimeline(inc);
    const pick = (type) => tl.filter((e) => e.type === type).map((e) => e.text.replace(/^(Confirmed cause|Ruled out|Hypothesis): /, ''));
    const downstream = store.sys(inc.systemId) ? store.blast(inc.systemId).downstream.map((s) => s.name) : [];
    const teams = Array.from(new Set(inc.responders.map((r) => (store.emp(r) || {}).teamId).filter(Boolean))).map(store.teamName);
    const confirmed = pick('confirmed'), ruled = pick('ruledout');
    const esc = tl.filter((e) => e.type === 'escalation').length;
    const followups = inc.actions.filter((a) => a.type === 'followup');
    inc.postmortem = {
      status: 'draft',
      summary: inc.number + ': ' + inc.title + '. ' + sys.name + ' was affected at ' + inc.severity + ' severity. The incident began on ' + new Date(inc.startedAt).toLocaleString() +
        (inc.resolvedAt ? ' and was resolved after ' + durText(inc.resolvedAt - inc.startedAt) + '.' : ' and is still active.'),
      impact: (inc.customerImpact || 'Customer impact not recorded.') + (downstream.length ? ' Downstream systems potentially affected: ' + downstream.join(', ') + '.' : ''),
      rootCause: confirmed.length ? confirmed.join('\n') : 'Root cause not yet confirmed.',
      contributing: ruled.length ? 'Ruled out during investigation:\n- ' + ruled.join('\n- ') : '',
      wentWell: inc.responders.length + ' responders from ' + teams.length + ' team(s) (' + teams.join(', ') + ') engaged.' + (inc.roles.commander ? ' An Incident Commander (' + store.empName(inc.roles.commander) + ') was in place.' : ''),
      wentBadly: (esc ? esc + ' escalation(s) were needed. ' : '') + (inc.reopenCount ? 'The incident was reopened ' + inc.reopenCount + ' time(s). ' : '') + '(Add: what slowed detection, diagnosis or recovery?)',
      lessons: followups.length ? followups.map((a) => '- ' + a.title + ' (' + store.empName(a.ownerId) + ')').join('\n') : '(Add follow-up actions to prevent recurrence.)'
    };
    log(inc, 'note', 'Postmortem draft generated from the timeline');
    commit();
    return ok();
  };
  store.savePostmortem = (id, d) => withInc(id, (inc) => {
    const f = ['summary', 'impact', 'rootCause', 'contributing', 'wentWell', 'wentBadly', 'lessons'];
    const pm = inc.postmortem || {};
    f.forEach((k) => { pm[k] = String(d[k] || '').slice(0, 8000); });
    pm.status = d.status === 'published' ? 'published' : 'draft';
    inc.postmortem = pm;
  });
  store.postmortemMarkdown = function (id) {
    const inc = store.inc(id);
    if (!inc) return '';
    const pm = inc.postmortem || {};
    const sys = store.sys(inc.systemId) || { name: 'Unknown' };
    const f = (v) => (v && v.trim() ? v.trim() : '_Not provided_');
    const lines = [
      '# Postmortem: ' + inc.number + ' ' + inc.title, '',
      '- **Severity:** ' + inc.severity + ' (' + C.SEV_LABEL[inc.severity] + ')',
      '- **System:** ' + sys.name,
      '- **Started:** ' + new Date(inc.startedAt).toLocaleString(),
      '- **Resolved:** ' + (inc.resolvedAt ? new Date(inc.resolvedAt).toLocaleString() + ' (' + durText(inc.resolvedAt - inc.startedAt) + ')' : 'Still active'),
      '- **Commander:** ' + (inc.roles.commander ? store.empName(inc.roles.commander) : 'None'),
      '- **Status:** ' + (pm.status || 'draft'), '',
      '## Summary', f(pm.summary), '', '## Impact', f(pm.impact), '', '## Root cause', f(pm.rootCause), '',
      '## Contributing factors', f(pm.contributing), '', '## What went well', f(pm.wentWell), '', '## What went badly', f(pm.wentBadly), '',
      '## Lessons and follow-ups', f(pm.lessons), '', '## Timeline', ''
    ];
    store.sortedTimeline(inc).forEach((e) => lines.push('- ' + new Date(e.ts).toLocaleString() + ' [' + e.type + '] ' + e.text + ' (' + e.actor + ')'));
    lines.push('', '## Action items', '', '| Action | Type | Owner | Due | Status |', '|---|---|---|---|---|');
    inc.actions.forEach((a) => lines.push('| ' + a.title.replace(/\|/g, '/') + ' | ' + a.type + ' | ' + store.empName(a.ownerId) + ' | ' + (a.due || '-') + ' | ' + a.status + ' |'));
    return lines.join('\n');
  };
})(window.IH = window.IH || {});
