/* All screens. Every view returns an HTML string; all dynamic text goes through esc(). */
(function (IH) {
  'use strict';
  const S = IH.store, C = IH.consts, U = IH.ui, esc = U.esc;
  const V = IH.views = {};

  const state = IH.state = {
    incTab: 'timeline', incId: null, newestFirst: true, showUnavail: false,
    page: 1, pageSize: 8,
    filters: {
      inc: { q: '', status: 'active', sev: '', sys: '', team: '' },
      people: { q: '', skill: '', level: '1', sys: '', team: '', avail: '', onlyAvail: false }
    }
  };

  // ---------- small helpers ----------
  const options = (items, sel, val, lab) => {
    val = val || ((x) => x.id); lab = lab || ((x) => x.name);
    return items.map((x) => '<option value="' + esc(val(x)) + '"' + (String(val(x)) === String(sel) ? ' selected' : '') + '>' + esc(lab(x)) + '</option>').join('');
  };
  const strOptions = (list, sel) => list.map((x) => '<option' + (x === sel ? ' selected' : '') + '>' + esc(x) + '</option>').join('');
  const sevRank = (s) => Number(s.slice(3));
  const roleShort = { 'Owner': 'Owner', 'Primary on-call': 'Primary', 'Secondary on-call': 'Secondary', 'Contributor': 'Contrib.' };
  const cityOf = (tz) => String(tz || '').split('/').pop().replace(/_/g, ' ');
  const sortedEmps = () => S.data().employees.slice().sort((a, b) => a.name.localeCompare(b.name));
  const personLink = (id) => {
    const e = S.emp(id);
    return e ? '<a class="person-link" data-action="open-employee" data-id="' + esc(id) + '">' + esc(e.name) + '</a>' : '<span class="muted">' + esc(S.empName(id)) + '</span>';
  };
  const sysLink = (id) => {
    const s = S.sys(id);
    return s ? '<a class="person-link" data-action="open-system" data-id="' + esc(id) + '">' + esc(s.name) + '</a>' : '<span class="muted">Unknown system</span>';
  };
  const liveDur = (inc) => inc.resolvedAt
    ? '<span>' + U.dur(inc.resolvedAt - inc.startedAt) + '</span>'
    : '<span data-since="' + inc.startedAt + '">' + U.dur(Date.now() - inc.startedAt) + '</span>';
  const noPerm = () => '<p class="muted small">You have read-only access.</p>';

  // ---------- incident row ----------
  function incRow(i) {
    const sys = S.sys(i.systemId);
    const od = S.overdueInfo(i);
    const cmd = i.roles.commander;
    return '<a class="inc-row" href="#/incidents/' + esc(i.id) + '">' +
      '<div>' + U.sev(i.severity) + '</div>' +
      '<div><div class="title">' + esc(i.number) + ' · ' + esc(i.title) + '</div>' +
      '<div class="inc-meta"><span>' + esc(sys ? sys.name : 'Unknown system') + '</span>' + U.status(i.status) +
      '<span>' + (cmd ? 'IC: ' + esc(S.empName(cmd)) : '<b class="overdue">No commander</b>') + '</span>' +
      '<span>' + i.responders.length + ' responders</span></div></div>' +
      '<div class="inc-right"><span>' + (i.resolvedAt ? 'Resolved in ' : 'Open for ') + liveDur(i) + '</span>' +
      (od && od.overdue ? '<span class="chip bad">Update overdue</span>' : '') + '</div></a>';
  }

  // ================= DASHBOARD =================
  V.dashboard = function () {
    const active = S.activeIncidents().sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || b.startedAt - a.startedAt);
    const m = S.metrics(), gaps = S.coverageGaps();
    const sev1 = active.filter((i) => i.severity === 'SEV1').length;
    const risk = S.atRiskSystems();
    const maxSev = Math.max(1, ...Object.values(m.bySev));
    const maxSys = Math.max(1, ...m.bySys.map((x) => x.count));
    const oncall = S.data().teams.map((t) => ({ t: t, list: S.membersOf(t.id).filter((e) => e.availability === 'On-call') })).filter((x) => x.list.length);

    return '<div class="stats">' +
      '<div class="card stat ' + (active.length ? 'bad' : '') + '"><div class="num">' + active.length + '</div><div class="lbl">Active incidents</div></div>' +
      '<div class="card stat ' + (sev1 ? 'bad' : '') + '"><div class="num">' + sev1 + '</div><div class="lbl">Active SEV1</div></div>' +
      '<div class="card stat"><div class="num">' + (m.mttr == null ? '–' : U.dur(m.mttr)) + '</div><div class="lbl">Avg. time to resolve</div></div>' +
      '<div class="card stat ' + (gaps.length ? 'warn' : '') + '"><div class="num">' + gaps.length + '</div><div class="lbl">Systems with coverage gaps</div></div></div>' +

      '<div class="grid two">' +
      '<section class="card"><div class="card-head"><h2>Active incidents</h2><a href="#/incidents">View all</a></div>' +
      (active.length ? active.map(incRow).join('') : '<div class="empty">No active incidents. All systems operational.</div>') + '</section>' +
      '<section class="card"><div class="card-head"><h2>Coverage gaps</h2><a href="#/systems">All systems</a></div>' +
      (gaps.length ? gaps.slice(0, 6).map((g) => '<div class="gap-item">' + sysLink(g.system.id) + ' <span class="muted small">· ' + esc(S.teamName(g.system.ownerTeamId)) + '</span>' +
        '<div class="chips" style="margin-top:4px">' + g.issues.map((x) => '<span class="chip ' + (x.type === 'busFactor' ? 'warn' : 'bad') + '">' + esc(x.text) + '</span>').join('') + '</div></div>').join('') +
        (gaps.length > 6 ? '<p class="muted small" style="margin-top:8px">+ ' + (gaps.length - 6) + ' more systems</p>' : '')
        : '<div class="empty">Every system has an on-call and expert coverage.</div>') + '</section></div>' +

      '<div class="grid two">' +
      '<section class="card"><div class="card-head"><h2>System health</h2></div><div class="health">' +
      S.data().systems.map((s) => {
        const st = S.systemStatus(s.id);
        const r = risk[s.id];
        return '<a href="#/incidents' + (st.incident ? '/' + esc(st.incident.id) : '') + '" title="' + esc(s.name) + '"><div class="nm">' + esc(s.name) + '</div>' +
          '<div class="s"><span class="dot ' + st.level + '"></span>' + esc(st.label) + '</div>' +
          (r && st.level === 'ok' ? '<div class="s muted"><span class="dot risk"></span>At risk (dependency)</div>' : '') + '</a>';
      }).join('') + '</div></section>' +
      '<section class="card"><div class="card-head"><h2>On-call right now</h2><a href="#/people">Find people</a></div>' +
      oncall.map((x) => '<div class="gap-item"><b>' + esc(x.t.name) + '</b> <span class="muted small">' + esc(x.t.channel) + '</span><div class="chips" style="margin-top:4px">' +
        x.list.map((e) => '<span class="chip"><a class="person-link" data-action="open-employee" data-id="' + esc(e.id) + '">' + esc(e.name) + '</a></span>').join('') + '</div></div>').join('') + '</section></div>' +

      '<div class="grid two">' +
      '<section class="card"><div class="card-head"><h2>Incidents by severity</h2><span class="muted small">' + m.total + ' total</span></div>' +
      C.SEVERITIES.map((s) => '<div class="bar-row"><span>' + U.sev(s) + ' ' + esc(C.SEV_LABEL[s]) + '</span><div class="bar s' + s.slice(3) + '"><i style="width:' + (m.bySev[s] / maxSev * 100) + '%"></i></div><b>' + m.bySev[s] + '</b></div>').join('') + '</section>' +
      '<section class="card"><div class="card-head"><h2>Most affected systems</h2></div>' +
      (m.bySys.slice(0, 5).map((x) => '<div class="bar-row"><span title="' + esc(x.system.name) + '">' + esc(x.system.name) + '</span><div class="bar"><i style="width:' + (x.count / maxSys * 100) + '%"></i></div><b>' + x.count + '</b></div>').join('') || '<div class="empty">No incidents yet.</div>') + '</section></div>';
  };

  // ================= INCIDENT LIST =================
  function filteredIncidents() {
    const f = state.filters.inc, q = f.q.trim().toLowerCase();
    return S.data().incidents.filter((i) => {
      if (f.status === 'active' && i.status === 'Resolved') return false;
      if (f.status === 'resolved' && i.status !== 'Resolved') return false;
      if (f.sev && i.severity !== f.sev) return false;
      if (f.sys && i.systemId !== f.sys) return false;
      if (f.team && !i.responders.some((r) => (S.emp(r) || {}).teamId === f.team) && (S.sys(i.systemId) || {}).ownerTeamId !== f.team) return false;
      if (q) {
        const sys = S.sys(i.systemId);
        if (!(i.title + ' ' + i.number + ' ' + (sys ? sys.name : '')).toLowerCase().includes(q)) return false;
      }
      return true;
    }).sort((a, b) => (a.status === 'Resolved') - (b.status === 'Resolved') || sevRank(a.severity) - sevRank(b.severity) || b.startedAt - a.startedAt);
  }
  V.incidentListBody = function () {
    const list = filteredIncidents();
    const pages = Math.max(1, Math.ceil(list.length / state.pageSize));
    if (state.page > pages) state.page = pages;
    const slice = list.slice((state.page - 1) * state.pageSize, state.page * state.pageSize);
    return (slice.length ? slice.map(incRow).join('') : '<div class="empty">No incidents match these filters.</div>') +
      (pages > 1 ? '<div class="pager"><button class="btn sm" data-action="page" data-dir="-1"' + (state.page <= 1 ? ' disabled' : '') + '>Previous</button><span class="muted">Page ' + state.page + ' of ' + pages + ' · ' + list.length + ' incidents</span><button class="btn sm" data-action="page" data-dir="1"' + (state.page >= pages ? ' disabled' : '') + '>Next</button></div>' : '');
  };
  V.incidents = function () {
    const f = state.filters.inc;
    return '<div class="page-head"><div><h2>Incidents</h2><p>Every incident, newest and most severe first.</p></div></div>' +
      '<div class="toolbar">' +
      '<label class="f">Search<input type="search" data-filter="inc:q" value="' + esc(f.q) + '" placeholder="Title, ID or system"></label>' +
      '<label class="f">Status<select data-filter="inc:status"><option value="active"' + (f.status === 'active' ? ' selected' : '') + '>Active</option><option value="resolved"' + (f.status === 'resolved' ? ' selected' : '') + '>Resolved</option><option value="all"' + (f.status === 'all' ? ' selected' : '') + '>All</option></select></label>' +
      '<label class="f">Severity<select data-filter="inc:sev"><option value="">Any</option>' + strOptions(C.SEVERITIES, f.sev).replace('<option>', '<option>') + '</select></label>' +
      '<label class="f">System<select data-filter="inc:sys"><option value="">Any</option>' + options(S.data().systems, f.sys) + '</select></label>' +
      '<label class="f">Team involved<select data-filter="inc:team"><option value="">Any</option>' + options(S.data().teams, f.team) + '</select></label></div>' +
      '<section class="card" id="inc-list">' + V.incidentListBody() + '</section>';
  };

  // ================= INCIDENT DETAIL =================
  function respRow(inc, id) {
    const e = S.emp(id);
    const roles = S.holdsRoles(inc, id).map((r) => '<span class="chip ok">' + esc(C.INC_ROLES[r]) + '</span>').join('');
    const match = e ? inc.skills.concat(inc.skills.length ? [] : (S.sys(inc.systemId) || { requiredSkills: [] }).requiredSkills)
      .map((sid) => { const s = e.skills.find((x) => x.skillId === sid); return s ? '<span class="chip">' + esc(S.skillName(sid)) + ' ' + U.dots(s.level) + '</span>' : ''; }).join('') : '';
    return '<div class="resp">' + U.avatar(e) + '<div class="grow"><div>' + personLink(id) + ' ' + (e ? U.avail(e.availability) : '') + '</div>' +
      '<div class="chips" style="margin-top:3px">' + roles + match + '</div></div>' +
      (S.canWork() && !inc.resolvedAt ? '<button class="icon-btn" title="Remove from incident" data-action="remove-responder" data-id="' + esc(inc.id) + '" data-emp="' + esc(id) + '">✕</button>' : '') + '</div>';
  }

  function recommendCard(inc) {
    const recs = S.recommendFor(inc);
    const avail = recs.filter((r) => !r.unavailable), un = recs.filter((r) => r.unavailable);
    const item = (r) => '<div class="rec"><div class="rec-top">' + U.avatar(r.emp) + '<div><div>' + personLink(r.emp.id) + ' ' + U.avail(r.emp.availability) + '</div>' +
      '<div class="muted small">' + esc(S.teamName(r.emp.teamId)) + ' · ' + esc(S.localTime(r.emp.tz)) + ' local</div></div></div>' +
      '<div class="reason">' + r.reasons.map((x) => '<span class="' + (x.k === 'warn' ? 'warn' : '') + '">' + (x.k === 'role' || x.k === 'skill' ? '<b>' + esc(x.t) + '</b>' : esc(x.t)) + '</span>').join(' · ') + '</div>' +
      (S.canWork() && !inc.resolvedAt && !r.unavailable ? '<div class="rec-act"><button class="btn sm" data-action="add-responder" data-id="' + esc(inc.id) + '" data-emp="' + esc(r.emp.id) + '">Add</button>' +
        '<button class="btn sm primary" data-action="add-responder" data-notify="1" data-id="' + esc(inc.id) + '" data-emp="' + esc(r.emp.id) + '">Add &amp; page</button></div>' : '') + '</div>';
    return '<section class="card"><div class="card-head"><h2>Recommended responders</h2></div>' +
      '<p class="muted small">Ranked by role on this system, matching expertise, related systems and availability.</p>' +
      (avail.length ? avail.slice(0, 6).map(item).join('') : '<div class="empty">No more matching people available.</div>') +
      (un.length ? '<details><summary>' + un.length + ' unavailable (on leave)</summary>' + un.map(item).join('') + '</details>' : '') + '</section>';
  }

  function blastCard(inc) {
    const b = S.blast(inc.systemId);
    const represented = new Set(inc.responders.map((r) => (S.emp(r) || {}).teamId));
    const related = S.relatedTeams(inc.systemId);
    const sysList = (list) => list.length ? list.map((s) => '<span class="chip sys">' + esc(s.name) + ' <em>' + esc(S.teamName(s.ownerTeamId)) + '</em></span>').join('') : '<span class="muted small">None</span>';
    return '<section class="card"><div class="card-head"><h2>Blast radius</h2></div>' +
      '<div class="section-title" style="margin-top:0">Downstream (may be impacted)</div><div class="chips">' + sysList(b.downstream) + '</div>' +
      '<div class="section-title">Upstream (possible causes)</div><div class="chips">' + sysList(b.upstream) + '</div>' +
      '<div class="section-title">Teams to involve</div>' +
      related.map((r) => {
        const has = represented.has(r.team.id);
        const firstSys = r.systems[0];
        return '<div class="resp"><div class="grow"><b>' + esc(r.team.name) + '</b> <span class="muted small">' + esc(r.why === 'owner' ? 'owns the failing system' : r.why) + '</span><div class="muted small">' + esc(r.systems.map((s) => s.name).join(', ')) + '</div></div>' +
          (has ? '<span class="chip ok">Represented</span>' : (S.canWork() && !inc.resolvedAt ? '<button class="btn sm" data-action="involve" data-id="' + esc(inc.id) + '" data-sys="' + esc(firstSys.id) + '">Add on-call</button>' : '<span class="chip warn">No responder</span>')) + '</div>';
      }).join('') + '</section>';
  }

  function timelineTab(inc) {
    let tl = S.sortedTimeline(inc);
    if (state.newestFirst) tl = tl.slice().reverse();
    const labels = { hypothesis: 'Hypothesis', ruledout: 'Ruled out', confirmed: 'Confirmed cause', escalation: 'Escalation', update: 'Update', notify: 'Page', severity: 'Severity', status: 'Status', role: 'Role', responder: 'People', action: 'Action', created: 'Declared', note: 'Note' };
    const composer = S.canWork() && !inc.resolvedAt ?
      '<form class="composer" data-form="note" data-id="' + esc(inc.id) + '"><div class="row"><select name="kind" style="width:auto">' +
      Object.keys(C.NOTE_KINDS).map((k) => '<option value="' + k + '">' + esc(C.NOTE_KINDS[k]) + '</option>').join('') + '</select><span class="muted small">Findings are added to the timeline and cannot be edited later.</span></div>' +
      '<textarea name="text" placeholder="What did you find, try or rule out?" maxlength="2000" required></textarea><div><button class="btn primary" type="submit">Add to timeline</button></div><div class="form-error"></div></form>' : '';
    return composer + '<div class="row sp-between" style="margin-bottom:6px"><span class="muted small">' + tl.length + ' entries (append-only)</span><button class="btn sm" data-action="toggle-order">' + (state.newestFirst ? 'Newest first' : 'Oldest first') + '</button></div>' +
      '<ul class="tl">' + tl.map((e) => '<li><span class="t">' + esc(U.time(e.ts)) + '<br><span style="font-size:10px">' + esc(new Date(e.ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })) + '</span></span><span class="d ' + esc(e.type) + '"></span>' +
        '<div><span class="tl-kind">' + esc(labels[e.type] || e.type) + '</span><div>' + esc(e.text) + '</div><div class="who">' + esc(e.actor) + '</div></div></li>').join('') + '</ul>';
  }

  const TEMPLATES = {
    Investigating: 'We are currently investigating an issue affecting {system}. We will share more information as soon as we have it.',
    Identified: 'We have identified the cause of the issue affecting {system} and are working on a fix.',
    Mitigating: 'A mitigation is being applied for the issue affecting {system}. We are watching the results closely.',
    Monitoring: 'A fix has been applied for {system}. We are monitoring to confirm the issue is resolved.',
    Resolved: 'The issue affecting {system} has been resolved. We apologise for the disruption.'
  };
  V.templateFor = (inc, status) => (TEMPLATES[status] || '').replace('{system}', (S.sys(inc.systemId) || { name: 'our service' }).name);

  function updatesTab(inc) {
    const od = S.overdueInfo(inc);
    const composer = S.canWork() && !inc.resolvedAt ?
      '<form class="composer" data-form="update" data-id="' + esc(inc.id) + '"><div class="row"><select name="audience" style="width:auto"><option value="external">External (status page)</option><option value="internal">Internal only</option></select>' +
      '<select data-change="update-template" data-id="' + esc(inc.id) + '" style="width:auto"><option value="">Use a template…</option>' + C.STATUSES.map((s) => '<option>' + esc(s) + '</option>').join('') + '</select></div>' +
      '<textarea name="message" placeholder="Write a status update" maxlength="2000" required></textarea><div class="row"><button class="btn primary" type="submit">Post update</button>' +
      (od ? '<span class="muted small">Expected every ' + od.intervalMin + ' min for ' + esc(inc.severity) + '</span>' : '') + '</div><div class="form-error"></div></form>' : '';
    const ups = inc.updates.slice().sort((a, b) => b.ts - a.ts);
    return composer + (ups.length ? ups.map((u) => '<div class="update-item ' + (u.audience === 'external' ? 'ext' : 'int') + '"><div class="row sp-between"><span><span class="badge ' + (u.audience === 'external' ? 'sev-4' : 'st') + '">' + (u.audience === 'external' ? 'External' : 'Internal') + '</span> ' + U.status(u.status) + '</span><span class="muted small">' + esc(U.dateTime(u.ts)) + ' · ' + esc(u.author) + '</span></div><p style="margin:8px 0 0;white-space:pre-wrap">' + esc(u.message) + '</p></div>').join('') : '<div class="empty">No updates posted yet.</div>');
  }

  function actionsTab(inc) {
    const today = S.today();
    const emps = sortedEmps();
    const ownersFirst = inc.responders.map(S.emp).filter(Boolean).concat(emps.filter((e) => !inc.responders.includes(e.id)));
    const row = (a) => {
      const late = a.status !== 'Done' && a.due && a.due < today;
      return '<div class="action-item ' + (a.status === 'Done' ? 'done' : '') + '"><div><div class="at">' + esc(a.title) + '</div><div class="muted small">' + (a.due ? 'Due ' + esc(a.due) : 'No due date') + (late ? ' <span class="overdue">· OVERDUE</span>' : '') + '</div></div>' +
        '<select data-change="action-owner" data-id="' + esc(inc.id) + '" data-action-id="' + esc(a.id) + '"' + (S.canWork() ? '' : ' disabled') + '>' + options(ownersFirst, a.ownerId) + (S.emp(a.ownerId) ? '' : '<option selected value="' + esc(a.ownerId) + '">' + esc(S.empName(a.ownerId)) + '</option>') + '</select>' +
        '<select data-change="action-status" data-id="' + esc(inc.id) + '" data-action-id="' + esc(a.id) + '"' + (S.canWork() ? '' : ' disabled') + '>' + strOptions(C.ACTION_STATUS, a.status) + '</select></div>';
    };
    const mit = inc.actions.filter((a) => a.type === 'mitigation'), fol = inc.actions.filter((a) => a.type === 'followup');
    const form = S.canWork() ? '<form class="composer" data-form="action" data-id="' + esc(inc.id) + '"><div class="form-grid"><label class="f full">Action<input name="title" maxlength="200" placeholder="What needs to happen?" required></label>' +
      '<label class="f">Owner<select name="ownerId">' + options(ownersFirst, inc.roles.tech || inc.roles.commander || '') + '</select></label>' +
      '<label class="f">Due date<input type="date" name="due"></label>' +
      '<label class="f">Type<select name="type"><option value="mitigation">Mitigation (now)</option><option value="followup">Follow-up (prevent recurrence)</option></select></label>' +
      '<div style="align-self:end"><button class="btn primary" type="submit">Add action</button></div></div><div class="form-error"></div></form>' : '';
    return form + '<div class="section-title" style="margin-top:0">Mitigation actions (' + mit.length + ')</div>' + (mit.map(row).join('') || '<div class="empty">None</div>') +
      '<div class="section-title">Follow-up actions (' + fol.length + ')</div>' + (fol.map(row).join('') || '<div class="empty">None</div>');
  }

  function postmortemTab(inc) {
    const pm = inc.postmortem;
    if (!pm) {
      return '<div class="empty"><p>No postmortem yet.</p>' + (!inc.resolvedAt ? '<p class="chip warn">This incident is still active. A draft will use the timeline so far.</p><br>' : '') +
        (S.canWork() ? '<button class="btn primary" data-action="gen-pm" data-id="' + esc(inc.id) + '">Generate draft from timeline</button>' : noPerm()) + '</div>';
    }
    const field = (k, label, rows) => '<div class="pm-field"><label class="f">' + label + '<textarea name="' + k + '" rows="' + (rows || 3) + '"' + (S.canWork() ? '' : ' readonly') + '>' + esc(pm[k] || '') + '</textarea></label></div>';
    return (!inc.resolvedAt ? '<div class="banner warn">This incident is still active, so this postmortem is provisional.</div>' : '') +
      '<form data-form="postmortem" data-id="' + esc(inc.id) + '">' +
      '<div class="row" style="margin-bottom:10px"><label class="f" style="width:160px">Status<select name="status"><option value="draft"' + (pm.status === 'draft' ? ' selected' : '') + '>Draft</option><option value="published"' + (pm.status === 'published' ? ' selected' : '') + '>Published</option></select></label></div>' +
      field('summary', 'Summary') + field('impact', 'Impact') + field('rootCause', 'Root cause') + field('contributing', 'Contributing factors') + field('wentWell', 'What went well') + field('wentBadly', 'What went badly') + field('lessons', 'Lessons and follow-ups', 4) +
      '<div class="row">' + (S.canWork() ? '<button class="btn primary" type="submit">Save postmortem</button><button class="btn" type="button" data-action="gen-pm" data-id="' + esc(inc.id) + '" data-regen="1">Regenerate from timeline</button>' : '') +
      '<button class="btn" type="button" data-action="export-pm" data-id="' + esc(inc.id) + '">Export Markdown</button><button class="btn" type="button" data-action="print">Print</button></div><div class="form-error"></div></form>';
  }

  V.incident = function (id) {
    const inc = S.inc(id);
    if (!inc) return '<div class="card empty"><p>Incident not found.</p><a href="#/incidents">Back to incidents</a></div>';
    if (state.incId !== id) { state.incId = id; state.incTab = 'timeline'; }
    const sys = S.sys(inc.systemId);
    const od = S.overdueInfo(inc);
    const canW = S.canWork();
    const idx = C.STATUSES.indexOf(inc.status);
    const next = C.TRANSITIONS[inc.status];
    const openMit = inc.actions.filter((a) => a.type === 'mitigation' && a.status !== 'Done').length;
    const tabs = [['timeline', 'Timeline'], ['updates', 'Updates (' + inc.updates.length + ')'], ['actions', 'Actions (' + inc.actions.length + ')'], ['postmortem', 'Postmortem']];
    const tabBody = { timeline: timelineTab, updates: updatesTab, actions: actionsTab, postmortem: postmortemTab }[state.incTab](inc);
    const roleSel = (key) => '<label class="f">' + esc(C.INC_ROLES[key]) + '<select data-change="assign-role" data-id="' + esc(inc.id) + '" data-role="' + key + '"' + (canW ? '' : ' disabled') + '><option value="">— Unassigned —</option>' +
      options(inc.responders.map(S.emp).filter(Boolean), inc.roles[key]) + '</select></label>';

    const byTeam = {};
    inc.responders.forEach((r) => { const t = (S.emp(r) || {}).teamId || '_gone'; (byTeam[t] = byTeam[t] || []).push(r); });

    return '<div class="inc-head"><div class="row">' + U.sev(inc.severity) + U.status(inc.status) + '<span class="muted">' + esc(inc.number) + '</span>' +
      '<span class="muted">· ' + (inc.resolvedAt ? 'Resolved in ' : 'Open for ') + liveDur(inc) + '</span>' +
      (canW && !inc.resolvedAt ? '<label class="row right small muted">Severity <select data-change="set-severity" data-id="' + esc(inc.id) + '" style="width:auto">' + strOptions(C.SEVERITIES, inc.severity) + '</select></label>' : '') + '</div>' +
      '<h2>' + esc(inc.title) + '</h2>' +
      '<div class="muted">' + esc(sys ? sys.name : 'Unknown system') + ' · owned by ' + esc(sys ? S.teamName(sys.ownerTeamId) : '–') + '</div>' +
      '<div class="stepper">' + C.STATUSES.map((s, i) => '<div class="step ' + (i < idx ? 'done' : i === idx ? 'cur' + (s === 'Resolved' ? ' res' : '') : '') + '">' + esc(s) + '</div>').join('') + '</div>' +
      (canW ? '<div class="row">' + next.map((s) => '<button class="btn ' + (s === 'Resolved' ? 'primary' : '') + '" data-action="set-status" data-id="' + esc(inc.id) + '" data-status="' + esc(s) + '" data-openmit="' + openMit + '">' +
        (inc.status === 'Resolved' ? 'Reopen incident' : (C.STATUSES.indexOf(s) < idx ? '← ' : '→ ') + esc(s)) + '</button>').join('') +
        (!inc.resolvedAt ? '<button class="btn" data-action="escalate" data-id="' + esc(inc.id) + '">Escalate</button>' : '') + '</div>' : noPerm()) + '</div>' +

      (od && od.overdue ? '<div class="banner bad">Status update overdue by ' + U.dur(od.overdueByMs) + ' (every ' + od.intervalMin + ' min for ' + esc(inc.severity) + ')' + (canW ? ' <button class="btn sm" data-action="tab" data-tab="updates">Post update</button>' : '') + '</div>' : '') +
      (!inc.resolvedAt && !inc.roles.commander ? '<div class="banner warn">No Incident Commander is assigned.</div>' : '') +
      (inc.resolvedAt ? '<div class="banner ok">Resolved on ' + esc(U.dateTime(inc.resolvedAt)) + ' after ' + U.dur(inc.resolvedAt - inc.startedAt) + (inc.reopenCount ? ' · reopened ' + inc.reopenCount + '×' : '') + '</div>' : '') +

      '<div class="detail-grid"><div><section class="card"><div class="tabs">' +
      tabs.map((t) => '<button class="tab ' + (state.incTab === t[0] ? 'active' : '') + '" data-action="tab" data-tab="' + t[0] + '">' + esc(t[1]) + '</button>').join('') + '</div>' + tabBody + '</section></div>' +

      '<div class="stack">' +
      '<section class="card"><div class="card-head"><h2>Details</h2></div><dl class="kv">' +
      '<dt>Started</dt><dd>' + esc(U.dateTime(inc.startedAt)) + '</dd>' +
      '<dt>Customer impact</dt><dd>' + (inc.customerImpact ? esc(inc.customerImpact) : '<span class="muted">Not recorded</span>') + '</dd>' +
      (inc.description ? '<dt>Description</dt><dd style="white-space:pre-wrap">' + esc(inc.description) + '</dd>' : '') +
      '<dt>Skills needed</dt><dd class="chips">' + ((inc.skills.length ? inc.skills : (sys ? sys.requiredSkills : [])).map((s) => '<span class="chip">' + esc(S.skillName(s)) + '</span>').join('') || '<span class="muted">–</span>') + '</dd>' +
      (sys ? '<dt>Runbook</dt><dd><a href="' + esc(sys.runbook || '#') + '" target="_blank" rel="noopener noreferrer">Open runbook</a></dd>' : '') + '</dl></section>' +

      '<section class="card"><div class="card-head"><h2>Roles</h2></div><div class="stack">' + roleSel('commander') + roleSel('comms') + roleSel('tech') + '</div></section>' +

      '<section class="card"><div class="card-head"><h2>Responders (' + inc.responders.length + ')</h2></div>' +
      (inc.responders.length ? Object.keys(byTeam).map((t) => '<div class="team-label">' + esc(t === '_gone' ? 'Former employees' : S.teamName(t)) + '</div>' + byTeam[t].map((r) => respRow(inc, r)).join('')).join('') : '<div class="empty">Nobody has joined yet.</div>') + '</section>' +
      (canW && !inc.resolvedAt ? recommendCard(inc) : '') + blastCard(inc) + '</div></div>';
  };

  // ---------- create incident modal ----------
  V.createIncidentForm = function (systemId) {
    return '<form data-form="create-incident"><div class="form-grid">' +
      '<label class="f full">Title<input name="title" maxlength="140" placeholder="What is broken? e.g. Checkout returning 500 errors" required></label>' +
      '<label class="f">Affected system<select name="systemId" data-change="create-preview" required><option value="">Choose a system…</option>' + options(S.data().systems, systemId) + '</select></label>' +
      '<label class="f">Severity<select name="severity">' + C.SEVERITIES.map((s) => '<option value="' + s + '"' + (s === 'SEV3' ? ' selected' : '') + '>' + s + ' – ' + C.SEV_LABEL[s] + '</option>').join('') + '</select></label>' +
      '<label class="f full">Customer impact<textarea name="customerImpact" rows="2" maxlength="1000" placeholder="Who is affected and how?"></textarea></label>' +
      '<label class="f full">Description<textarea name="description" rows="2" maxlength="4000"></textarea></label></div>' +
      '<div class="section-title">Skills needed (affects who is suggested)</div><div class="chips" id="cp-skills" data-change="create-preview">' + V.createSkillBoxes(systemId) + '</div>' +
      '<div class="section-title">Suggested responders</div><div id="cp-preview">' + V.createPreview(systemId) + '</div>' +
      '<div class="form-error"></div><div class="modal-foot"><button type="button" class="btn" data-action="close-modal">Cancel</button><button class="btn danger" type="submit">Declare incident</button></div></form>';
  };
  V.createSkillBoxes = function (systemId, checked) {
    const sys = S.sys(systemId);
    const sel = checked || (sys ? sys.requiredSkills : []);
    return S.data().skills.map((s) => '<label class="check chip"><input type="checkbox" name="skill" value="' + esc(s.id) + '"' + (sel.includes(s.id) ? ' checked' : '') + '>' + esc(s.name) + '</label>').join('');
  };
  V.createPreview = function (systemId, skillIds, keepChecked) {
    if (!systemId) return '<p class="muted">Pick the affected system to see who works on it and who has the right expertise.</p>';
    const sys = S.sys(systemId);
    const dup = S.activeIncidentsFor(systemId);
    const recs = S.recommend({ systemId: systemId, skills: skillIds });
    const avail = recs.filter((r) => !r.unavailable).slice(0, 6);
    const un = recs.filter((r) => r.unavailable);
    const teams = S.relatedTeams(systemId);
    return (dup.length ? '<div class="banner warn">There is already an active incident on ' + esc(sys.name) + ': ' + dup.map((d) => '<a href="#/incidents/' + esc(d.id) + '" data-action="close-modal">' + esc(d.number) + '</a>').join(', ') + '. Check it is not a duplicate.</div>' : '') +
      '<p class="muted small">Teams to involve: ' + teams.map((t) => '<b>' + esc(t.team.name) + '</b> (' + esc(t.why) + ')').join(', ') + '</p>' +
      (avail.length ? avail.map((r, i) => '<label class="rec" style="display:block"><div class="rec-top"><input type="checkbox" name="resp" value="' + esc(r.emp.id) + '"' + ((keepChecked ? keepChecked.includes(r.emp.id) : i < 3) ? ' checked' : '') + '> ' + U.avatar(r.emp) +
        '<div><b>' + esc(r.emp.name) + '</b> ' + U.avail(r.emp.availability) + '<div class="muted small">' + esc(S.teamName(r.emp.teamId)) + '</div></div></div>' +
        '<div class="reason">' + r.reasons.map((x) => '<span class="' + (x.k === 'warn' ? 'warn' : '') + '">' + esc(x.t) + '</span>').join(' · ') + '</div></label>').join('') : '<div class="empty">No matching people found. Consider widening the skills.</div>') +
      (un.length ? '<p class="muted small">' + un.length + ' matching ' + (un.length === 1 ? 'person is' : 'people are') + ' on leave and not suggested.</p>' : '') +
      (S.coverageGaps().some((g) => g.system.id === systemId && g.issues.some((x) => x.type === 'noPrimary')) ? '<div class="banner warn">' + esc(sys.name) + ' has no primary on-call. The team lead is the escalation path.</div>' : '');
  };

  // ================= PEOPLE =================
  function personCard(e) {
    const sk = e.skills.slice().sort((a, b) => b.level - a.level).map((s) => '<span class="chip">' + esc(S.skillName(s.skillId)) + ' ' + U.dots(s.level) + '</span>').join('');
    const sy = S.assignmentsOf(e.id).map((a) => '<span class="chip sys">' + esc(S.sys(a.systemId).name) + ' <em>' + esc(roleShort[a.role]) + '</em></span>').join('');
    return '<article class="card person-card" data-action="open-employee" data-id="' + esc(e.id) + '" tabindex="0"><div class="person-top">' + U.avatar(e, true) +
      '<div><div class="nm">' + esc(e.name) + '</div><div class="ti">' + esc(e.title) + '</div><div class="ti">' + esc(S.teamName(e.teamId)) + '</div></div></div>' +
      '<div class="row">' + U.avail(e.availability) + '<span class="muted small">' + esc(S.localTime(e.tz)) + ' in ' + esc(cityOf(e.tz)) + '</span></div>' +
      '<div class="chips">' + (sk || '<span class="muted small">No skills listed</span>') + '</div>' +
      (sy ? '<div class="chips">' + sy + '</div>' : '<div class="muted small">Not assigned to any system</div>') + '</article>';
  }
  V.peopleBody = function () {
    const list = S.searchPeople(state.filters.people);
    return '<p class="muted small">' + list.length + ' of ' + S.data().employees.length + ' people</p>' +
      (list.length ? '<div class="grid cards">' + list.map(personCard).join('') + '</div>' : '<div class="card empty">No one matches these filters. Try lowering the minimum level or clearing a filter.</div>');
  };
  V.people = function () {
    const f = state.filters.people;
    const canAdd = S.isAdmin() || S.role() === 'lead';
    return '<div class="page-head"><div><h2>People &amp; expertise</h2><p>Find who to call by skill, system, team and availability.</p></div>' + (canAdd ? '<button class="btn primary right" data-action="new-employee">+ Add employee</button>' : '') + '</div>' +
      '<div class="toolbar">' +
      '<label class="f">Search<input type="search" data-filter="people:q" value="' + esc(f.q) + '" placeholder="Name, title or skill"></label>' +
      '<label class="f">Skill<select data-filter="people:skill"><option value="">Any</option>' + options(S.data().skills.slice().sort((a, b) => a.name.localeCompare(b.name)), f.skill) + '</select></label>' +
      '<label class="f">Min. level<select data-filter="people:level">' + [1, 2, 3].map((l) => '<option value="' + l + '"' + (String(l) === String(f.level) ? ' selected' : '') + '>' + C.LEVELS[l] + (l > 1 ? '+' : '') + '</option>').join('') + '</select></label>' +
      '<label class="f">Works on system<select data-filter="people:sys"><option value="">Any</option>' + options(S.data().systems, f.sys) + '</select></label>' +
      '<label class="f">Team<select data-filter="people:team"><option value="">Any</option>' + options(S.data().teams, f.team) + '</select></label>' +
      '<label class="f">Availability<select data-filter="people:avail"><option value="">Any</option>' + strOptions(C.AVAILABILITY, f.avail) + '</select></label>' +
      '<label class="check"><input type="checkbox" data-filter="people:onlyAvail"' + (f.onlyAvail ? ' checked' : '') + '> Only on-call / available</label></div>' +
      '<div id="people-list">' + V.peopleBody() + '</div>';
  };

  // ---------- employee modals ----------
  V.employeeProfile = function (id) {
    const e = S.emp(id);
    if (!e) return '<p>Employee not found.</p>';
    const me = S.currentUser();
    const canEdit = S.canEditTeam(e.teamId);
    const canAvail = canEdit || (me && me.id === e.id);
    const incs = S.incidentsOfEmployee(id).slice(0, 5);
    return '<div class="row" style="margin-bottom:12px">' + U.avatar(e, true) + '<div><h2>' + esc(e.name) + '</h2><div class="muted">' + esc(e.title) + ' · ' + esc(S.teamName(e.teamId)) + '</div></div>' +
      '<div class="right row">' + (canEdit ? '<button class="btn sm" data-action="edit-employee" data-id="' + esc(id) + '">Edit</button><button class="btn sm danger" data-action="delete-employee" data-id="' + esc(id) + '">Delete</button>' : '') + '</div></div>' +
      '<dl class="kv"><dt>Email</dt><dd>' + esc(e.email) + '</dd><dt>Location</dt><dd>' + esc(cityOf(e.tz)) + ' · ' + esc(S.localTime(e.tz)) + ' local time</dd>' +
      '<dt>Availability</dt><dd>' + (canAvail ? '<select data-change="availability" data-id="' + esc(id) + '" style="width:auto">' + strOptions(C.AVAILABILITY, e.availability) + '</select>' : U.avail(e.availability)) + '</dd>' +
      '<dt>Access</dt><dd>' + esc(e.access) + '</dd></dl>' +
      '<div class="section-title">Expertise</div><div class="chips">' + (e.skills.map((s) => '<span class="chip">' + esc(S.skillName(s.skillId)) + ' ' + U.dots(s.level) + ' <em>' + esc(C.LEVELS[s.level]) + '</em></span>').join('') || '<span class="muted">None listed</span>') + '</div>' +
      '<div class="section-title">Works on</div>' + (S.assignmentsOf(id).map((a) => '<div class="resp">' + sysLink(a.systemId).replace('data-action', 'data-close="1" data-action') + '<span class="chip sys">' + esc(a.role) + '</span></div>').join('') || '<p class="muted">Not assigned to any system.</p>') +
      '<div class="section-title">Recent incidents</div>' + (incs.map((i) => '<div class="resp"><a href="#/incidents/' + esc(i.id) + '" data-action="close-modal">' + esc(i.number) + ' ' + esc(i.title) + '</a> ' + U.status(i.status) + '</div>').join('') || '<p class="muted">None.</p>');
  };
  V.employeeForm = function (id, teamId) {
    const e = id ? S.emp(id) : { name: '', email: '', title: '', teamId: teamId || '', tz: 'UTC', availability: 'Available', access: 'responder', skills: [] };
    const teams = S.data().teams.filter((t) => S.canEditTeam(t.id));
    const accessOpts = C.ACCESS.filter((a) => S.isAdmin() || (a !== 'admin' && a !== 'lead') || e.access === a);
    return '<form data-form="employee" data-id="' + esc(id || '') + '"><div class="form-grid">' +
      '<label class="f">Full name<input name="name" required value="' + esc(e.name) + '"></label>' +
      '<label class="f">Email<input name="email" type="email" required value="' + esc(e.email) + '"></label>' +
      '<label class="f">Job title<input name="title" value="' + esc(e.title) + '"></label>' +
      '<label class="f">Team<select name="teamId" required><option value="">Choose…</option>' + options(teams, e.teamId) + '</select></label>' +
      '<label class="f">Time zone<select name="tz">' + strOptions(C.TIMEZONES, e.tz) + '</select></label>' +
      '<label class="f">Availability<select name="availability">' + strOptions(C.AVAILABILITY, e.availability) + '</select></label>' +
      '<label class="f">Access role<select name="access">' + strOptions(accessOpts, e.access) + '</select></label></div>' +
      '<div class="section-title">Expertise</div><div id="skill-rows">' + e.skills.map((s) => V.skillRow(s.skillId, s.level)).join('') + '</div>' +
      '<div class="row"><button type="button" class="btn sm" data-action="add-skill-row">+ Add skill</button><span class="muted small">or type a new one:</span>' +
      '<input id="new-skill" placeholder="e.g. postgres, k8s, Go" style="width:200px"><button type="button" class="btn sm" data-action="add-new-skill">Add</button></div>' +
      '<div class="form-error"></div><div class="modal-foot"><button type="button" class="btn" data-action="close-modal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>';
  };
  V.skillRow = (sel, lvl) => '<div class="skill-row"><select name="skill">' + options(S.data().skills.slice().sort((a, b) => a.name.localeCompare(b.name)), sel) + '</select>' +
    '<select name="level">' + [1, 2, 3].map((l) => '<option value="' + l + '"' + (Number(lvl) === l ? ' selected' : '') + '>' + C.LEVELS[l] + '</option>').join('') + '</select>' +
    '<button type="button" class="icon-btn" data-action="remove-row" aria-label="Remove skill">✕</button></div>';

  // ================= TEAMS =================
  V.teams = function () {
    const canAdd = S.isAdmin();
    return '<div class="page-head"><div><h2>Teams</h2><p>Who owns what, and who is on call.</p></div>' + (canAdd ? '<button class="btn primary right" data-action="new-team">+ Add team</button>' : '') + '</div>' +
      '<div class="grid cards">' + S.data().teams.map((t) => {
        const m = S.membersOf(t.id), sy = S.systemsOf(t.id), oc = m.filter((e) => e.availability === 'On-call');
        return '<article class="card person-card" data-action="open-team" data-id="' + esc(t.id) + '" tabindex="0"><h2>' + esc(t.name) + '</h2><p class="muted">' + esc(t.description) + '</p>' +
          '<div class="row"><span class="chip">' + m.length + ' people</span><span class="chip">' + sy.length + ' systems</span><span class="chip">' + esc(t.channel || 'no channel') + '</span></div>' +
          '<div class="muted small">Lead: ' + (S.emp(t.leadId) ? esc(S.emp(t.leadId).name) : '<b class="overdue">none</b>') + '</div>' +
          '<div class="chips">' + (oc.map((e) => '<span class="chip ok">' + esc(e.name) + '</span>').join('') || '<span class="chip warn">Nobody on-call</span>') + '</div></article>';
      }).join('') + '</div>';
  };
  V.teamProfile = function (id) {
    const t = S.team(id);
    if (!t) return '<p>Team not found.</p>';
    const canEdit = S.canEditTeam(id);
    return '<div class="row sp-between"><div><h2>' + esc(t.name) + '</h2><p class="muted">' + esc(t.description) + '</p></div><div class="row">' +
      (canEdit ? '<button class="btn sm" data-action="edit-team" data-id="' + esc(id) + '">Edit</button>' : '') + (S.isAdmin() ? '<button class="btn sm danger" data-action="delete-team" data-id="' + esc(id) + '">Delete</button>' : '') + '</div></div>' +
      '<dl class="kv"><dt>Lead</dt><dd>' + (S.emp(t.leadId) ? personLink(t.leadId).replace('data-action', 'data-close="1" data-action') : '–') + '</dd><dt>On-call channel</dt><dd>' + esc(t.channel || '–') + '</dd></dl>' +
      '<div class="section-title">Members (' + S.membersOf(id).length + ')</div>' +
      S.membersOf(id).map((e) => '<div class="resp">' + U.avatar(e) + '<div class="grow">' + personLink(e.id).replace('data-action', 'data-close="1" data-action') + ' <span class="muted small">' + esc(e.title) + '</span></div>' + U.avail(e.availability) + '</div>').join('') +
      (canEdit ? '<div style="margin-top:8px"><button class="btn sm" data-action="new-employee" data-team="' + esc(id) + '">+ Add member</button></div>' : '') +
      '<div class="section-title">Systems owned</div>' + (S.systemsOf(id).map((s) => '<div class="resp">' + sysLink(s.id).replace('data-action', 'data-close="1" data-action') + '<span class="chip">Tier ' + s.tier + '</span></div>').join('') || '<p class="muted">None.</p>');
  };
  V.teamForm = function (id) {
    const t = id ? S.team(id) : { name: '', leadId: '', channel: '', description: '' };
    return '<form data-form="team" data-id="' + esc(id || '') + '"><div class="form-grid"><label class="f">Team name<input name="name" required value="' + esc(t.name) + '"></label>' +
      '<label class="f">On-call channel<input name="channel" placeholder="#team-oncall" value="' + esc(t.channel) + '"></label>' +
      '<label class="f full">Team lead<select name="leadId"><option value="">— None —</option>' + options(sortedEmps(), t.leadId) + '</select></label>' +
      '<label class="f full">Description<textarea name="description" rows="2">' + esc(t.description) + '</textarea></label></div>' +
      '<div class="form-error"></div><div class="modal-foot"><button type="button" class="btn" data-action="close-modal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>';
  };

  // ================= SYSTEMS =================
  V.systems = function () {
    const gaps = {};
    S.coverageGaps().forEach((g) => { gaps[g.system.id] = g.issues; });
    const risk = S.atRiskSystems();
    const sys = S.data().systems.slice().sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
    const canAdd = S.isAdmin() || S.role() === 'lead';
    return '<div class="page-head"><div><h2>Production systems</h2><p>Owners, on-call, dependencies and coverage.</p></div>' + (canAdd ? '<button class="btn primary right" data-action="new-system">+ Add system</button>' : '') + '</div>' +
      '<section class="card tbl-wrap"><table class="tbl"><thead><tr><th>System</th><th>Status</th><th>Owning team</th><th>Primary on-call</th><th>Coverage</th></tr></thead><tbody>' +
      sys.map((s) => {
        const st = S.systemStatus(s.id);
        const prim = S.assignmentsFor(s.id).filter((a) => a.role === 'Primary on-call').map((a) => S.empName(a.employeeId));
        const iss = gaps[s.id] || [];
        return '<tr class="click" data-action="open-system" data-id="' + esc(s.id) + '"><td><b>' + esc(s.name) + '</b><div class="muted small">Tier ' + s.tier + ' · depends on ' + s.dependsOn.length + '</div></td>' +
          '<td><span class="dot ' + st.level + '"></span> ' + esc(st.label) + (risk[s.id] && st.level === 'ok' ? '<div class="muted small">At risk (dependency)</div>' : '') + '</td>' +
          '<td>' + esc(S.teamName(s.ownerTeamId)) + '</td><td>' + (prim.length ? esc(prim.join(', ')) : '<span class="chip bad">None</span>') + '</td>' +
          '<td>' + (iss.length ? '<div class="chips">' + iss.slice(0, 2).map((x) => '<span class="chip ' + (x.type === 'busFactor' ? 'warn' : 'bad') + '">' + esc(x.text) + '</span>').join('') + (iss.length > 2 ? '<span class="chip">+' + (iss.length - 2) + '</span>' : '') + '</div>' : '<span class="chip ok">Healthy</span>') + '</td></tr>';
      }).join('') + '</tbody></table></section>';
  };
  V.systemProfile = function (id) {
    const s = S.sys(id);
    if (!s) return '<p>System not found.</p>';
    const canEdit = S.canEditTeam(s.ownerTeamId);
    const b = S.blast(id);
    const asg = S.assignmentsFor(id).sort((a, c) => C.ROLE_WEIGHT[c.role] - C.ROLE_WEIGHT[a.role]);
    const gap = (S.coverageGaps().find((g) => g.system.id === id) || { issues: [] }).issues;
    const st = S.systemStatus(id);
    const unassigned = sortedEmps().filter((e) => !asg.some((a) => a.employeeId === e.id));
    const incs = S.incidentsFor(id).sort((a, c) => c.startedAt - a.startedAt).slice(0, 5);
    return '<div class="row sp-between"><div><h2>' + esc(s.name) + '</h2><p class="muted">' + esc(s.description) + '</p></div><div class="row">' +
      (canEdit ? '<button class="btn sm" data-action="edit-system" data-id="' + esc(id) + '">Edit</button><button class="btn sm danger" data-action="delete-system" data-id="' + esc(id) + '">Delete</button>' : '') + '</div></div>' +
      '<div class="row" style="margin-bottom:8px"><span class="chip">Tier ' + s.tier + '</span><span class="chip">' + esc(S.teamName(s.ownerTeamId)) + '</span><span class="chip"><span class="dot ' + st.level + '"></span> ' + esc(st.label) + '</span>' +
      (s.runbook ? '<a href="' + esc(s.runbook) + '" target="_blank" rel="noopener noreferrer">Runbook</a>' : '') + '</div>' +
      (gap.length ? '<div class="chips">' + gap.map((x) => '<span class="chip ' + (x.type === 'busFactor' ? 'warn' : 'bad') + '">' + esc(x.text) + '</span>').join('') + '</div>' : '') +
      '<div class="section-title">Required skills</div><div class="chips">' + (s.requiredSkills.map((x) => '<span class="chip">' + esc(S.skillName(x)) + '</span>').join('') || '<span class="muted">None</span>') + '</div>' +
      '<div class="section-title">People who work on this system</div>' +
      (asg.map((a) => { const e = S.emp(a.employeeId); return '<div class="resp">' + U.avatar(e) + '<div class="grow">' + personLink(e.id).replace('data-action', 'data-close="1" data-action') + ' ' + U.avail(e.availability) +
        '<div class="chips" style="margin-top:3px">' + e.skills.filter((k) => s.requiredSkills.includes(k.skillId)).map((k) => '<span class="chip">' + esc(S.skillName(k.skillId)) + ' ' + U.dots(k.level) + '</span>').join('') + '</div></div>' +
        (canEdit ? '<select data-change="assign-sys-role" data-emp="' + esc(e.id) + '" data-sys="' + esc(id) + '" style="width:auto">' + strOptions(C.ASSIGN_ROLES, a.role) + '</select><button class="icon-btn" data-action="unassign" data-emp="' + esc(e.id) + '" data-sys="' + esc(id) + '" title="Remove">✕</button>' : '<span class="chip sys">' + esc(a.role) + '</span>') + '</div>'; }).join('') || '<p class="muted">Nobody assigned yet.</p>') +
      (canEdit ? '<form class="composer" data-form="assign" data-sys="' + esc(id) + '" style="margin-top:8px"><div class="row"><select name="empId" style="flex:1">' + options(unassigned, '') + '</select><select name="role" style="width:auto">' + strOptions(C.ASSIGN_ROLES, 'Contributor') + '</select><button class="btn primary sm" type="submit">Assign</button></div><div class="form-error"></div></form>' : '') +
      '<div class="section-title">Depends on (upstream)</div><div class="chips">' + (b.upstream.map((x) => '<span class="chip sys">' + esc(x.name) + '</span>').join('') || '<span class="muted">Nothing</span>') + '</div>' +
      '<div class="section-title">Impacts if down (downstream)</div><div class="chips">' + (b.downstream.map((x) => '<span class="chip sys">' + esc(x.name) + ' <em>' + esc(S.teamName(x.ownerTeamId)) + '</em></span>').join('') || '<span class="muted">Nothing</span>') + '</div>' +
      '<div class="section-title">Recent incidents</div>' + (incs.map((i) => '<div class="resp">' + U.sev(i.severity) + ' <a class="grow" href="#/incidents/' + esc(i.id) + '" data-action="close-modal">' + esc(i.number) + ' ' + esc(i.title) + '</a>' + U.status(i.status) + '</div>').join('') || '<p class="muted">None.</p>');
  };
  V.systemForm = function (id) {
    const s = id ? S.sys(id) : { name: '', description: '', ownerTeamId: '', tier: 2, requiredSkills: [], dependsOn: [], runbook: '' };
    const teams = S.data().teams.filter((t) => S.canEditTeam(t.id));
    return '<form data-form="system" data-id="' + esc(id || '') + '"><div class="form-grid">' +
      '<label class="f">System name<input name="name" required value="' + esc(s.name) + '"></label>' +
      '<label class="f">Owning team<select name="ownerTeamId" required><option value="">Choose…</option>' + options(teams, s.ownerTeamId) + '</select></label>' +
      '<label class="f">Criticality tier<select name="tier">' + [1, 2, 3].map((t) => '<option value="' + t + '"' + (Number(s.tier) === t ? ' selected' : '') + '>Tier ' + t + (t === 1 ? ' (critical)' : '') + '</option>').join('') + '</select></label>' +
      '<label class="f">Runbook URL<input name="runbook" value="' + esc(s.runbook) + '"></label>' +
      '<label class="f full">Description<textarea name="description" rows="2">' + esc(s.description) + '</textarea></label></div>' +
      '<div class="section-title">Required skills</div><div class="chips">' + S.data().skills.map((k) => '<label class="check chip"><input type="checkbox" name="req" value="' + esc(k.id) + '"' + (s.requiredSkills.includes(k.id) ? ' checked' : '') + '>' + esc(k.name) + '</label>').join('') + '</div>' +
      (id ? '<div class="section-title">Depends on</div><div class="chips">' + S.data().systems.filter((x) => x.id !== id).map((x) => '<label class="check chip"><input type="checkbox" name="dep" value="' + esc(x.id) + '"' + (s.dependsOn.includes(x.id) ? ' checked' : '') + '>' + esc(x.name) + '</label>').join('') + '</div>' : '<p class="muted small">Dependencies can be set after the system is created.</p>') +
      '<div class="form-error"></div><div class="modal-foot"><button type="button" class="btn" data-action="close-modal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>';
  };

  // ================= SKILLS MAP =================
  V.skills = function () {
    const skills = S.data().skills.slice().sort((a, b) => a.name.localeCompare(b.name));
    const canManage = S.canManageSkills();
    return '<div class="page-head"><div><h2>Skills map</h2><p>Who is expert in what. Typing an alias like "k8s" or "postgres" maps to the official skill name.</p></div></div>' +
      (canManage ? '<form class="card composer" data-form="skill" style="margin-bottom:16px"><div class="form-grid"><label class="f">New skill<input name="name" placeholder="e.g. Go" required></label><label class="f">Aliases (comma separated)<input name="aliases" placeholder="golang"></label></div><div class="row"><button class="btn primary" type="submit">Add skill</button></div><div class="form-error"></div></form>' : '') +
      '<section class="card tbl-wrap"><table class="tbl"><thead><tr><th>Skill</th><th>Experts</th><th>Proficient</th><th>Familiar</th><th>Used by systems</th>' + (canManage ? '<th></th>' : '') + '</tr></thead><tbody>' +
      skills.map((k) => {
        const by = (l) => S.data().employees.filter((e) => e.skills.some((s) => s.skillId === k.id && s.level === l));
        const names = (l) => by(l).map((e) => '<a class="person-link" data-action="open-employee" data-id="' + esc(e.id) + '">' + esc(e.name) + '</a>').join(', ') || '<span class="muted">–</span>';
        const sysN = S.data().systems.filter((s) => s.requiredSkills.includes(k.id)).map((s) => esc(s.name)).join(', ');
        return '<tr><td><b>' + esc(k.name) + '</b>' + (k.aliases.length ? '<div class="muted small">aka ' + esc(k.aliases.join(', ')) + '</div>' : '') + '</td><td>' + (by(3).length === 1 ? '<span class="chip warn">1</span> ' : '') + names(3) + '</td><td>' + names(2) + '</td><td>' + names(1) + '</td><td class="small">' + (sysN || '<span class="muted">–</span>') + '</td>' +
          (canManage ? '<td><button class="icon-btn" data-action="delete-skill" data-id="' + esc(k.id) + '" title="Delete skill">🗑</button></td>' : '') + '</tr>';
      }).join('') + '</tbody></table></section>';
  };

  // ================= PUBLIC STATUS PAGE =================
  V.status = function () {
    const systems = S.data().systems.slice().sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
    const worst = systems.map((s) => S.systemStatus(s.id).level);
    const level = worst.includes('major') ? 'bad' : worst.some((l) => l !== 'ok') ? 'warn' : 'ok';
    const label = { ok: 'All systems operational', warn: 'Some systems are experiencing issues', bad: 'We are experiencing a major outage' }[level];
    const pubIncs = (list) => list.map((i) => {
      const ext = i.updates.filter((u) => u.audience === 'external').sort((a, b) => b.ts - a.ts);
      return '<div style="padding:10px 0;border-top:1px solid var(--border)"><div class="row sp-between"><b>' + esc(i.title) + '</b>' + U.status(i.status) + '</div><div class="muted small">' + esc((S.sys(i.systemId) || {}).name || '') + ' · started ' + esc(U.dateTime(i.startedAt)) + '</div>' +
        (ext.length ? ext.map((u) => '<p style="margin:6px 0 0"><span class="muted small">' + esc(U.dateTime(u.ts)) + ' · ' + esc(u.status) + '</span><br>' + esc(u.message) + '</p>').join('') : '<p class="muted small" style="margin:6px 0 0">We are investigating and will post an update shortly.</p>') + '</div>';
    }).join('');
    const recent = S.resolvedIncidents().filter((i) => i.resolvedAt > Date.now() - 7 * 86400000).sort((a, b) => b.resolvedAt - a.resolvedAt);
    const active = S.activeIncidents();
    return '<p><a href="#/dashboard">← Back to IncidentHub (internal)</a></p><h1 style="text-align:center;margin-bottom:12px">Acme Cloud Status</h1>' +
      '<div class="status-hero ' + level + '">' + label + '</div>' +
      '<section class="card" style="margin-bottom:16px"><h2 style="margin-bottom:6px">Systems</h2>' + systems.map((s) => { const st = S.systemStatus(s.id); return '<div class="status-row"><span>' + esc(s.name) + '</span><b class="lv-' + st.level + '">' + esc(st.label) + '</b></div>'; }).join('') + '</section>' +
      '<section class="card" style="margin-bottom:16px"><h2>Active incidents</h2>' + (active.length ? pubIncs(active) : '<p class="muted">No active incidents.</p>') + '</section>' +
      '<section class="card"><h2>Past incidents (7 days)</h2>' + (recent.length ? pubIncs(recent) : '<p class="muted">No incidents in the last 7 days.</p>') + '</section>' +
      '<p class="muted small" style="text-align:center;margin-top:12px">Only external updates are shown here. Internal notes are never published.</p>';
  };
})(window.IH = window.IH || {});
