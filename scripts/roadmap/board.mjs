#!/usr/bin/env node
/**
 * The "Nokaru roadmap" board (GitHub Projects v2): set it up once, then put issues on it.
 *
 *   node scripts/roadmap/board.mjs init
 *       Finds the owner's project titled "Nokaru roadmap", or creates it linked to the repository,
 *       makes it public, adds the fields below that are missing (and Status's missing options),
 *       adds the views that are missing by name, and writes board.config.json beside this file.
 *       Safe to run again: nothing that exists is created twice.
 *   node scripts/roadmap/board.mjs add <issue#> [--status S] [--horizon H] [--size S]
 *       [--priority P] [--area A] [--release TEXT]
 *       Adds the issue (or PR) to the board and sets the given fields. Every option is checked
 *       against board.config.json before anything is written.
 *
 * Fields: Status (Triage, Ready, In progress, In review, Done), Horizon (Now, Next, Later,
 * Someday), Area (the issue forms' seven areas), Size (S, M, L), Priority (P1, P2, P3), Release
 * (text). The API can't set a view's grouping or filter, or the built-in workflows: those are
 * steps in the web UI (listed in the PR that added this script).
 *
 * Every write goes through scripts/gh-safe.sh, in the lane GH_SAFE_LANE names: normal (the default)
 * or bulk, which needs GH_SAFE_RUN=<run name> like gh-safe itself. Use bulk for many adds at once (a
 * migration): each add is one write plus one per field. Reads call gh directly.
 * NOKARU_REPO overrides the repository (default derrickmehaffy/nokaru).
 * Tested by scripts/roadmap/board.test.mjs.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TITLE = 'Nokaru roadmap';
export const AREAS = ['Android app', 'Server', 'Website', 'Claude connector (MCP)', 'Shared code', 'CI and releases', 'Not sure'];
/** Single-select fields, in order, with their options and colours. */
export const SELECT_FIELDS = {
  Status: [['Triage', 'GRAY'], ['Ready', 'BLUE'], ['In progress', 'YELLOW'], ['In review', 'PURPLE'], ['Done', 'GREEN']],
  Horizon: [['Now', 'RED'], ['Next', 'ORANGE'], ['Later', 'YELLOW'], ['Someday', 'GRAY']],
  Area: AREAS.map((a) => [a, 'BLUE']),
  Size: [['S', 'GREEN'], ['M', 'YELLOW'], ['L', 'ORANGE']],
  Priority: [['P1', 'RED'], ['P2', 'ORANGE'], ['P3', 'GRAY']],
};
export const TEXT_FIELDS = ['Release'];
export const VIEWS = [
  ['Roadmap by horizon', 'BOARD_LAYOUT'],
  ['Current release', 'TABLE_LAYOUT'],
  ['Bugs', 'TABLE_LAYOUT'],
  ['Research', 'TABLE_LAYOUT'],
  ['By area', 'TABLE_LAYOUT'],
];
/** `add` flags → field names. */
export const FLAGS = { '--status': 'Status', '--horizon': 'Horizon', '--size': 'Size', '--priority': 'Priority', '--area': 'Area', '--release': 'Release' };

const PROJECT_FIELDS = `fields(first: 50) { nodes {
  ... on ProjectV2FieldCommon { id name dataType }
  ... on ProjectV2SingleSelectField { options { id name } }
} }`;
const PROJECT = `id number title public url ${PROJECT_FIELDS} views(first: 50) { nodes { id name } }`;

