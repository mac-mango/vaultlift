import JSZip from 'jszip';

const MOBILE_WIREFRAME_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAABbUlEQVR42u3dPw7BUBzA8R5CSFxB4ih2p7BZzCbXcQKJA9jcwGhgEAsS0YFBKM17v/dpvmuH10+a9vVvtd2sFbjKJigC+Hw6KliAAQuwAAuwAAuwAAMW4Od63U6ClTkKwIC/BV6NB4nUBHg4GSUSYMCAAQMGDBgwYMCAAQMGDBgwYMCAAQN+3TSXZJYmwLmPAjBgwIABAwYMGHC+wIf9ruX+AfzdJK1efTntfxpgwIABAwYMGDBgwIABAwYMGDBgwIABAwYMGDDgNIBvEoCDAz8ZAw51q7z2AJw98FsSwMGB78aA7cGAH0v7H653DAbsLLowYI/NRgb2XDRgwIABAwacLnCO98QAAwYMuJDXRwEDBgwYMOD8gBfz2c8DDNiFDsCAAQMuBfjfF2QAAzZNAgwYMGDAgAHHAzZNCvj/YMCAAQMGDBgwYMCAAQMGDBgw4DDAuY8CMGBFCTBgARZgARZgARZgwIoJrKgBDt4VRf+kJRFMElQAAAAASUVORK5CYII=';

const SYSTEM_TOPOLOGY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAAB2klEQVR42u3csU0DMRiA0QyBQGIFJEahzxR0NNRUrMMESAxAlw0oKRgALKU5Kdg5y/bFvnvoKyh+oSgvd0Rx7N3h80Mrbucp2ATwz/eXVhZgwAIswAKs5YFz1c33Nu8KdosWYAEWYAEWYAFeqpvrq6YBBgy4PfDb0231AAMGDFiABRhwz8DWU0vmT4HDfBZkbD4GbD3YFazawL8NfgADBgxYVT5VBjzAx/qAAQNuD3z/+FC9xFN5dtkOMOD+gHtYxAYMGHAZ8Pv+rnqAAQMGDBgw4NT6Yho4zGehTufnPOjYqzAGHOazOE/n08BhPgs4zGdBxuYbrge7gt2iLwa88FM5E3iwL74D3gTwZW87owAPufkMMGDAgAEDLgQuOXwXcEPgWt+dAAwYMGDA3mQBBgwYMGDATYBj68G565dz5svXg6d/+fXlORTmj78kSj/+8vXgacf5+aXnG64H938Fn3X9F9hqEmDAgAFv5E0WYMCAAQMGvJXNZ4ABA3aeTW1gO/wBA+7yHwdgp+wAdhAaYMCL7g92XnTuedGD7Q+Ww0gFGDBgwIABAwYMGLAAC7APOC34Awas1rsLBViA1e3+YOvBY827gt2iBViABViABViAAWudwFprgFfeH/t70hndLdnfAAAAAElFTkSuQmCC';

const HOME_UUID = 'a0000000000000000000000000000001';
const PROJECTS_DB_UUID = 'b0000000000000000000000000000001';
const TASKS_DB_UUID = 'c0000000000000000000000000000001';
const HANDBOOK_UUID = 'd0000000000000000000000000000001';

const DEPLOY_FREEZE_SYNCED_BLOCK = [
  'Deployment Freeze Policy: No non-critical production deploys occur between Thursday 16:00 UTC and Monday 13:00 UTC.',
  'Emergency security patches require approval from the on-call incident lead and VP of Engineering in the #release-war-room channel before rollout.',
].join('\n');

function decodeBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function csvRow(cells: string[]): string {
  return cells.map(escapeCsvCell).join(',');
}

function notionRelation(title: string, uuid: string): string {
  const slug = title.replace(/\s+/g, '-');
  return `${title} (https://www.notion.so/${slug}-${uuid})`;
}

interface ProjectSeed {
  title: string;
  uuid: string;
  status: string;
  priority: string;
  budget: string;
  launchDate: string;
  active: 'Yes' | 'No';
  tags: string;
  ownerEmail: string;
  relatedTasks: Array<{ title: string; uuid: string }>;
  body: string;
}

