/* Demo data. Times are generated relative to "now" so the demo always looks live. */
(function (IH) {
  'use strict';
  const MIN = 60000, DAY = 86400000;
  const pad = (n) => String(n).padStart(2, '0');

  IH.buildSeed = function (now) {
    now = now || Date.now();
    const ago = (m) => now - m * MIN;
    const day = (off) => {
      const d = new Date(now + off * DAY);
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    };

    // ---- Skills catalogue (name, aliases used for normalisation) ----
    const skills = [
      ['postgres', 'PostgreSQL', ['postgres', 'pg', 'psql']],
      ['k8s', 'Kubernetes', ['k8s', 'kube']],
      ['kafka', 'Kafka', ['apache kafka']],
      ['redis', 'Redis', []],
      ['aws', 'AWS', ['amazon web services']],
      ['network', 'Networking', ['network', 'dns']],
      ['java', 'Java', ['spring', 'spring boot']],
      ['node', 'Node.js', ['node', 'nodejs', 'node js']],
      ['python', 'Python', []],
      ['obs', 'Observability', ['monitoring', 'grafana', 'datadog']],
      ['cdn', 'CDN', ['cloudfront', 'akamai']],
      ['oauth', 'OAuth / SSO', ['oauth', 'sso', 'oidc', 'oauth2']],
      ['terraform', 'Terraform', ['iac', 'tf']],
      ['react', 'React', ['reactjs', 'react.js']],
      ['elastic', 'Elasticsearch', ['opensearch']],
      ['airflow', 'Airflow', ['apache airflow']]
    ].map((s) => ({ id: s[0], name: s[1], aliases: s[2] }));

    // ---- Teams ----
    const teams = [
      { id: 'pay', name: 'Payments', leadId: 'priya', channel: '#payments-oncall', description: 'Card payments, checkout and billing.' },
      { id: 'plat', name: 'Platform', leadId: 'marcus', channel: '#platform-oncall', description: 'Infrastructure, databases, networking and gateway.' },
      { id: 'idn', name: 'Identity & Security', leadId: 'chen', channel: '#identity-oncall', description: 'Authentication, authorisation and account security.' },
      { id: 'data', name: 'Data & Search', leadId: 'sofia', channel: '#data-oncall', description: 'Event streaming, search and analytics pipelines.' },
      { id: 'web', name: 'Web & Mobile', leadId: 'diego', channel: '#web-oncall', description: 'Customer-facing web, mobile and notifications.' },
      { id: 'lead', name: 'Leadership & Support', leadId: 'dana', channel: '#incident-leads', description: 'Engineering leadership and customer support.' }
    ];

    // ---- Employees: id, name, title, team, timezone, availability, access, skills "id:level" ----
    const sk = (str) => str ? str.split(',').map((p) => { const a = p.split(':'); return { skillId: a[0], level: Number(a[1]) }; }) : [];
    const people = [
      ['priya', 'Priya Nair', 'Payments Engineering Manager', 'pay', 'Asia/Kolkata', 'Available', 'lead', 'java:3,postgres:2,kafka:2'],
      ['tom', 'Tom Becker', 'Senior Backend Engineer', 'pay', 'Europe/Berlin', 'On-call', 'responder', 'java:3,postgres:3,kafka:3'],
      ['aisha', 'Aisha Khan', 'Backend Engineer', 'pay', 'Asia/Kolkata', 'Available', 'responder', 'java:2,kafka:3,redis:1'],
      ['lucas', 'Lucas Meyer', 'Backend Engineer', 'pay', 'Europe/Berlin', 'Off-shift', 'responder', 'java:2,node:2,redis:2'],
      ['hana', 'Hana Sato', 'Site Reliability Engineer', 'pay', 'Asia/Tokyo', 'On-call', 'responder', 'obs:3,k8s:2,java:1'],
      ['marcus', 'Marcus Reed', 'Platform Lead', 'plat', 'America/New_York', 'Available', 'lead', 'k8s:3,aws:3,network:2,terraform:2'],
      ['elena', 'Elena Petrova', 'Senior DBA', 'plat', 'Europe/London', 'On leave', 'responder', 'postgres:3,aws:2,terraform:1'],
      ['raj', 'Raj Patel', 'Platform Engineer', 'plat', 'Asia/Kolkata', 'On-call', 'responder', 'postgres:3,aws:3,k8s:2,obs:2'],
      ['olivia', 'Olivia Brown', 'Site Reliability Engineer', 'plat', 'America/New_York', 'On-call', 'responder', 'k8s:3,network:3,obs:3,cdn:2'],
      ['kenji', 'Kenji Watanabe', 'Platform Engineer', 'plat', 'Asia/Tokyo', 'Available', 'responder', 'redis:3,k8s:2,terraform:3'],
      ['sam', 'Sam Okoye', 'Network Engineer', 'plat', 'Europe/London', 'Off-shift', 'responder', 'network:3,cdn:3,aws:2'],
      ['chen', 'Chen Wei', 'Identity Lead', 'idn', 'America/Los_Angeles', 'Available', 'lead', 'oauth:3,java:2,redis:3'],
      ['maria', 'Maria Lopez', 'Security Engineer', 'idn', 'Europe/Madrid', 'On-call', 'responder', 'oauth:3,postgres:1,obs:1'],
      ['ibrahim', 'Ibrahim Yusuf', 'Backend Engineer', 'idn', 'Africa/Lagos', 'Available', 'responder', 'oauth:2,java:2,postgres:2'],
      ['nina', 'Nina Fischer', 'Backend Engineer', 'idn', 'Europe/Berlin', 'Available', 'responder', 'oauth:1,node:2,redis:2'],
      ['sofia', 'Sofia Rossi', 'Data Lead', 'data', 'Europe/Rome', 'Available', 'lead', 'kafka:3,python:2,elastic:2'],
      ['ahmed', 'Ahmed Hassan', 'Data Engineer', 'data', 'Asia/Dubai', 'On-call', 'responder', 'kafka:3,python:3,airflow:1'],
      ['julia', 'Julia Novak', 'Search Engineer', 'data', 'Europe/Prague', 'On-call', 'responder', 'elastic:3,java:3'],
      ['victor', 'Victor Ortiz', 'Data Engineer', 'data', 'America/Mexico_City', 'Available', 'responder', 'python:3,airflow:2,postgres:2'],
      ['diego', 'Diego Alvarez', 'Frontend Lead', 'web', 'America/Sao_Paulo', 'Available', 'lead', 'react:3,node:2,cdn:3'],
      ['grace', 'Grace Kim', 'Frontend Engineer', 'web', 'Asia/Seoul', 'On-call', 'responder', 'react:3,cdn:1,node:2'],
      ['noah', 'Noah Williams', 'Full-stack Engineer', 'web', 'America/Chicago', 'Available', 'responder', 'node:3,redis:2,kafka:1'],
      ['zara', 'Zara Ali', 'Mobile Engineer', 'web', 'Europe/London', 'Off-shift', 'responder', 'node:2,react:2'],
      ['dana', 'Dana Whitfield', 'Engineering Director', 'lead', 'America/New_York', 'Available', 'admin', 'obs:2'],
      ['leo', 'Leo Grant', 'Customer Support Analyst', 'lead', 'Europe/London', 'Available', 'viewer', '']
    ].map((p) => ({
      id: p[0], name: p[1], email: p[1].toLowerCase().replace(/[^a-z ]/g, '').replace(/ /g, '.') + '@acme.example',
      title: p[2], teamId: p[3], tz: p[4], availability: p[5], access: p[6], skills: sk(p[7])
    }));

    // ---- Systems ----
    const sys = (id, name, team, tier, desc, req, deps) => ({
      id, name, ownerTeamId: team, tier, description: desc, requiredSkills: req, dependsOn: deps, runbook: 'https://runbooks.acme.example/' + id
    });
    const systems = [
      sys('db', 'Primary Database Cluster', 'plat', 1, 'PostgreSQL primary and replicas used by most services.', ['postgres', 'aws'], []),
      sys('cache', 'Redis Cache Cluster', 'plat', 2, 'Shared cache and session store.', ['redis', 'k8s'], []),
      sys('kafka', 'Kafka Event Bus', 'data', 2, 'Event streaming backbone.', ['kafka', 'k8s'], []),
      sys('auth', 'Auth Service', 'idn', 1, 'Login, token issue and refresh.', ['oauth', 'redis'], ['db', 'cache']),
      sys('gateway', 'API Gateway', 'plat', 1, 'Public entry point for all API traffic.', ['k8s', 'network', 'obs'], ['auth']),
      sys('payapi', 'Payments API', 'pay', 1, 'Card authorisation and settlement.', ['java', 'postgres', 'kafka'], ['db', 'kafka', 'auth']),
      sys('checkout', 'Checkout Service', 'pay', 1, 'Cart, order and checkout flow.', ['node', 'redis'], ['payapi', 'gateway', 'cache']),
      sys('search', 'Search Service', 'data', 2, 'Product and content search.', ['elastic', 'java'], ['kafka', 'db']),
      sys('notify', 'Notification Service', 'web', 2, 'Push, email and SMS notifications.', ['node', 'kafka'], ['kafka', 'cache']),
      sys('web', 'Web Frontend', 'web', 1, 'Customer-facing website.', ['react', 'cdn'], ['gateway', 'search']),
      sys('pipeline', 'Data Pipeline', 'data', 3, 'Batch analytics and reporting jobs.', ['python', 'airflow'], ['kafka', 'db'])
    ];

    // ---- Who works on which system (note: Notification Service has no primary on-call on purpose) ----
    const assignments = [];
    const asg = (sysId, list) => list.forEach((x) => assignments.push({ employeeId: x[0], systemId: sysId, role: x[1] }));
    const O = 'Owner', P = 'Primary on-call', S2 = 'Secondary on-call', C = 'Contributor';
    asg('payapi', [['priya', O], ['tom', P], ['aisha', S2], ['lucas', C], ['hana', C], ['raj', C]]);
    asg('checkout', [['priya', O], ['lucas', P], ['noah', S2], ['aisha', C], ['hana', C]]);
    asg('auth', [['chen', O], ['maria', P], ['ibrahim', S2], ['nina', C], ['kenji', C]]);
    asg('gateway', [['marcus', O], ['olivia', P], ['sam', S2], ['hana', C]]);
    asg('db', [['marcus', O], ['raj', P], ['elena', S2], ['tom', C], ['ibrahim', C], ['victor', C]]);
    asg('kafka', [['sofia', O], ['ahmed', P], ['aisha', C], ['noah', C], ['kenji', C]]);
    asg('search', [['sofia', O], ['julia', P], ['ahmed', C]]);
    asg('notify', [['diego', O], ['noah', C], ['zara', C], ['nina', C]]);
    asg('web', [['diego', O], ['grace', P], ['zara', S2], ['noah', C], ['sam', C]]);
    asg('pipeline', [['sofia', O], ['victor', P], ['ahmed', S2]]);
    asg('cache', [['marcus', O], ['kenji', P], ['olivia', S2]]);

    // ---- Incidents ----
    function mkInc(o) {
      const startedAt = ago(o.startedAgo);
      return {
        id: 'inc_' + o.num, number: 'INC-' + o.num, title: o.title, description: o.description || '',
        systemId: o.systemId, severity: o.severity, status: o.status, customerImpact: o.customerImpact || '',
        skills: o.skills || [], startedAt: startedAt,
        resolvedAt: o.status === 'Resolved' ? startedAt + o.durationMin * MIN : null,
        roles: { commander: o.commander || null, comms: o.comms || null, tech: o.tech || null },
        responders: o.responders, escalationLevel: o.escalationLevel || 0, reopenCount: 0,
        timeline: o.timeline.map((t, i) => ({ id: 'tl_' + o.num + '_' + i, ts: startedAt + t[0] * MIN, type: t[1], text: t[2], actor: t[3] })),
        updates: (o.updates || []).map((u, i) => ({ id: 'up_' + o.num + '_' + i, ts: startedAt + u[0] * MIN, audience: u[1], status: u[2], message: u[3], author: u[4] })),
        actions: (o.actions || []).map((a, i) => ({ id: 'ac_' + o.num + '_' + i, title: a[0], ownerId: a[1], due: a[2], status: a[3], type: a[4] })),
        postmortem: o.postmortem || null
      };
    }

    const incidents = [
      mkInc({
        num: 1042, title: 'Payment authorisations failing for ~30% of card transactions', systemId: 'payapi', severity: 'SEV1', status: 'Mitigating',
        startedAgo: 47, customerImpact: 'About 30% of card payments are declined. Checkout is partially unusable for card customers.',
        skills: ['java', 'postgres', 'kafka'], responders: ['hana', 'priya', 'tom', 'raj', 'aisha'], commander: 'priya', comms: 'hana', tech: 'tom',
        timeline: [
          [0, 'created', 'Incident declared: Payment authorisations failing for ~30% of card transactions', 'Hana Sato'],
          [1, 'responder', 'Hana Sato joined the incident', 'Hana Sato'],
          [2, 'role', 'Priya Nair assigned as Incident Commander', 'Hana Sato'],
          [3, 'responder', 'Tom Becker joined the incident', 'Priya Nair'],
          [4, 'role', 'Tom Becker assigned as Tech Lead', 'Priya Nair'],
          [5, 'hypothesis', 'Hypothesis: connection-pool exhaustion on Payments API after the latest release', 'Tom Becker'],
          [7, 'responder', 'Raj Patel joined the incident', 'Priya Nair'],
          [9, 'ruledout', 'Ruled out: network latency between Payments API and the primary database is normal', 'Raj Patel'],
          [11, 'status', 'Status changed: Investigating → Identified', 'Priya Nair'],
          [13, 'confirmed', 'Confirmed cause: release v2.14.0 holds DB connections open during retry storms', 'Tom Becker'],
          [15, 'role', 'Hana Sato assigned as Communications Lead', 'Priya Nair'],
          [17, 'action', 'Action added: Roll back Payments API to v2.13.4 (owner: Tom Becker)', 'Priya Nair'],
          [19, 'status', 'Status changed: Identified → Mitigating', 'Priya Nair'],
          [21, 'responder', 'Aisha Khan joined the incident', 'Priya Nair']
        ],
        updates: [
          [3, 'external', 'Investigating', 'We are investigating reports of failed card payments. Some customers may see their payment declined. We will share more as soon as we know.', 'Hana Sato'],
          [19, 'internal', 'Mitigating', 'Rollback of Payments API to v2.13.4 in progress. Error rate down from 31% to 22%. Next update when the rollback completes.', 'Hana Sato']
        ],
        actions: [
          ['Roll back Payments API to v2.13.4', 'tom', day(0), 'In progress', 'mitigation'],
          ['Drain payment retry queue once error rate is below 1%', 'aisha', day(0), 'Open', 'mitigation'],
          ['Notify affected merchants via status page and email', 'hana', day(0), 'Open', 'mitigation'],
          ['Add connection-pool saturation alert for Payments API', 'hana', day(7), 'Open', 'followup'],
          ['Add a canary stage to the Payments API release pipeline', 'tom', day(14), 'Open', 'followup']
        ]
      }),
      mkInc({
        num: 1043, title: 'Search latency above 4 seconds for many queries', systemId: 'search', severity: 'SEV2', status: 'Investigating',
        startedAgo: 18, customerImpact: 'Search is slow or timing out for roughly 40% of queries. Browsing and checkout are unaffected.',
        skills: ['elastic', 'java'], responders: ['julia', 'sofia', 'ahmed'], commander: 'sofia', tech: 'julia',
        timeline: [
          [0, 'created', 'Incident declared: Search latency above 4 seconds for many queries', 'Julia Novak'],
          [1, 'responder', 'Sofia Rossi joined the incident', 'Julia Novak'],
          [2, 'role', 'Sofia Rossi assigned as Incident Commander', 'Julia Novak'],
          [3, 'role', 'Julia Novak assigned as Tech Lead', 'Sofia Rossi'],
          [4, 'responder', 'Ahmed Hassan joined the incident', 'Sofia Rossi'],
          [6, 'hypothesis', 'Hypothesis: the nightly reindex job started early and is saturating shard nodes', 'Julia Novak'],
          [9, 'note', 'Heap usage on search-data-3 is at 92% with GC pauses over 2 seconds', 'Julia Novak'],
          [11, 'ruledout', 'Ruled out: Kafka consumer lag is within the normal range', 'Ahmed Hassan']
        ],
        updates: [[2, 'external', 'Investigating', 'Some users may experience slow search results. We are investigating.', 'Sofia Rossi']],
        actions: [
          ['Pause the reindex job and re-check latency', 'julia', day(0), 'Open', 'mitigation'],
          ['Scale search data nodes from 6 to 9', 'ahmed', day(0), 'Open', 'mitigation']
        ]
      }),
      mkInc({
        num: 1044, title: 'Push notifications delayed by 10 to 20 minutes', systemId: 'notify', severity: 'SEV3', status: 'Monitoring',
        startedAgo: 190, customerImpact: 'Push and email notifications arrive 10 to 20 minutes late. No data loss.',
        skills: ['node', 'kafka'], responders: ['noah', 'diego', 'zara'], commander: 'diego', tech: 'noah',
        timeline: [
          [0, 'created', 'Incident declared: Push notifications delayed by 10 to 20 minutes', 'Noah Williams'],
          [2, 'responder', 'Diego Alvarez joined the incident', 'Noah Williams'],
          [3, 'role', 'Diego Alvarez assigned as Incident Commander', 'Noah Williams'],
          [4, 'role', 'Noah Williams assigned as Tech Lead', 'Diego Alvarez'],
          [20, 'hypothesis', 'Hypothesis: the consumer group is rebalancing repeatedly after a node restart', 'Noah Williams'],
          [45, 'confirmed', 'Confirmed cause: consumer session timeout is too low, causing a rebalance loop', 'Noah Williams'],
          [55, 'status', 'Status changed: Investigating → Identified', 'Diego Alvarez'],
          [70, 'status', 'Status changed: Identified → Mitigating', 'Diego Alvarez'],
          [130, 'status', 'Status changed: Mitigating → Monitoring', 'Diego Alvarez'],
          [150, 'note', 'Queue depth is back to normal. Monitoring for recurrence.', 'Zara Ali']
        ],
        updates: [
          [55, 'external', 'Identified', 'The cause of the notification delay has been identified and a fix is being applied.', 'Noah Williams'],
          [150, 'internal', 'Monitoring', 'Fix applied and queue depth is back to normal. Monitoring for two hours before resolving.', 'Diego Alvarez']
        ],
        actions: [
          ['Increase consumer session timeout to 30 seconds', 'noah', day(0), 'Done', 'mitigation'],
          ['Add an alert for consumer group rebalance rate', 'zara', day(5), 'Open', 'followup'],
          ['Assign a primary on-call for Notification Service', 'diego', day(3), 'Open', 'followup']
        ]
      }),
      mkInc({
        num: 1038, title: 'Users unable to log in after Auth Service deploy', systemId: 'auth', severity: 'SEV2', status: 'Resolved',
        startedAgo: 26 * 60, durationMin: 85, customerImpact: 'About 18% of login attempts failed for 85 minutes.',
        skills: ['oauth', 'redis'], responders: ['maria', 'chen', 'ibrahim', 'kenji'], commander: 'chen', comms: 'maria', tech: 'ibrahim',
        timeline: [
          [0, 'created', 'Incident declared: Users unable to log in after Auth Service deploy', 'Maria Lopez'],
          [2, 'role', 'Chen Wei assigned as Incident Commander', 'Maria Lopez'],
          [4, 'role', 'Ibrahim Yusuf assigned as Tech Lead', 'Chen Wei'],
          [6, 'hypothesis', 'Hypothesis: the token refresh endpoint is failing validation after a schema change', 'Ibrahim Yusuf'],
          [20, 'confirmed', 'Confirmed cause: a new refresh-token claim made older tokens invalid', 'Ibrahim Yusuf'],
          [25, 'status', 'Status changed: Investigating → Identified', 'Chen Wei'],
          [40, 'status', 'Status changed: Identified → Mitigating', 'Chen Wei'],
          [55, 'note', 'Rollback complete. Login success rate recovering (96%).', 'Kenji Watanabe'],
          [60, 'status', 'Status changed: Mitigating → Monitoring', 'Chen Wei'],
          [85, 'status', 'Status changed: Monitoring → Resolved', 'Chen Wei']
        ],
        updates: [
          [5, 'external', 'Investigating', 'Some users are unable to log in. We are investigating.', 'Maria Lopez'],
          [25, 'external', 'Identified', 'We identified the cause of the login failures and are rolling back.', 'Maria Lopez'],
          [85, 'external', 'Resolved', 'Login has fully recovered. We apologise for the disruption.', 'Maria Lopez']
        ],
        actions: [
          ['Roll back Auth Service to the previous release', 'kenji', day(-1), 'Done', 'mitigation'],
          ['Add contract tests for token refresh', 'ibrahim', day(-3), 'Open', 'followup'],
          ['Document backwards-compatibility rules for token claims', 'chen', day(-1), 'Done', 'followup']
        ],
        postmortem: {
          status: 'published',
          summary: 'A change to refresh-token claims in the Auth Service release invalidated older tokens, so roughly 18% of login attempts failed for 85 minutes.',
          impact: 'About 18% of login attempts failed. Checkout and Web Frontend were affected through their dependency on Auth.',
          rootCause: 'The new refresh-token claim was not backwards compatible with tokens issued before the deploy.',
          contributing: 'No contract test covered old token formats. The change was released to 100% of traffic at once.',
          wentWell: 'Fast detection by on-call security engineer. Clear roles within 5 minutes. Rollback was rehearsed and took 15 minutes.',
          wentBadly: 'Customer update cadence slipped once. The release had no canary stage.',
          lessons: 'Add token-format contract tests and a canary stage for Auth releases.'
        }
      }),
      mkInc({
        num: 1031, title: 'API Gateway returning 5xx for most requests', systemId: 'gateway', severity: 'SEV1', status: 'Resolved',
        startedAgo: 6 * 1440 + 120, durationMin: 130, escalationLevel: 1, customerImpact: 'Most API traffic failed for 130 minutes.',
        skills: ['k8s', 'network', 'obs'], responders: ['olivia', 'marcus', 'sam', 'raj', 'dana'], commander: 'marcus', comms: 'dana', tech: 'olivia',
        timeline: [
          [0, 'created', 'Incident declared: API Gateway returning 5xx for most requests', 'Olivia Brown'],
          [3, 'role', 'Marcus Reed assigned as Incident Commander', 'Olivia Brown'],
          [10, 'escalation', 'Escalated to Network Engineer Sam Okoye (Secondary on-call)', 'Marcus Reed'],
          [25, 'confirmed', 'Confirmed cause: expired TLS certificate on the gateway ingress', 'Sam Okoye'],
          [40, 'status', 'Status changed: Investigating → Identified', 'Marcus Reed'],
          [90, 'status', 'Status changed: Identified → Mitigating', 'Marcus Reed'],
          [110, 'status', 'Status changed: Mitigating → Monitoring', 'Marcus Reed'],
          [130, 'status', 'Status changed: Monitoring → Resolved', 'Marcus Reed']
        ],
        updates: [
          [5, 'external', 'Investigating', 'We are seeing elevated errors across our API. Investigating.', 'Dana Whitfield'],
          [130, 'external', 'Resolved', 'API traffic has fully recovered. A post-incident review will follow.', 'Dana Whitfield']
        ],
        actions: [['Automate certificate renewal and expiry alerts', 'olivia', day(-2), 'In progress', 'followup']],
        postmortem: {
          status: 'draft', summary: 'An expired TLS certificate on the gateway ingress caused most API requests to fail for 130 minutes.',
          impact: '', rootCause: 'Certificate renewal was manual and the expiry reminder was sent to a retired mailbox.',
          contributing: '', wentWell: '', wentBadly: '', lessons: ''
        }
      }),
      mkInc({
        num: 1027, title: 'Data pipeline backlog delaying daily reports', systemId: 'pipeline', severity: 'SEV3', status: 'Resolved',
        startedAgo: 12 * 1440, durationMin: 210, customerImpact: 'Internal dashboards were up to 4 hours stale.',
        skills: ['python', 'airflow'], responders: ['victor', 'ahmed'], commander: 'victor', tech: 'ahmed',
        timeline: [
          [0, 'created', 'Incident declared: Data pipeline backlog delaying daily reports', 'Victor Ortiz'],
          [5, 'role', 'Victor Ortiz assigned as Incident Commander', 'Victor Ortiz'],
          [60, 'confirmed', 'Confirmed cause: a stuck Airflow worker held the scheduler queue', 'Ahmed Hassan'],
          [210, 'status', 'Status changed: Monitoring → Resolved', 'Victor Ortiz']
        ],
        updates: [], actions: [['Add worker health check to the Airflow deployment', 'ahmed', day(-8), 'Done', 'followup']]
      })
    ];

    return {
      meta: { version: 1, currentUserId: 'dana', nextNumber: 1045 },
      teams: teams, employees: people, systems: systems, skills: skills, assignments: assignments,
      incidents: incidents, removedNames: {}
    };
  };
})(window.IH = window.IH || {});