const Q_OWNER = `query($login: String!, $owner: String!, $name: String!) {
  user(login: $login) { id projectsV2(first: 100) { nodes { ${PROJECT} } } }
  repository(owner: $owner, name: $name) { id }
}`;
const M_CREATE = `mutation($ownerId: ID!, $title: String!, $repositoryId: ID!) {
  createProjectV2(input: { ownerId: $ownerId, title: $title, repositoryId: $repositoryId }) { projectV2 { ${PROJECT} } }
}`;
const M_LINK = `mutation($projectId: ID!, $repositoryId: ID!) {
  linkProjectV2ToRepository(input: { projectId: $projectId, repositoryId: $repositoryId }) { repository { id } }
}`;
const M_PUBLIC = `mutation($projectId: ID!) { updateProjectV2(input: { projectId: $projectId, public: true }) { projectV2 { id public } } }`;
const M_SELECT = `mutation($projectId: ID!, $name: String!, $options: [ProjectV2SingleSelectFieldOptionInput!]!) {
  createProjectV2Field(input: { projectId: $projectId, dataType: SINGLE_SELECT, name: $name, singleSelectOptions: $options }) { projectV2Field { ... on ProjectV2SingleSelectField { id name options { id name } } } }
}`;
const M_TEXT = `mutation($projectId: ID!, $name: String!) {
  createProjectV2Field(input: { projectId: $projectId, dataType: TEXT, name: $name }) { projectV2Field { ... on ProjectV2Field { id name } } }
}`;
const M_OPTIONS = `mutation($fieldId: ID!, $options: [ProjectV2SingleSelectFieldOptionInput!]!) {
  updateProjectV2Field(input: { fieldId: $fieldId, singleSelectOptions: $options }) { projectV2Field { ... on ProjectV2SingleSelectField { id name options { id name } } } }
}`;
const M_VIEW = `mutation($projectId: ID!, $name: String!, $layout: ProjectV2ViewLayout!) {
  createProjectV2View(input: { projectId: $projectId, name: $name, layout: $layout }) { projectV2View { id name } }
}`;
const Q_LINKED = `query($id: ID!, $owner: String!, $name: String!) {
  node(id: $id) { ... on ProjectV2 { repositories(first: 50) { nodes { nameWithOwner } } } }
  repository(owner: $owner, name: $name) { nameWithOwner }
}`;
const Q_ISSUE = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { issueOrPullRequest(number: $number) { ... on Issue { id } ... on PullRequest { id } } }
}`;
const M_ADD = `mutation($projectId: ID!, $contentId: ID!) {
  addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) { item { id } }
}`;
const M_SET = `mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $value: ProjectV2FieldValue!) {
  updateProjectV2ItemFieldValue(input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: $value }) { projectV2Item { id } }
}`;

const option = ([name, color]) => ({ name, color, description: '' });

/**
 * The options to send so a field has every wanted option, or null when it already has them all.
 * Matching ignores case ("In Progress" is "In progress"), and a match keeps its id, so items keep
 * their values and the built-in workflows keep working. Wanted options come first, in order.
 * Options that aren't wanted (a new project's "Todo") are dropped from a project made in this run,
 * and kept on one that already existed. Pure.
 */
export function planOptions(current, wanted, { keepExtras }) {
  const byName = new Map(current.map((o) => [o.name.toLowerCase(), o]));
  const exact = wanted.every(([n]) => current.some((o) => o.name === n));
  const extras = current.filter((o) => !wanted.some(([n]) => n.toLowerCase() === o.name.toLowerCase()));
  if (exact && (keepExtras || extras.length === 0)) return null;
  const out = wanted.map(([name, color]) => {
    const match = byName.get(name.toLowerCase());
    return match ? { id: match.id, name, color, description: '' } : option([name, color]);
  });
  if (keepExtras) for (const o of extras) out.push({ id: o.id, name: o.name, color: 'GRAY', description: '' });
  return out;
}

/**
 * Sets the board up. `gql.read(query, vars)` and `gql.write(query, vars)` answer the `data`
 * object. Answers the config to save.
 */
export async function init({ gql, login, repo }) {
  const [owner, name] = repo.split('/');
  const top = await gql.read(Q_OWNER, { login, owner, name });
  const repositoryId = top.repository.id;
  const found = top.user.projectsV2.nodes.filter((p) => p.title === TITLE);
  if (found.length > 1) throw new Error(`${found.length} projects are titled "${TITLE}": keep one, then run init again.`);
  let project = found[0];
  const created = !project;
  if (created) {
    project = (await gql.write(M_CREATE, { ownerId: top.user.id, title: TITLE, repositoryId })).createProjectV2.projectV2;
  } else {
    const linked = await gql.read(Q_LINKED, { id: project.id, owner, name });
    if (!linked.node.repositories.nodes.some((r) => r.nameWithOwner === linked.repository.nameWithOwner)) {
      await gql.write(M_LINK, { projectId: project.id, repositoryId });
    }
  }
  if (!project.public) await gql.write(M_PUBLIC, { projectId: project.id });

  const fields = {};
  const existing = new Map(project.fields.nodes.filter((f) => f?.name).map((f) => [f.name, f]));
  for (const [fieldName, options] of Object.entries(SELECT_FIELDS)) {
    let f = existing.get(fieldName);
    if (f && f.dataType !== 'SINGLE_SELECT') throw new Error(`The board's ${fieldName} field isn't a single select: fix it in the web UI.`);
    if (!f) {
      f = (await gql.write(M_SELECT, { projectId: project.id, name: fieldName, options: options.map(option) })).createProjectV2Field.projectV2Field;
    } else {
      const wanted = planOptions(f.options, options, { keepExtras: !created });
      if (wanted) f = (await gql.write(M_OPTIONS, { fieldId: f.id, options: wanted })).updateProjectV2Field.projectV2Field;
    }
    fields[fieldName] = { id: f.id, options: Object.fromEntries(f.options.map((o) => [o.name, o.id])) };
  }
  for (const fieldName of TEXT_FIELDS) {
    let f = existing.get(fieldName);
    if (f && f.dataType !== 'TEXT') throw new Error(`The board's ${fieldName} field isn't text: fix it in the web UI.`);
    if (!f) f = (await gql.write(M_TEXT, { projectId: project.id, name: fieldName })).createProjectV2Field.projectV2Field;
    fields[fieldName] = { id: f.id };
  }
  const views = new Set(project.views.nodes.map((v) => v.name));
  for (const [viewName, layout] of VIEWS) {
    if (!views.has(viewName)) await gql.write(M_VIEW, { projectId: project.id, name: viewName, layout });
  }
  return { owner: login, repo, number: project.number, projectId: project.id, url: project.url, fields };
}

/** Reads `add`'s arguments and checks every value against the config. Throws before any write. */
export function parseAdd(argv, config) {
  const [issue, ...rest] = argv;
  if (!/^[1-9]\d*$/.test(issue ?? '')) throw new Error('Usage: board.mjs add <issue#> [--status S] [--horizon H] [--size S] [--priority P] [--area A] [--release TEXT]');
  const values = [];
  for (let i = 0; i < rest.length; i += 2) {
    const fieldName = FLAGS[rest[i]];
    if (!fieldName) throw new Error(`Unknown option ${rest[i]}. Use: ${Object.keys(FLAGS).join(', ')}.`);
    const value = rest[i + 1];
    if (value === undefined || value === '') throw new Error(`${rest[i]} needs a value.`);
    if (values.some((v) => v.field === fieldName)) throw new Error(`${rest[i]} is given twice.`);
    const field = config.fields?.[fieldName];
    if (!field) throw new Error(`board.config.json has no ${fieldName} field: run init.`);
    if (field.options) {
      const id = field.options[value];
      if (!id) throw new Error(`"${value}" isn't a ${fieldName} option. Use one of: ${Object.keys(field.options).join(', ')}.`);
      values.push({ field: fieldName, fieldId: field.id, value: { singleSelectOptionId: id } });
    } else {
      if (value.length > 100 || /[\r\n]/.test(value)) throw new Error(`${rest[i]} must be one line of at most 100 characters.`);
      values.push({ field: fieldName, fieldId: field.id, value: { text: value } });
    }
  }
  return { issue: Number(issue), values };
}

