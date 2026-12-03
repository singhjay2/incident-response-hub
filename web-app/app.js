/* Router, event delegation, form handling, startup */
(function (IH) {
  'use strict';
  const S = IH.store, C = IH.consts, U = IH.ui, V = IH.views, state = IH.state, esc = U.esc;

  const TITLES = { dashboard: 'Dashboard', incidents: 'Incidents', incident: 'Incident', people: 'People & expertise', teams: 'Teams', systems: 'Systems', skills: 'Skills map', status: 'Public status page' };
  let lastRouteKey = null;

  const parseRoute = () => {
    const parts = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('/');
    if (parts[0] === 'incidents' && parts[1]) return { name: 'incident', id: decodeURIComponent(parts[1]), nav: 'incidents' };
    const name = V[parts[0]] && TITLES[parts[0]] ? parts[0] : 'dashboard';
    return { name: name, id: null, nav: name };
  };

  function render() {
    const r = parseRoute();
    document.body.classList.toggle('public', r.name === 'status');
    document.querySelectorAll('.nav-link').forEach((a) => a.classList.toggle('active', a.dataset.route === r.nav));
    document.getElementById('page-title').textContent = TITLES[r.name];
    document.title = TITLES[r.name] + ' · IncidentHub';
    document.getElementById('view').innerHTML = V[r.name](r.id);
    const key = r.name + ':' + r.id;
    if (key !== lastRouteKey) { window.scrollTo(0, 0); lastRouteKey = key; }
    renderChrome();
  }

  function renderChrome() {
    const sel = document.getElementById('acting-as');
    const me = S.currentUser();
    sel.innerHTML = S.data().employees.slice().sort((a, b) => a.name.localeCompare(b.name)).map((e) =>
      '<option value="' + esc(e.id) + '"' + (me && e.id === me.id ? ' selected' : '') + '>' + esc(e.name) + ' (' + esc(e.access) + ')</option>').join('');
    const roleText = { admin: 'Admin: can edit everything.', lead: 'Team lead: can edit own team\'s people and systems.', responder: 'Responder: can work incidents, read-only directory.', viewer: 'Viewer: read-only.' };
    document.getElementById('acting-role').textContent = roleText[S.role()];
    document.getElementById('declare-btn').disabled = !S.canWork();
    const dark = document.documentElement.dataset.theme === 'dark';
    document.getElementById('theme-btn').textContent = dark ? 'Light mode' : 'Dark mode';
  }

  // re-render unless the user is typing / a modal is open
  function softRender() {
    const a = document.activeElement;
    const typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.closest('#view');
    if (U.isModalOpen() || typing) return;
    render();
  }
  function refreshAfterMutation() {
    // A mutation happened: update the page and, if a profile modal is open, refresh it.
    const keep = reopen;
    render();
    if (U.isModalOpen() && keep) keep();
  }
  let reopen = null;      // function that re-renders the currently open modal

  // ---------- modal openers ----------
  const openers = {
    employee: (id) => { reopen = () => openers.employee(id); U.openModal({ title: 'Employee', body: V.employeeProfile(id), wide: true, noFocus: true }); },
    team: (id) => { reopen = () => openers.team(id); U.openModal({ title: 'Team', body: V.teamProfile(id), wide: true, noFocus: true }); },
    system: (id) => { reopen = () => openers.system(id); U.openModal({ title: 'System', body: V.systemProfile(id), wide: true, noFocus: true }); }
  };
  const closeModal = () => { reopen = null; U.closeModal(); };

  function result(r, okMsg) {
    if (r.ok) { if (okMsg) U.toast(okMsg, 'success'); return true; }
    U.toast(r.error, 'error');
    return false;
  }

  // ---------- click actions ----------
  const A = {
    'toggle-nav': () => document.getElementById('sidebar').classList.toggle('open'),
    'close-modal': () => closeModal(),
    'modal-backdrop': (el, e) => { if (e.target === el) closeModal(); },
    'declare': (el) => {
      if (!S.canWork()) return U.toast('Viewers cannot declare incidents.', 'error');
      const sysId = el.dataset.sys || '';
      U.openModal({ title: 'Declare an incident', body: V.createIncidentForm(sysId), wide: true });
      if (sysId) refreshCreatePreview();
    },
    'toggle-theme': () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('incidenthub.theme', next); } catch (e) { /* ignore */ }
      renderChrome();
    },
    'reset-demo': async () => {
      if (await U.confirm('Restore the original demo data? All your changes will be lost.', 'Reset', true)) { S.reset(); U.toast('Demo data restored.', 'success'); }
    },
    'open-employee': (el) => openers.employee(el.dataset.id),
    'open-team': (el) => openers.team(el.dataset.id),
    'open-system': (el) => openers.system(el.dataset.id),
    'new-employee': (el) => { reopen = null; U.openModal({ title: 'Add employee', body: V.employeeForm(null, el.dataset.team) }); },
    'edit-employee': (el) => { reopen = null; U.openModal({ title: 'Edit employee', body: V.employeeForm(el.dataset.id) }); },
    'delete-employee': async (el) => {
      const e = S.emp(el.dataset.id);
      if (e && await U.confirm('Delete ' + e.name + '? Their system assignments are removed, but incident history is kept.', 'Delete', true)) {
        if (result(S.deleteEmployee(e.id), 'Employee deleted.')) closeModal();
      }
    },
    'new-team': () => { reopen = null; U.openModal({ title: 'Add team', body: V.teamForm() }); },
    'edit-team': (el) => { reopen = null; U.openModal({ title: 'Edit team', body: V.teamForm(el.dataset.id) }); },
    'delete-team': async (el) => {
      if (await U.confirm('Delete this team?', 'Delete', true) && result(S.deleteTeam(el.dataset.id), 'Team deleted.')) closeModal();
    },
    'new-system': () => { reopen = null; U.openModal({ title: 'Add system', body: V.systemForm() }); },
    'edit-system': (el) => { reopen = null; U.openModal({ title: 'Edit system', body: V.systemForm(el.dataset.id) }); },
    'delete-system': async (el) => {
      const s = S.sys(el.dataset.id);
      if (s && await U.confirm('Delete ' + s.name + '? It is removed from other systems\' dependencies and all assignments.', 'Delete', true) && result(S.deleteSystem(s.id), 'System deleted.')) closeModal();
    },
    'unassign': (el) => { if (result(S.removeAssignment(el.dataset.emp, el.dataset.sys), 'Assignment removed.')) openers.system(el.dataset.sys); },
    'delete-skill': async (el) => { if (await U.confirm('Delete this skill?', 'Delete', true)) result(S.deleteSkill(el.dataset.id), 'Skill deleted.'); },
    'add-skill-row': () => {
      const box = document.getElementById('skill-rows');
      const first = S.data().skills[0];
      box.insertAdjacentHTML('beforeend', V.skillRow(first ? first.id : '', 1));
    },
    'remove-row': (el) => el.closest('.skill-row').remove(),
    'add-new-skill': () => {
      const input = document.getElementById('new-skill');
      const r = S.normalizeSkill(input.value);
      if (!result(r)) return;
      const rows = Array.from(document.querySelectorAll('#skill-rows [name=skill]'));
      if (rows.some((s) => s.value === r.skill.id)) { U.toast('"' + r.skill.name + '" is already in the list.', 'error'); return; }
      document.getElementById('skill-rows').insertAdjacentHTML('beforeend', V.skillRow(r.skill.id, 2));
      U.toast(r.created ? 'Created new skill "' + r.skill.name + '".' : 'Matched "' + input.value.trim() + '" to "' + r.skill.name + '".', 'success');
      input.value = '';
    },
    'page': (el) => { state.page += Number(el.dataset.dir); document.getElementById('inc-list').innerHTML = V.incidentListBody(); },
    'tab': (el) => { state.incTab = el.dataset.tab; render(); },
    'toggle-order': () => { state.newestFirst = !state.newestFirst; render(); },
    'set-status': async (el) => {
      const id = el.dataset.id, st = el.dataset.status;
      if (st === 'Resolved' && Number(el.dataset.openmit) > 0 && !await U.confirm('There are ' + el.dataset.openmit + ' open mitigation actions. Resolve anyway?', 'Resolve')) return;
      if (st === 'Resolved' && !await U.confirm('Mark this incident as resolved?', 'Resolve')) return;
      result(S.changeStatus(id, st), 'Status changed to ' + st + '.');
    },
    'escalate': async (el) => {
      const r = S.escalate(el.dataset.id);
      if (result(r)) U.toast('Escalated to ' + r.who.name + ' (' + r.label + ').', 'success');
    },
    'add-responder': (el) => {
      const r = S.addResponder(el.dataset.id, el.dataset.emp);
      if (!result(r)) return;
      if (el.dataset.notify) S.notify(el.dataset.id, el.dataset.emp);
      U.toast(S.empName(el.dataset.emp) + ' added' + (el.dataset.notify ? ' and paged (simulated).' : '.'), 'success');
    },
    'remove-responder': async (el) => {
      const inc = S.inc(el.dataset.id);
      const held = inc ? S.holdsRoles(inc, el.dataset.emp) : [];
      if (held.length && !await U.confirm(S.empName(el.dataset.emp) + ' holds ' + held.map((r) => C.INC_ROLES[r]).join(' and ') + '. Removing them leaves the role empty. Continue?', 'Remove', true)) return;
      result(S.removeResponder(el.dataset.id, el.dataset.emp), 'Responder removed.');
    },
    'involve': (el) => { const r = S.involveSystemOncall(el.dataset.id, el.dataset.sys); if (result(r)) U.toast(r.who.name + ' added.', 'success'); },
    'gen-pm': async (el) => {
      if (el.dataset.regen && !await U.confirm('Regenerate the draft? Your current text will be replaced.', 'Regenerate', true)) return;
      result(S.generatePostmortem(el.dataset.id), 'Postmortem draft generated.');
    },
    'export-pm': (el) => {
      const inc = S.inc(el.dataset.id);
      U.download((inc ? inc.number : 'postmortem') + '-postmortem.md', S.postmortemMarkdown(el.dataset.id), 'text/markdown');
    },
    'print': () => window.print()
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const fn = A[el.dataset.action];
    if (!fn) return;
    if (el.tagName === 'A' && el.dataset.action === 'close-modal') { closeModal(); return; }   // let the link navigate
    e.preventDefault();
    fn(el, e);
    if (el.dataset.action !== 'declare') document.getElementById('sidebar').classList.remove('open');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (document.getElementById('confirm-root').innerHTML) return; closeModal(); }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('.person-card[data-action]')) { e.preventDefault(); e.target.click(); }
  });

  // ---------- live create-incident preview ----------
  function refreshCreatePreview(resetSkills) {
    const form = document.querySelector('form[data-form="create-incident"]');
    if (!form) return;
    const systemId = form.elements.systemId.value;
    if (resetSkills) document.getElementById('cp-skills').innerHTML = V.createSkillBoxes(systemId);
    const skills = Array.from(form.querySelectorAll('[name=skill]:checked')).map((i) => i.value);
    document.getElementById('cp-preview').innerHTML = V.createPreview(systemId, skills);
  }

  // ---------- change/input handlers ----------
  const CH = {
    'acting-as': (el) => { S.setCurrentUser(el.value); U.toast('Now acting as ' + S.empName(el.value) + '.'); },
    'set-severity': (el) => result(S.changeSeverity(el.dataset.id, el.value), 'Severity changed to ' + el.value + '.'),
    'assign-role': (el) => result(S.assignRole(el.dataset.id, el.dataset.role, el.value)),
    'action-status': (el) => result(S.setActionStatus(el.dataset.id, el.dataset.actionId, el.value)),
    'action-owner': (el) => result(S.setActionOwner(el.dataset.id, el.dataset.actionId, el.value)),
    'availability': (el) => result(S.setAvailability(el.dataset.id, el.value), 'Availability updated.'),
    'assign-sys-role': (el) => result(S.setAssignment(el.dataset.emp, el.dataset.sys, el.value), 'Role updated.'),
    'update-template': (el) => {
      const inc = S.inc(el.dataset.id), ta = el.closest('form').elements.message;
      if (inc && el.value) { ta.value = V.templateFor(inc, el.value); ta.focus(); }
      el.value = '';
    },
    'create-preview': (el) => refreshCreatePreview(el.name === 'systemId')
  };
  document.addEventListener('change', (e) => {
    const t = e.target;
    const holder = t.closest('[data-change]');
    if (holder && CH[holder.dataset.change]) { CH[holder.dataset.change](t.matches('[data-change]') ? t : holder.dataset.change === 'create-preview' ? t : holder); return; }
    if (t.dataset && t.dataset.filter) applyFilter(t);
  });
  document.addEventListener('input', (e) => { if (e.target.dataset && e.target.dataset.filter && e.target.type !== 'checkbox' && e.target.tagName !== 'SELECT') applyFilter(e.target); });

  function applyFilter(el) {
    const parts = el.dataset.filter.split(':'), group = parts[0], key = parts[1];
    state.filters[group][key] = el.type === 'checkbox' ? el.checked : el.value;
    state.page = 1;
    if (group === 'inc') document.getElementById('inc-list').innerHTML = V.incidentListBody();
    else document.getElementById('people-list').innerHTML = V.peopleBody();
  }

  // ---------- forms ----------
  const FORM = {
    'create-incident': (f) => {
      const fd = new FormData(f);
      const r = S.createIncident({
        title: fd.get('title'), systemId: fd.get('systemId'), severity: fd.get('severity'), customerImpact: fd.get('customerImpact'), description: fd.get('description'),
        skills: fd.getAll('skill'), responderIds: fd.getAll('resp')
      });
      if (!r.ok) return r;
      closeModal();
      location.hash = '#/incidents/' + r.id;
      U.toast('Incident declared. You are the Incident Commander.', 'success');
      return r;
    },
    'note': (f) => S.addNote(f.dataset.id, f.elements.kind.value, f.elements.text.value),
    'update': (f) => { const r = S.postUpdate(f.dataset.id, { audience: f.elements.audience.value, message: f.elements.message.value }); if (r.ok) U.toast('Update posted.', 'success'); return r; },
    'action': (f) => S.addAction(f.dataset.id, { title: f.elements.title.value, ownerId: f.elements.ownerId.value, due: f.elements.due.value, type: f.elements.type.value }),
    'postmortem': (f) => {
      const d = {};
      Array.from(f.elements).forEach((el) => { if (el.name) d[el.name] = el.value; });
      const r = S.savePostmortem(f.dataset.id, d);
      if (r.ok) U.toast('Postmortem saved.', 'success');
      return r;
    },
    'employee': (f) => {
      const skills = Array.from(f.querySelectorAll('.skill-row')).map((row) => ({ skillId: row.querySelector('[name=skill]').value, level: row.querySelector('[name=level]').value }));
      const r = S.saveEmployee({ id: f.dataset.id || undefined, name: f.elements.name.value, email: f.elements.email.value, title: f.elements.title.value, teamId: f.elements.teamId.value, tz: f.elements.tz.value, availability: f.elements.availability.value, access: f.elements.access.value, skills: skills });
      if (r.ok) { U.toast('Employee saved.', 'success'); openers.employee(r.id); }
      return r;
    },
    'team': (f) => {
      const r = S.saveTeam({ id: f.dataset.id || undefined, name: f.elements.name.value, channel: f.elements.channel.value, leadId: f.elements.leadId.value, description: f.elements.description.value });
      if (r.ok) { U.toast('Team saved.', 'success'); openers.team(r.id); }
      return r;
    },
    'system': (f) => {
      const fd = new FormData(f);
      const existing = f.dataset.id ? S.sys(f.dataset.id) : null;
      const r = S.saveSystem({ id: f.dataset.id || undefined, name: fd.get('name'), ownerTeamId: fd.get('ownerTeamId'), tier: fd.get('tier'), runbook: fd.get('runbook'), description: fd.get('description'), requiredSkills: fd.getAll('req'), dependsOn: existing ? fd.getAll('dep') : [] });
      if (r.ok) { U.toast('System saved.', 'success'); openers.system(r.id); }
      return r;
    },
    'assign': (f) => { const r = S.setAssignment(f.elements.empId.value, f.dataset.sys, f.elements.role.value); if (r.ok) { U.toast('Assigned.', 'success'); openers.system(f.dataset.sys); } return r; },
    'skill': (f) => { const r = S.addSkill(f.elements.name.value, f.elements.aliases.value); if (r.ok) U.toast('Skill added.', 'success'); return r; }
  };
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    const fn = FORM[f.dataset.form];
    if (!fn) return;
    const r = fn(f);
    if (r && r.ok === false) { const box = f.querySelector('.form-error'); if (box) box.textContent = r.error; else U.toast(r.error, 'error'); }
  });

  // ---------- live updates ----------
  function tickTimes() {
    document.querySelectorAll('[data-since]').forEach((el) => { el.textContent = U.dur(Date.now() - Number(el.dataset.since)); });
  }
  setInterval(tickTimes, 15000);
  setInterval(() => { const r = parseRoute(); if (r.name === 'dashboard' || r.name === 'incident' || r.name === 'incidents') softRender(); }, 60000);

  // ---------- start ----------
  function start() {
    try { const t = localStorage.getItem('incidenthub.theme'); if (t) document.documentElement.dataset.theme = t; else if (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.dataset.theme = 'dark'; } catch (e) { /* ignore */ }
    S.init({});
    S.subscribe(refreshAfterMutation);
    window.addEventListener('hashchange', () => { closeModal(); document.getElementById('sidebar').classList.remove('open'); render(); });
    window.addEventListener('storage', (e) => { if (e.key === S.key()) { S.reload(); softRender(); } });   // keep multiple tabs in sync
    render();
  }
  document.addEventListener('DOMContentLoaded', start);
})(window.IH = window.IH || {});