interface TaskSeed {
  title: string;
  uuid: string;
  status: string;
  estimate: string;
  dueDate: string;
  done: 'Yes' | 'No';
  project: { title: string; uuid: string };
  labels: string;
  omitMarkdown?: boolean;
  body: string;
}

const PROJECTS: ProjectSeed[] = [
  {
    title: 'Q1 Mobile Refresh',
    uuid: 'b1000000000000000000000000000001',
    status: 'In Progress',
    priority: 'High',
    budget: '$45,000',
    launchDate: 'March 15, 2027',
    active: 'Yes',
    tags: 'Mobile, Growth',
    ownerEmail: 'maya.lin@acmeproduct.io',
    relatedTasks: [
      { title: 'Redesign Navigation Shell', uuid: 'c1000000000000000000000000000001' },
      { title: 'Audit Gesture Latency', uuid: 'c2000000000000000000000000000002' },
    ],
    body: [
      'Unify iOS and Android bottom-tab navigation, streamline onboarding permissions, and trim cold-start time below 1.2s on mid-tier hardware.',
      '',
      '![Navigation wireframe](Q1%20Mobile%20Refresh%20b1000000000000000000000000000001/Untitled.png)',
      '',
      '<aside>',
      '💡 User testing showed a 22% faster task completion rate when billing and settings stayed consolidated under the account drawer.',
      '</aside>',
      '',
      'Depends on updated palette tokens from [Design System Audit](Design%20System%20Audit%20b3000000000000000000000000000003.md).',
      '',
      '<details><summary>Beta rollout criteria</summary>',
      '- Crash-free session rate >= 99.6% over 7 consecutive days',
      '- P95 tab-transition latency <= 120ms on reference Android device',
      '- Push opt-in regression below 1.5% compared to v4.8 baseline',
      '</details>',
    ].join('\n'),
  },
  {
    title: 'Billing v2 Migration',
    uuid: 'b2000000000000000000000000000002',
    status: 'In Review',
    priority: 'High',
    budget: '$120,000',
    launchDate: 'January 30, 2027',
    active: 'Yes',
    tags: 'Backend, Billing',
    ownerEmail: 'devon.patel@acmeproduct.io',
    relatedTasks: [
      { title: 'Migrate Stripe Webhooks', uuid: 'c3000000000000000000000000000003' },
      { title: 'Verify Webhook Retries', uuid: 'c8000000000000000000000000000008' },
    ],
    body: [
      'Transition enterprise seat-based subscriptions to usage-aware metering with idempotent invoice webhooks and dual-write reconciliation.',
      '',
      '<aside>',
      '⚠️ Cutover requires freezing plan-upgrade mutations for 10 minutes while final ledger checksums are compared across regions.',
      '</aside>',
      '',
      'Follow the verification checklist in [Release Checklist](../Team%20Handbook%20d0000000000000000000000000000001/Release%20Checklist%20d2000000000000000000000000000002.md) before flipping the production traffic flag.',
      '',
      '<details><summary>Rollback triggers</summary>',
      'Revert immediately if webhook dead-letter depth exceeds 25 events in 5 minutes or invoice parity drifts beyond $0.01 per cohort.',
      '</details>',
    ].join('\n'),
  },
  {
    title: 'Design System Audit',
    uuid: 'b3000000000000000000000000000003',
    status: 'Planned',
    priority: 'Medium',
    budget: '$18,500',
    launchDate: 'February 12, 2027',
    active: 'Yes',
    tags: 'Design, Core',
    ownerEmail: 'sofia.reyes@acmeproduct.io',
    relatedTasks: [
      { title: 'Tokenize Surface Palette', uuid: 'c4000000000000000000000000000004' },
    ],
    body: [
      'Catalog duplicate spacing, border, and surface tokens across web and mobile repositories and consolidate onto a single accessible baseline.',
      '',
      '<aside>',
      '📌 Every interactive control must sustain WCAG AA contrast across light archival surfaces and high-contrast modes.',
      '</aside>',
      '',
      'Outputs unblock [Q1 Mobile Refresh](Q1%20Mobile%20Refresh%20b1000000000000000000000000000001.md) and [Customer Onboarding Revamp](Customer%20Onboarding%20Revamp%20b5000000000000000000000000000005.md).',
    ].join('\n'),
  },
  {
    title: 'API Rate Limiter',
    uuid: 'b4000000000000000000000000000004',
    status: 'Done',
    priority: 'High',
    budget: '$64,000',
    launchDate: 'December 10, 2026',
    active: 'No',
    tags: 'Infra, Security',
    ownerEmail: 'liam.okonkwo@acmeproduct.io',
    relatedTasks: [
      { title: 'Benchmark Redis Lua Script', uuid: 'c5000000000000000000000000000005' },
      { title: 'Document 429 Retry Headers', uuid: 'c6000000000000000000000000000006' },
    ],
    body: [
      'Shipped sliding-window rate limiting at the API gateway using atomic Redis Lua evaluation with per-tenant burst allowances.',
      '',
      '<aside>',
      '✅ Production rollout completed cleanly with 0.4ms median gateway overhead and zero false-positive enterprise lockouts.',
      '</aside>',
      '',
      'Operational escalation notes live in [On-Call Runbook](../Team%20Handbook%20d0000000000000000000000000000001/On-Call%20Runbook%20d3000000000000000000000000000003.md).',
    ].join('\n'),
  },
  {
    title: 'Customer Onboarding Revamp',
    uuid: 'b5000000000000000000000000000005',
    status: 'Planned',
    priority: 'Low',
    budget: '$32,000',
    launchDate: 'April 2, 2027',
    active: 'Yes',
    tags: 'Product, Growth',
    ownerEmail: 'hannah.cho@acmeproduct.io',
    relatedTasks: [
      { title: 'Instrument Activation Funnel', uuid: 'c7000000000000000000000000000007' },
    ],
    body: [
      'Replace the 6-step setup wizard with guided workspace templates so new teams invite collaborators and ship their first board in under 3 minutes.',
      '',
      '<aside>',
      '💡 Cohort interviews flagged empty-state paralysis as the single biggest drop-off point before day-one activation.',
      '</aside>',
      '',
      '<details><summary>Experiment hypotheses</summary>',
      '1. Pre-seeded starter templates increase day-7 retention by 8-12%.',
      '2. Deferring SSO configuration until workspace settings reduces setup abandonment.',
      '</details>',
    ].join('\n'),
  },
];