/** Adds the issue to the board and sets the values: one add, then one write per field. */
export async function add({ gql, config, issue, values }) {
  const [owner, name] = config.repo.split('/');
  const found = await gql.read(Q_ISSUE, { owner, name, number: issue });
  const contentId = found.repository?.issueOrPullRequest?.id;
  if (!contentId) throw new Error(`#${issue} isn't an issue or PR in ${config.repo}.`);
  const itemId = (await gql.write(M_ADD, { projectId: config.projectId, contentId })).addProjectV2ItemById.item.id;
  for (const v of values) await gql.write(M_SET, { projectId: config.projectId, itemId, fieldId: v.fieldId, value: v.value });
  return itemId;
}

// ── The real GraphQL runner: reads with gh, writes through gh-safe ──

/** The gh-safe lane for writes, from GH_SAFE_LANE: normal (default) or bulk (needs GH_SAFE_RUN). */
export function laneFor(env) {
  const lane = env.GH_SAFE_LANE || 'normal';
  if (lane !== 'normal' && lane !== 'bulk') throw new Error(`GH_SAFE_LANE must be normal or bulk, not "${lane}".`);
  if (lane === 'bulk' && !env.GH_SAFE_RUN) throw new Error('GH_SAFE_LANE=bulk needs GH_SAFE_RUN=<run name>, which counts the run\'s writes.');
  return lane;
}

