// Run with: node --test scripts/roadmap-board.test.mjs
// scripts/roadmap/board.mjs against a fake GraphQL runner that keeps a small in-memory board, so
// nothing reaches GitHub. (Kept in scripts/, where CI's repo-hygiene runs `scripts/*.test.mjs`.)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AREAS, SELECT_FIELDS, TEXT_FIELDS, TITLE, VIEWS, add, init, laneFor, parseAdd, planOptions, writeCommand } from './roadmap/board.mjs';

const BOARD = fileURLToPath(new URL('./roadmap/board.mjs', import.meta.url));

const REPO = 'example-owner/example-repo';
let ids = 0;
const id = (p) => `${p}_${++ids}`;

/** A fake GitHub with one user, one repo, and its projects; records every read and write. */
function fakeGithub({ projects = [], issues = { 12: 'I_12' } } = {}) {
  const state = { projects, reads: [], writes: [] };
  const name = (q) => /\b(query|mutation)\b[^{]*?\{\s*(\w+)/.exec(q)?.[2];
  const fieldOut = (f) => ({ id: f.id, name: f.name, dataType: f.dataType, ...(f.options ? { options: f.options } : {}) });
  const projectOut = (p) => ({ id: p.id, number: p.number, title: p.title, public: p.public, url: `https://github.com/users/example-owner/projects/${p.number}`, fields: { nodes: p.fields.map(fieldOut) }, views: { nodes: p.views } });
  const project = (pid) => state.projects.find((p) => p.id === pid);
  const fieldById = (fid) => state.projects.flatMap((p) => p.fields).find((f) => f.id === fid);
  return {
    state,
    gql: {
      async read(q, v) {
        const op = name(q);
        state.reads.push(op);
        if (op === 'user') return { user: { id: 'U_1', projectsV2: { nodes: state.projects.map(projectOut) } }, repository: { id: 'R_1' } };
        if (op === 'node') return { node: { repositories: { nodes: project(v.id).linked ? [{ nameWithOwner: REPO }] : [] } }, repository: { nameWithOwner: REPO } };
        if (op === 'repository') return { repository: { issueOrPullRequest: issues[v.number] ? { id: issues[v.number] } : null } };
        throw new Error(`unexpected read ${op}`);
      },
      async write(q, v) {
        const op = name(q);
        state.writes.push({ op, v });
        switch (op) {
          case 'createProjectV2': {
            const p = { id: id('PVT'), number: state.projects.length + 1, title: v.title, public: false, linked: true, views: [{ id: id('V'), name: 'View 1' }],
              fields: [{ id: id('F'), name: 'Title', dataType: 'TITLE' }, { id: id('F'), name: 'Status', dataType: 'SINGLE_SELECT', options: [{ id: 'o_todo', name: 'Todo' }, { id: 'o_prog', name: 'In Progress' }, { id: 'o_done', name: 'Done' }] }] };
            state.projects.push(p);
            return { createProjectV2: { projectV2: projectOut(p) } };
          }
          case 'linkProjectV2ToRepository': project(v.projectId).linked = true; return { linkProjectV2ToRepository: { repository: { id: 'R_1' } } };
          case 'updateProjectV2': project(v.projectId).public = true; return { updateProjectV2: { projectV2: { id: v.projectId, public: true } } };
          case 'createProjectV2Field': {
            const f = { id: id('F'), name: v.name, dataType: v.options ? 'SINGLE_SELECT' : 'TEXT', ...(v.options ? { options: v.options.map((o) => ({ id: id('o'), name: o.name })) } : {}) };
            project(v.projectId).fields.push(f);
            return { createProjectV2Field: { projectV2Field: fieldOut(f) } };
          }
          case 'updateProjectV2Field': {
            const f = fieldById(v.fieldId);
            f.options = v.options.map((o) => ({ id: o.id ?? id('o'), name: o.name }));
            return { updateProjectV2Field: { projectV2Field: fieldOut(f) } };
          }
          case 'createProjectV2View': project(v.projectId).views.push({ id: id('V'), name: v.name }); return { createProjectV2View: { projectV2View: { id: 'x', name: v.name } } };
          case 'addProjectV2ItemById': return { addProjectV2ItemById: { item: { id: 'PVTI_1' } } };
          case 'updateProjectV2ItemFieldValue': return { updateProjectV2ItemFieldValue: { projectV2Item: { id: v.itemId } } };
          default: throw new Error(`unexpected write ${op}`);
        }
      },
    },
  };
}

const optionNames = (config, field) => Object.keys(config.fields[field].options);

describe('init', () => {
  it('creates, links and publishes the board, with every field, option and view', async () => {
    const gh = fakeGithub();
    const config = await init({ gql: gh.gql, login: 'example-owner', repo: REPO });
    assert.equal(gh.state.projects.length, 1);
    const p = gh.state.projects[0];
    assert.equal(p.title, TITLE);
    assert.ok(p.public);
    for (const [field, options] of Object.entries(SELECT_FIELDS)) assert.deepEqual(optionNames(config, field), options.map(([n]) => n), field);
    assert.deepEqual(optionNames(config, 'Area'), AREAS);
    for (const f of TEXT_FIELDS) assert.ok(config.fields[f].id);
    assert.deepEqual(p.views.map((v) => v.name).slice(1), VIEWS.map(([n]) => n));
    assert.equal(config.number, 1);
    assert.equal(config.repo, REPO);
  });

  it('a new board\'s Status: keeps Done and In Progress by id (renamed), drops Todo', async () => {
    const gh = fakeGithub();
    const config = await init({ gql: gh.gql, login: 'example-owner', repo: REPO });
    assert.equal(config.fields.Status.options.Done, 'o_done');
    assert.equal(config.fields.Status.options['In progress'], 'o_prog');
    assert.ok(!('Todo' in config.fields.Status.options));
  });

  it('is idempotent: a second run reuses the board and writes nothing', async () => {
    const gh = fakeGithub();
    const first = await init({ gql: gh.gql, login: 'example-owner', repo: REPO });
    const writes = gh.state.writes.length;
    const second = await init({ gql: gh.gql, login: 'example-owner', repo: REPO });
    assert.equal(gh.state.writes.length, writes, gh.state.writes.slice(writes).map((w) => w.op).join(', '));
    assert.deepEqual(second, first);
    assert.equal(gh.state.projects.length, 1);
  });

  it('an existing board: links it if needed, adds only missing fields and options, keeps extra options', async () => {
    const gh = fakeGithub({
      projects: [{ id: 'PVT_old', number: 7, title: TITLE, public: true, linked: false, views: [{ id: 'V_old', name: 'Bugs' }],
        fields: [{ id: 'F_status', name: 'Status', dataType: 'SINGLE_SELECT', options: [{ id: 'o_t', name: 'Triage' }, { id: 'o_x', name: 'Parked' }] }, { id: 'F_size', name: 'Size', dataType: 'SINGLE_SELECT', options: [{ id: 's', name: 'S' }, { id: 'm', name: 'M' }, { id: 'l', name: 'L' }] }] }],
    });
    const config = await init({ gql: gh.gql, login: 'example-owner', repo: REPO });
    const ops = gh.state.writes.map((w) => w.op);
    assert.ok(!ops.includes('createProjectV2'));
    assert.ok(!ops.includes('updateProjectV2'), 'already public');
    assert.equal(ops.filter((o) => o === 'linkProjectV2ToRepository').length, 1);
    assert.equal(gh.state.writes.filter((w) => w.op === 'createProjectV2Field').map((w) => w.v.name).join(','), 'Horizon,Area,Priority,Release');
    assert.equal(config.fields.Status.options.Triage, 'o_t');
    assert.equal(config.fields.Status.options.Parked, 'o_x', 'an existing option nobody asked for stays');
    assert.equal(config.fields.Size.options.S, 's');
    assert.equal(gh.state.writes.filter((w) => w.op === 'createProjectV2View').length, VIEWS.length - 1, 'Bugs already exists');
  });

  it('an existing board\'s Status that differs only in capitals is renamed, keeping its id', async () => {
    const options = SELECT_FIELDS.Status.map(([n], i) => ({ id: `o${i}`, name: n === 'In progress' ? 'In Progress' : n }));
    const gh = fakeGithub({ projects: [{ id: 'PVT_cap', number: 3, title: TITLE, public: true, linked: true, views: [], fields: [{ id: 'F_s', name: 'Status', dataType: 'SINGLE_SELECT', options }] }] });
    const config = await init({ gql: gh.gql, login: 'example-owner', repo: REPO });
    assert.equal(config.fields.Status.options['In progress'], 'o2');
    assert.ok(!('In Progress' in config.fields.Status.options));
    assert.equal(gh.state.writes.filter((w) => w.op === 'updateProjectV2Field').length, 1);
  });

  it('refuses a Release field that is not text', async () => {
    const gh = fakeGithub({ projects: [{ id: 'PVT_r', number: 4, title: TITLE, public: true, linked: true, views: [], fields: [{ id: 'F_r', name: 'Release', dataType: 'SINGLE_SELECT', options: [] }] }] });
    await assert.rejects(init({ gql: gh.gql, login: 'example-owner', repo: REPO }), /Release field isn't text/);
  });

  it('refuses two boards with the same title, and a field of the wrong type', async () => {
    const twin = () => ({ id: id('PVT'), number: 1, title: TITLE, public: true, linked: true, views: [], fields: [] });
    await assert.rejects(init({ gql: fakeGithub({ projects: [twin(), twin()] }).gql, login: 'example-owner', repo: REPO }), /2 projects are titled/);
    const wrong = fakeGithub({ projects: [{ ...twin(), fields: [{ id: 'F', name: 'Horizon', dataType: 'TEXT' }] }] });
    await assert.rejects(init({ gql: wrong.gql, login: 'example-owner', repo: REPO }), /Horizon field isn't a single select/);
  });
});

describe('planOptions', () => {
  const wanted = [['A', 'RED'], ['B', 'BLUE']];
  it('null when every option is there (extras kept)', () => assert.equal(planOptions([{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'Z' }], wanted, { keepExtras: true }), null));
  it('drops extras on a new board', () => assert.deepEqual(planOptions([{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'Z' }], wanted, { keepExtras: false }).map((o) => o.name), ['A', 'B']));
  it('matches case-insensitively, keeping the id and the wanted spelling', () => {
    assert.deepEqual(planOptions([{ id: 9, name: 'a' }], wanted, { keepExtras: true }), [{ id: 9, name: 'A', color: 'RED', description: '' }, { name: 'B', color: 'BLUE', description: '' }]);
  });
});

describe('add', () => {
  const setup = async () => {
    const gh = fakeGithub();
    const config = await init({ gql: gh.gql, login: 'example-owner', repo: REPO });
    gh.state.writes.length = 0;
    return { gh, config };
  };

  it('one add, then one field write per given option, all as writes', async () => {
    const { gh, config } = await setup();
    const { issue, values } = parseAdd(['12', '--horizon', 'Next', '--size', 'M', '--priority', 'P2', '--area', 'Claude connector (MCP)', '--release', '1.10.0'], config);
    await add({ gql: gh.gql, config, issue, values });
    assert.deepEqual(gh.state.writes.map((w) => w.op), ['addProjectV2ItemById', ...Array(5).fill('updateProjectV2ItemFieldValue')]);
    const sets = gh.state.writes.slice(1).map((w) => w.v.value);
    assert.deepEqual(sets[0], { singleSelectOptionId: config.fields.Horizon.options.Next });
    assert.deepEqual(sets[4], { text: '1.10.0' });
  });

  it('no options: just the add', async () => {
    const { gh, config } = await setup();
    await add({ gql: gh.gql, config, ...parseAdd(['12'], config) });
    assert.deepEqual(gh.state.writes.map((w) => w.op), ['addProjectV2ItemById']);
  });

  it('an unknown option, flag or issue fails before any write', async () => {
    const { gh, config } = await setup();
    assert.throws(() => parseAdd(['12', '--horizon', 'Soon'], config), /"Soon" isn't a Horizon option/);
    assert.throws(() => parseAdd(['12', '--size', 'XL'], config), /isn't a Size option/);
    assert.throws(() => parseAdd(['12', '--colour', 'red'], config), /Unknown option --colour/);
    assert.throws(() => parseAdd(['12', '--size'], config), /needs a value/);
    assert.throws(() => parseAdd(['12', '--size', 'S', '--size', 'M'], config), /given twice/);
    assert.throws(() => parseAdd(['12', '--release', 'a\nb'], config), /one line/);
    assert.throws(() => parseAdd(['12', '--release', 'x'.repeat(101)], config), /at most 100 characters/);
    assert.doesNotThrow(() => parseAdd(['12', '--release', 'x'.repeat(100)], config));
    assert.throws(() => parseAdd(['12', '--release', ''], config), /needs a value/);
    assert.throws(() => parseAdd(['#12'], config), /Usage/);
    await assert.rejects(add({ gql: gh.gql, config, issue: 999, values: [] }), /#999 isn't an issue or PR/);
    assert.equal(gh.state.writes.length, 0);
  });
});

describe('the write lane (GH_SAFE_LANE)', () => {
  it('normal by default, bulk with a run name', () => {
    assert.equal(laneFor({}), 'normal');
    assert.equal(laneFor({ GH_SAFE_LANE: '' }), 'normal');
    assert.equal(laneFor({ GH_SAFE_LANE: 'normal' }), 'normal');
    assert.equal(laneFor({ GH_SAFE_LANE: 'bulk', GH_SAFE_RUN: 'board-adds-1' }), 'bulk');
  });

  it('refuses bulk without GH_SAFE_RUN, and any other lane (release is for merges and verdicts)', () => {
    assert.throws(() => laneFor({ GH_SAFE_LANE: 'bulk' }), /needs GH_SAFE_RUN/);
    for (const lane of ['release', 'fast', 'BULK']) assert.throws(() => laneFor({ GH_SAFE_LANE: lane }), /must be normal or bulk/, lane);
  });

  it('writes run gh-safe in that lane', () => {
    for (const lane of ['normal', 'bulk']) {
      const cmd = writeCommand(lane);
      assert.match(cmd[0], /scripts\/gh-safe\.sh$/);
      assert.deepEqual(cmd.slice(1), ['--lane', lane, '--']);
    }
  });

  it('the CLI refuses a bad lane before reading or writing anything', () => {
    // An empty PATH: any gh call would fail differently; the lane check comes first
    const r = spawnSync(process.execPath, [BOARD, 'add', '12'], { encoding: 'utf8', env: { PATH: '', GH_SAFE_LANE: 'bulk' } });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /needs GH_SAFE_RUN/);
  });
});