const TASKS: TaskSeed[] = [
  {
    title: 'Redesign Navigation Shell',
    uuid: 'c1000000000000000000000000000001',
    status: 'In Progress',
    estimate: '8',
    dueDate: 'January 18, 2027',
    done: 'No',
    project: { title: 'Q1 Mobile Refresh', uuid: 'b1000000000000000000000000000001' },
    labels: 'UI, iOS',
    body: 'Rebuild the root tab bar and gesture-driven drawer transitions while preserving deep-link state restoration.',
  },
  {
    title: 'Audit Gesture Latency',
    uuid: 'c2000000000000000000000000000002',
    status: 'Planned',
    estimate: '5',
    dueDate: 'February 4, 2027',
    done: 'No',
    project: { title: 'Q1 Mobile Refresh', uuid: 'b1000000000000000000000000000001' },
    labels: 'Performance, Android',
    body: 'Capture frame-timing traces for swipe-back navigation and bottom-sheet drags on Pixel 6a and Galaxy A54 hardware.',
  },
  {
    title: 'Migrate Stripe Webhooks',
    uuid: 'c3000000000000000000000000000003',
    status: 'In Review',
    estimate: '13',
    dueDate: 'January 12, 2027',
    done: 'No',
    project: { title: 'Billing v2 Migration', uuid: 'b2000000000000000000000000000002' },
    labels: 'Billing, API',
    body: 'Switch invoice.finalized and customer.subscription.updated consumers to signed idempotent handlers backed by PostgreSQL locks.',
  },
  {
    title: 'Tokenize Surface Palette',
    uuid: 'c4000000000000000000000000000004',
    status: 'Done',
    estimate: '3',
    dueDate: 'December 18, 2026',
    done: 'Yes',
    project: { title: 'Design System Audit', uuid: 'b3000000000000000000000000000003' },
    labels: 'Design, Tokens',
    body: 'Published semantic paper, parchment, hairline border, and ink variables across the shared design tokens package.',
  },
  {
    title: 'Benchmark Redis Lua Script',
    uuid: 'c5000000000000000000000000000005',
    status: 'Done',
    estimate: '5',
    dueDate: 'December 4, 2026',
    done: 'Yes',
    project: { title: 'API Rate Limiter', uuid: 'b4000000000000000000000000000004' },
    labels: 'Infra, Performance',
    body: 'Load-tested 45k req/sec across a 3-shard cluster; tail P99 execution stayed under 1.8ms with minimal key contention.',
  },
  {
    title: 'Document 429 Retry Headers',
    uuid: 'c6000000000000000000000000000006',
    status: 'Done',
    estimate: '2',
    dueDate: 'December 9, 2026',
    done: 'Yes',
    project: { title: 'API Rate Limiter', uuid: 'b4000000000000000000000000000004' },
    labels: 'Docs, API',
    body: 'Updated public API documentation with Retry-After semantics, X-RateLimit-Remaining examples, and exponential backoff snippets.',
  },
  {
    title: 'Instrument Activation Funnel',
    uuid: 'c7000000000000000000000000000007',
    status: 'Planned',
    estimate: '5',
    dueDate: 'March 10, 2027',
    done: 'No',
    project: { title: 'Customer Onboarding Revamp', uuid: 'b5000000000000000000000000000005' },
    labels: 'Analytics, Growth',
    body: 'Emit structured events for workspace creation, template selection, first invite sent, and first completed workflow.',
  },
  {
    title: 'Verify Webhook Retries',
    uuid: 'c8000000000000000000000000000008',
    status: 'In Progress',
    estimate: '3',
    dueDate: 'January 22, 2027',
    done: 'No',
    project: { title: 'Billing v2 Migration', uuid: 'b2000000000000000000000000000002' },
    labels: 'Billing, QA',
    omitMarkdown: true,
    body: '',
  },
];