/** The command a write runs: gh-safe in `lane`. */
export const writeCommand = (lane) => [join(HERE, '..', 'gh-safe.sh'), '--lane', lane, '--'];

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG = join(HERE, 'board.config.json');

function realGql(lane) {
  const call = (cmd, query, variables) => {
    // Variables can hold arrays of objects, which -f can't express: send the whole body as a file
    const dir = mkdtempSync(join(tmpdir(), 'nokaru-board-'));
    const body = join(dir, 'body.json');
    try {
      writeFileSync(body, JSON.stringify({ query, variables }));
      const r = spawnSync(cmd[0], [...cmd.slice(1), 'api', 'graphql', '--input', body], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
      if (r.status !== 0) throw new Error(`GraphQL call failed (exit ${r.status}).`);
      const out = JSON.parse(r.stdout);
      if (out.errors?.length) throw new Error(`GraphQL: ${out.errors.map((e) => e.message).join('; ')}`);
      return out.data;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  return {
    read: async (q, v) => call(['gh'], q, v),
    write: async (q, v) => call(writeCommand(lane), q, v),
  };
}

async function main(argv) {
  const repo = process.env.NOKARU_REPO ?? 'derrickmehaffy/nokaru';
  // Checked before anything is read or written
  const gql = realGql(laneFor(process.env));
  if (argv[0] === 'init') {
    const login = repo.split('/')[0];
    const config = await init({ gql, login, repo });
    writeFileSync(CONFIG, `${JSON.stringify(config, null, 2)}\n`);
    console.log(`Board ready: ${config.url} (project ${config.number}). Wrote ${CONFIG}.`);
    return 0;
  }
  if (argv[0] === 'add') {
    const config = JSON.parse(readFileSync(CONFIG, 'utf8'));
    const { issue, values } = parseAdd(argv.slice(1), config);
    await add({ gql, config, issue, values });
    console.log(`#${issue} is on the board${values.length ? `: ${values.map((v) => `${v.field}=${v.value.text ?? Object.entries(config.fields[v.field].options).find(([, id]) => id === v.value.singleSelectOptionId)[0]}`).join(', ')}` : ''}.`);
    return 0;
  }
  throw new Error('Usage: board.mjs init | add <issue#> [--status S] [--horizon H] [--size S] [--priority P] [--area A] [--release TEXT]');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(`board: ${e.message}`);
    process.exit(2);
  });
}