function buildProjectsCsv(rows: ProjectSeed[]): string {
  const header = csvRow([
    'Name',
    'Status',
    'Priority',
    'Budget',
    'Launch Date',
    'Active',
    'Tags',
    'Owner Email',
    'Related Tasks',
  ]);
  const lines = rows.map((p) =>
    csvRow([
      p.title,
      p.status,
      p.priority,
      p.budget,
      p.launchDate,
      p.active,
      p.tags,
      p.ownerEmail,
      p.relatedTasks.map((t) => notionRelation(t.title, t.uuid)).join(', '),
    ]),
  );
  return [header, ...lines].join('\n');
}

function buildTasksCsv(rows: TaskSeed[]): string {
  const header = csvRow(['Task', 'Status', 'Estimate', 'Due Date', 'Done', 'Project', 'Labels']);
  const lines = rows.map((t) =>
    csvRow([
      t.title,
      t.status,
      t.estimate,
      t.dueDate,
      t.done,
      notionRelation(t.project.title, t.project.uuid),
      t.labels,
    ]),
  );
  return [header, ...lines].join('\n');
}

function buildProjectNote(p: ProjectSeed): string {
  const relationsText = p.relatedTasks.map((t) => notionRelation(t.title, t.uuid)).join(', ');
  return [
    `# ${p.title}`,
    '',
    `Status: ${p.status}`,
    `Priority: ${p.priority}`,
    `Budget: ${p.budget}`,
    `Launch Date: ${p.launchDate}`,
    `Active: ${p.active}`,
    `Tags: ${p.tags}`,
    `Owner Email: ${p.ownerEmail}`,
    `Related Tasks: ${relationsText}`,
    '',
    p.body,
    '',
  ].join('\n');
}

function buildTaskNote(t: TaskSeed): string {
  const projectRel = notionRelation(t.project.title, t.project.uuid);
  const projectLink = `../Projects%20${PROJECTS_DB_UUID}/${encodeURIComponent(`${t.project.title} ${t.project.uuid}.md`)}`;
  return [
    `# ${t.title}`,
    '',
    `Status: ${t.status}`,
    `Estimate: ${t.estimate}`,
    `Due Date: ${t.dueDate}`,
    `Done: ${t.done}`,
    `Project: ${projectRel}`,
    `Labels: ${t.labels}`,
    '',
    t.body,
    '',
    `Part of [${t.project.title}](${projectLink}).`,
    '',
  ].join('\n');
}

export async function createSampleNotionZip(): Promise<{ bytes: Uint8Array; filename: string }> {
  const inner = new JSZip();

  const projectsDir = `Projects ${PROJECTS_DB_UUID}`;
  const tasksDir = `Tasks ${TASKS_DB_UUID}`;
  const handbookDir = `Team Handbook ${HANDBOOK_UUID}`;

  // 1. Workspace Home with clean links, callout, toggle, and 1 intentional broken link on line 11
  const workspaceHome = [
    '# Workspace Home',
    '',
    'Welcome to the **Acme Product Workspace** export. Use the links below to navigate active initiatives, sprint tasks, and engineering guides.',
    '',
    '## Quick Navigation',
    '',
    `- [Projects](Projects%20${PROJECTS_DB_UUID}_all.csv) — active Q1/Q2 product initiatives and budgets`,
    `- [Tasks](Tasks%20${TASKS_DB_UUID}_all.csv) — cross-functional engineering backlog`,
    `- [Engineering Onboarding](Team%20Handbook%20${HANDBOOK_UUID}/Engineering%20Onboarding%20d1000000000000000000000000000001.md) — team handbook and architecture notes`,
    `- [Q1 Mobile Refresh](Projects%20${PROJECTS_DB_UUID}/Q1%20Mobile%20Refresh%20b1000000000000000000000000000001.md) — flagship mobile initiative`,
    '- [Archive 2024](Archive%202024%20deadbeefdeadbeefdeadbeefdeadbeef.md) — legacy notes excluded from this export',
    '',
    '<aside>💡 Tip: Review the Projects board every Monday morning to confirm budget allocations and launch readiness.</aside>',
    '',
    '<details><summary>Migration notes</summary>',
    'This nested archive bundles Projects, Tasks, and the Team Handbook into one export. Historical 2024 pages were intentionally excluded.',
    '</details>',
    '',
  ].join('\n');
  inner.file(`Workspace Home ${HOME_UUID}.md`, workspaceHome);

  // 2. Projects database: full _all.csv + partial duplicate .csv + 5 notes + Untitled.png #1
  inner.file(`Projects ${PROJECTS_DB_UUID}_all.csv`, buildProjectsCsv(PROJECTS));
  inner.file(`Projects ${PROJECTS_DB_UUID}.csv`, buildProjectsCsv(PROJECTS.slice(0, 2)));
  for (const project of PROJECTS) {
    inner.file(`${projectsDir}/${project.title} ${project.uuid}.md`, buildProjectNote(project));
  }
  inner.file(
    `${projectsDir}/Q1 Mobile Refresh b1000000000000000000000000000001/Untitled.png`,
    decodeBase64(MOBILE_WIREFRAME_PNG_B64),
  );

  // 3. Tasks database: full _all.csv (8 rows) + 7 notes (intentionally omit Verify Webhook Retries)
  inner.file(`Tasks ${TASKS_DB_UUID}_all.csv`, buildTasksCsv(TASKS));
  for (const task of TASKS) {
    if (task.omitMarkdown) continue;
    inner.file(`${tasksDir}/${task.title} ${task.uuid}.md`, buildTaskNote(task));
  }

  // 4. Team Handbook: 3 notes sharing an identical Synced Block, 2 colliding filenames,
  //    1 deeply nested >195-char path (after UUID stripping), and distinct Untitled.png #2
  inner.file(
    `${handbookDir}/Engineering Onboarding d1000000000000000000000000000001.md`,
    [
      '# Engineering Onboarding',
      '',
      'Welcome to Acme Engineering. Follow this guide during your first week to configure local tooling and review service boundaries.',
      '',
      '![System topology](Engineering%20Onboarding%20d1000000000000000000000000000001/Untitled.png)',
      '',
      '## Release Governance',
      '',
      DEPLOY_FREEZE_SYNCED_BLOCK,
      '',
      'Before shipping your first change, read [Release Checklist](Release%20Checklist%20d2000000000000000000000000000002.md).',
      '',
    ].join('\n'),
  );

  inner.file(
    `${handbookDir}/Engineering Onboarding d1000000000000000000000000000001/Untitled.png`,
    decodeBase64(SYSTEM_TOPOLOGY_PNG_B64),
  );

  inner.file(
    `${handbookDir}/Release Checklist d2000000000000000000000000000002.md`,
    [
      '# Release Checklist',
      '',
      'Run through smoke tests, canary dashboards, and migration checksums prior to promoting any release candidate.',
      '',
      '## Deployment Window',
      '',
      DEPLOY_FREEZE_SYNCED_BLOCK,
      '',
      'If an incident triggers during rollout, follow [On-Call Runbook](On-Call%20Runbook%20d3000000000000000000000000000003.md).',
      '',
    ].join('\n'),
  );

  inner.file(
    `${handbookDir}/On-Call Runbook d3000000000000000000000000000003.md`,
    [
      '# On-Call Runbook',
      '',
      'Primary escalation handbook covering pager rotation handoffs, SEV-1 bridge setup, and customer status updates.',
      '',
      '## Change Freeze Escalation',
      '',
      DEPLOY_FREEZE_SYNCED_BLOCK,
      '',
      'Pair post-incident follow-ups with [Engineering Onboarding](Engineering%20Onboarding%20d1000000000000000000000000000001.md) updates.',
      '',
    ].join('\n'),
  );

  // Colliding filenames (both normalize to "Team Handbook/Weekly Sync.md")
  inner.file(
    `${handbookDir}/Weekly Sync e1000000000000000000000000000001.md`,
    [
      '# Weekly Sync',
      '',
      'Product & Mobile engineering sync agenda for January 2027 milestone readiness.',
      '',
      '- Confirmed gesture trace owners',
      '- Aligned on beta rollout metrics',
      '',
    ].join('\n'),
  );

  inner.file(
    `${handbookDir}/Weekly Sync e2000000000000000000000000000002.md`,
    [
      '# Weekly Sync',
      '',
      'Platform & Billing infrastructure sync agenda covering webhook replay drills.',
      '',
      '- Reviewed Redis cluster saturation margins',
      '- Scheduled dual-write shadow audit',
      '',
    ].join('\n'),
  );

  // Deeply nested path exceeding 195 chars even after UUID stripping (236 chars stripped)
  const deepPath = [
    handbookDir,
    'Quarterly Architecture Reviews and Postmortems for Distributed Platform Services f0000000000000000000000000000001',
    'Implementation Details and Rollout Retrospectives Across Regions f1000000000000000000000000000001',
    'Multi-Region Failover Verification Playbook and Incident Escalation Notes f2000000000000000000000000000001.md',
  ].join('/');
  inner.file(
    deepPath,
    [
      '# Multi-Region Failover Verification Playbook and Incident Escalation Notes',
      '',
      'Documents quarterly active-active DNS failover drills between primary and secondary cloud regions.',
      '',
      '- Verify write-ahead log replication lag stays under 2 seconds.',
      '- Confirm synthetic checkout probes pass across both regions.',
      '',
    ].join('\n'),
  );

  const innerBytes = await inner.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });

  // Outer Notion Export ZIP wrapping nested Export-*.zip plus macOS metadata noise
  const outer = new JSZip();
  outer.file('Export-7f8e9d0c-1a2b-4c3d-8e9f-001122334455.zip', innerBytes);
  outer.file('__MACOSX/._ignore', new Uint8Array([0x00, 0x05, 0x16, 0x07]));
  outer.file('.DS_Store', new Uint8Array([0x00, 0x00, 0x00, 0x01]));

  const bytes = await outer.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return {
    bytes,
    filename: 'Acme-Product-Workspace-Notion-Export.zip',
  };
}
