import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Empty, Loading, Panel, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { Icon } from '../../ui/Icon';
import { API_BASE } from '../../data/api';
import { useAppConfig } from '../../data/store';
import { Section, SegRadio, shortDay, Switch } from './common';
import {
  changedAreas,
  choicesFor,
  currentOption,
  disconnectAll,
  disconnectApp,
  fetchAccessHistory,
  fetchConnectedApps,
  GYM,
  LEVEL_WORD,
  levelOf,
  lineFor,
  presetLevels,
  raisesBetween,
  relativeWhen,
  setAccess,
  setSharing,
  unknownAreas,
  type AccessChange,
  type AreaRow,
  type ConnectedApp,
  type ConnectedApps,
  type Level,
  type Levels,
  type Preset,
} from './claudeAreas';

/** Settings › Claude access words (app/src/features/claudeAccess/copy.ts, AccessControls, AccessHistory). */
const C = {
  title: 'Claude access',
  sharingTitle: 'Let apps I connect read my data',
  sharingSub: 'Turning this off disconnects every app at once.',
  readOnly: 'Apps you connect can read your food log, calories and protein, weight and trend, gym sessions, steps and targets. They can’t change anything.',
  oneConnector:
    'Claude starts able to read your meals, weights, days off, gym, check-ins, steps, water, targets and recipes, and can’t change anything. Numbers from Health Connect (heart rate, calories, distances and imported workouts) stay off until you turn on Health Connect below. Change any of it here, any time: it applies at once, with no reconnecting.',
  levelsOld: 'This is what each app can see and change. To change it here, your Nokaru server needs an update.',
  gymStops: (d: string) => `This connection stops on ${d}. Your main Claude connection can log sets once Gym changes are on.`,
  gymTitle: (h: string) => `${h} · gym connector (closing)`,
  gymOld: 'This is the old gym connection. Your main Claude connection can log sets once Gym changes are on.',
  appsTitle: 'Connected apps',
  connected: (d: string) => `Connected ${d}`,
  lastUsed: (w: string) => `Last used ${w}`,
  notUsed: 'Not used yet',
  verified: 'Verified app',
  health: 'Includes Health Connect data',
  disconnect: 'Disconnect',
  connectorOff: "The Claude connector isn't available on this server yet",
  disconnectAll: 'Disconnect all',
  emptyTitle: 'No apps connected',
  emptyBody: 'To connect Claude, add Nokaru as a custom connector in Claude’s settings, with this address:',
  emptyAfter: 'Connecting has no options. Once Claude is connected, what it can see and change is set here.',
  emptyOff: 'You can connect Claude once the server turns the connector on.',
  link: 'How to connect Claude',
  confirmOne: (n: string) => `Disconnect ${n}?`,
  confirmOneBody: 'It loses access right away. Your other apps keep working.',
  confirmAll: 'Disconnect every app?',
  confirmAllBody: 'They all lose access right away. You can connect again any time.',
  confirmOff: 'Stop sharing with connected apps?',
  confirmOffBody: 'Every connected app loses access right away. You can turn this on again any time.',
  stopSharing: 'Stop sharing',
  cancel: 'Cancel',
  errorLoad: 'Can’t load your connected apps right now.',
  retry: 'Try again',
  access: 'Access',
  presetReadOnly: 'Read only',
  presetReadWrite: 'Read & write all',
  custom: 'Custom',
  presetsNote: 'Presets never change the health areas, and never turn on Gym changes.',
  healthGroup: 'Health',
  saved: 'Access saved',
  tooMany: 'Too many tries. Try again later.',
  failed: 'That didn’t go through. Try again.',
  raiseTitle: (c: string) => `Allow ${c} to:`,
  allow: 'Allow',
  history: 'Access history',
  historyEmpty: 'No changes yet.',
  historyMore: 'Show more',
  historyFailed: 'Can’t load the access history right now.',
  migration: 'Lowered at migration',
  cutoff: 'Stopped at the cutoff',
} as const;

const MCP_PATH = '/api/fitness/mcp';

const appName = (a: Pick<ConnectedApp, 'clientHost' | 'connector'>) => (a.connector === 'gym' ? C.gymTitle(a.clientHost) : a.clientHost);

/**
 * The connector address (app/src/features/claudeAccess/connector.ts): `null` from the server means
 * the connector is off; an https address on the server's own host is used as sent; anything else
 * falls back to this server's built-in path.
 */
function connectorAddress(sent: unknown): { kind: 'url'; url: string } | { kind: 'off' } {
  const serverUrl = API_BASE || window.location.origin;
  const fallback = { kind: 'url' as const, url: `${serverUrl}${MCP_PATH}` };
  if (sent === null) return { kind: 'off' };
  if (typeof sent !== 'string' || !sent.trim() || sent.length > 512) return fallback;
  try {
    const u = new URL(sent.trim());
    const s = new URL(serverUrl);
    if (u.protocol !== 'https:' || u.username || u.password || u.host.toLowerCase() !== s.host.toLowerCase()) return fallback;
    return { kind: 'url', url: sent.trim() };
  } catch {
    return fallback;
  }
}

type Confirm = { kind: 'one'; app: ConnectedApp } | { kind: 'all' } | { kind: 'off' };
const KEY = ['settings', 'connected-apps'] as const;

export function ClaudePage() {
  const qc = useQueryClient();
  const cfg = useAppConfig();
  const { toast, fail } = useToast();
  const q = useQuery({ queryKey: KEY, queryFn: fetchConnectedApps, staleTime: 0 });
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const data = q.data ?? null;
  const reload = () => qc.invalidateQueries({ queryKey: KEY });
  const setApps = (fn: (d: ConnectedApps) => ConnectedApps) => qc.setQueryData<ConnectedApps>(KEY, (d) => (d ? fn(d) : d));

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      setConfirm(null);
      toast(done);
      await reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const intro = !data ? '' : data.areaTable ? C.oneConnector : data.apps.some((a) => a.areas) ? C.levelsOld : C.readOnly;
  const connector = connectorAddress(cfg.connectorUrl);

  return (
    <>
      <PageHead title={C.title} sub="What Claude can see and change in Nokaru." />
      {q.isPending ? <Loading label="Loading your connected apps" /> : null}
      {q.isError ? (
        <Section>
          <p>{C.errorLoad}</p>
          <Button icon="undo" onClick={() => void reload()}>
            {C.retry}
          </Button>
        </Section>
      ) : null}
      {data ? (
        <div className="set-claude">
          <Section>
            <Switch label={C.sharingTitle} sub={C.sharingSub} checked={data.sharing} disabled={busy} onChange={(on) => (on ? void run(() => setSharing(true), 'Sharing is on') : setConfirm({ kind: 'off' }))} />
            <p className="muted t-caption set-mt">{intro}</p>
          </Section>

          {data.apps.length === 0 ? (
            <Section title={C.emptyTitle}>
              <p className="muted">{connector.kind === 'off' ? C.emptyOff : C.emptyBody}</p>
              {connector.kind === 'url' ? (
                <>
                  <ConnectorUrl url={connector.url} />
                  {data.areaTable ? <p className="muted t-caption">{C.emptyAfter}</p> : null}
                </>
              ) : (
                <p className="set-off-line">
                  <Icon name="off" size={18} /> {C.connectorOff}
                </p>
              )}
              <a className="set-ext-link" href="https://github.com/derrickmehaffy/nokaru/blob/main/docs/mcp-connect.md" target="_blank" rel="noopener noreferrer">
                {C.link}
                <span className="sr-only"> (opens in a new tab)</span>
                <Icon name="chevron" size={16} />
              </a>
            </Section>
          ) : (
            <section aria-labelledby="claude-apps-h" className="set-stack">
              <div className="set-inline">
                <h2 id="claude-apps-h" className="t-title">
                  {C.appsTitle}
                </h2>
                {data.apps.length > 1 ? (
                  <Button tone="ghost" disabled={busy} onClick={() => setConfirm({ kind: 'all' })}>
                    {C.disconnectAll}
                  </Button>
                ) : null}
              </div>
              {data.apps.map((app) => (
                <AppCard
                  key={app.id}
                  app={app}
                  table={data.areaTable}
                  disabled={busy}
                  onDisconnect={() => setConfirm({ kind: 'one', app })}
                  onAreas={(areas) => setApps((d) => ({ ...d, apps: d.apps.map((a) => (a.id === app.id ? { ...a, areas } : a)) }))}
                />
              ))}
            </section>
          )}
        </div>
      ) : null}

      <Panel
        open={confirm !== null}
        onClose={() => (busy ? undefined : setConfirm(null))}
        title={!confirm ? '' : confirm.kind === 'one' ? C.confirmOne(appName(confirm.app)) : confirm.kind === 'all' ? C.confirmAll : C.confirmOff}
        footer={
          confirm ? (
            <>
              <Button tone="ghost" disabled={busy} onClick={() => setConfirm(null)}>
                {C.cancel}
              </Button>
              <Button
                tone="danger"
                busy={busy}
                onClick={() =>
                  void (confirm.kind === 'one'
                    ? run(() => disconnectApp(confirm.app.id), `${appName(confirm.app)} disconnected`)
                    : confirm.kind === 'all'
                      ? run(() => disconnectAll(), 'Every app disconnected')
                      : run(() => setSharing(false), 'Sharing is off'))
                }
              >
                {confirm.kind === 'off' ? C.stopSharing : confirm.kind === 'all' ? C.disconnectAll : C.disconnect}
              </Button>
            </>
          ) : null
        }
      >
        <p>{!confirm ? null : confirm.kind === 'one' ? C.confirmOneBody : confirm.kind === 'all' ? C.confirmAllBody : C.confirmOffBody}</p>
      </Panel>
    </>
  );
}

function ConnectorUrl({ url }: { url: string }) {
  const { toast } = useToast();
  return (
    <div className="set-url">
      <code className="set-break">{url}</code>
      <Button
        icon="copy"
        onClick={() =>
          // The clipboard API needs a secure context; on plain http it's missing, so say so.
          navigator.clipboard
            ? void navigator.clipboard.writeText(url).then(
                () => toast('Address copied'),
                () => toast('Couldn’t copy. Select the address instead.'),
              )
            : toast('Couldn’t copy. Select the address instead.')
        }
      >
        Copy
      </Button>
    </div>
  );
}

function AppCard({ app, table, disabled, onDisconnect, onAreas }: { app: ConnectedApp; table: AreaRow[] | null; disabled: boolean; onDisconnect: () => void; onAreas: (a: Levels) => void }) {
  const name = appName(app);
  const lines = [C.connected(shortDay(app.connectedAt)), app.lastUsedAt ? C.lastUsed(relativeWhen(app.lastUsedAt, Date.now())) : C.notUsed];
  const extras = [app.verified ? C.verified : null, app.includeHealthConnect ? C.health : null].filter(Boolean);
  return (
    <section className="card set-card" aria-label={name}>
      <div className="set-app-head">
        <div className="set-app-id">
          <span className="set-nav-icon">
            <Icon name="link" size={20} />
          </span>
          <div>
            <div className="set-app-name set-break">{name}</div>
            <div className="muted t-caption">{lines.join(' · ')}</div>
            {extras.length ? <div className="muted t-caption">{extras.join(' · ')}</div> : null}
          </div>
        </div>
        <Button tone="danger" aria-label={`Disconnect ${name}`} disabled={disabled} onClick={onDisconnect}>
          {C.disconnect}
        </Button>
      </div>
      {app.connector === 'gym' ? (
        <p className="set-mt">{app.stopsAt ? C.gymStops(shortDay(app.stopsAt)) : C.gymOld}</p>
      ) : app.areas && table ? (
        <>
          <AccessControls app={{ ...app, areas: app.areas }} table={table} onChanged={onAreas} />
          <AccessHistory appId={app.id} table={table} />
        </>
      ) : app.areas ? (
        <ul className="set-levels">
          {Object.keys(app.areas).map((id) => (
            <li key={id}>
              {id}: {LEVEL_WORD[levelOf(app.areas!, id)]}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

interface Pending {
  next: Levels;
  preset?: Preset;
  raises: { row: AreaRow; level: Level }[];
}

/**
 * The presets and a level per area (mcp-one-connector.md §3). Lowers apply at once; a raise first
 * shows what it allows in the areas' own lines, and a Gym raise then carries `gymLineShown`.
 */
function AccessControls({ app, table, onChanged }: { app: ConnectedApp & { areas: Levels }; table: readonly AreaRow[]; onChanged: (a: Levels) => void }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const option = currentOption(app.areas, table);

  const send = async (p: Pending) => {
    const areas = changedAreas(app.areas, p.next, table);
    if (!Object.keys(areas).length && !p.preset) {
      setPending(null);
      return;
    }
    setBusy(true);
    try {
      const r = await setAccess(app.id, {
        areas,
        ...(p.preset ? { preset: p.preset } : {}),
        ...(p.raises.some((x) => x.row.id === GYM) ? { gymLineShown: true as const } : {}),
      });
      setPending(null);
      if (r.ok) {
        onChanged(r.areas);
        toast(C.saved);
      } else toast(r.reason === 'too_many_tries' ? C.tooMany : C.failed);
    } catch {
      setPending(null);
      toast(C.failed);
    } finally {
      setBusy(false);
    }
  };

  const change = (next: Levels, preset?: Preset) => {
    const raises = raisesBetween(app.areas, next, table);
    const p = { next, preset, raises };
    if (raises.length) setPending(p);
    else void send(p);
  };

  const plain = table.filter((a) => !a.health);
  const health = table.filter((a) => a.health);
  const presetOptions: { value: Preset | 'custom'; label: string }[] = [
    { value: 'read_only', label: C.presetReadOnly },
    { value: 'read_write_all', label: C.presetReadWrite },
    ...(option === 'custom' ? [{ value: 'custom' as const, label: C.custom }] : []),
  ];

  return (
    <div className="set-access">
      <div className="set-access-presets">
        <SegRadio<Preset | 'custom'>
          legend={`${C.access}, ${app.clientHost}`}
          value={option}
          disabled={busy}
          options={presetOptions}
          onChange={(v) => (v === 'custom' || v === option ? undefined : change(presetLevels(v, table, app.areas), v))}
        />
        <p className="muted t-caption">{C.presetsNote}</p>
      </div>
      <ul className="set-areas">
        {plain.map((a) => (
          <AreaToggle key={a.id} row={a} level={levelOf(app.areas, a.id)} disabled={busy} onPick={(l) => change({ ...app.areas, [a.id]: l })} />
        ))}
      </ul>
      {health.length ? (
        <>
          <h3 className="set-sub-head">{C.healthGroup}</h3>
          <ul className="set-areas">
            {health.map((a) => (
              <AreaToggle key={a.id} row={a} level={levelOf(app.areas, a.id)} disabled={busy} onPick={(l) => change({ ...app.areas, [a.id]: l })} />
            ))}
          </ul>
        </>
      ) : null}
      {unknownAreas(app.areas, table).map((id) => (
        <p key={id} className="muted t-caption">
          {id}: {LEVEL_WORD[levelOf(app.areas, id)]}
        </p>
      ))}

      <Panel
        open={pending !== null}
        onClose={() => (busy ? undefined : setPending(null))}
        title={C.raiseTitle(app.clientHost)}
        footer={
          <>
            <Button tone="ghost" disabled={busy} onClick={() => setPending(null)}>
              {C.cancel}
            </Button>
            <Button tone="primary" busy={busy} onClick={() => pending && void send(pending)}>
              {C.allow}
            </Button>
          </>
        }
      >
        <ul className="set-raises">
          {pending?.raises.map(({ row, level }) => (
            <li key={row.id}>
              <strong>
                {row.label}: {LEVEL_WORD[level]}
              </strong>
              <span>{lineFor(row, level)}</span>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

function AreaToggle({ row, level, disabled, onPick }: { row: AreaRow; level: Level; disabled: boolean; onPick: (l: Level) => void }) {
  return (
    <li className="set-area">
      <div className="set-area-name">{row.label}</div>
      <SegRadio<Level> legend={row.label} value={level} disabled={disabled} options={choicesFor(row).map((c) => ({ value: c, label: LEVEL_WORD[c] }))} onChange={(l) => (l === level ? undefined : onPick(l))} />
      <div className="set-area-lines">
        <span>
          <b>Read:</b> {row.readLine}
        </span>
        {row.writeLine ? (
          <span>
            <b>Write:</b> {row.writeLine}
          </span>
        ) : null}
      </div>
    </li>
  );
}

type HistLoad = { state: 'closed' } | { state: 'loading'; rows: AccessChange[] } | { state: 'ready'; rows: AccessChange[]; next: string | null } | { state: 'failed'; rows: AccessChange[] };

/** A connection's access history: every level change, newest first, loaded when opened. */
function AccessHistory({ appId, table }: { appId: string; table: readonly AreaRow[] }) {
  const [load, setLoad] = useState<HistLoad>({ state: 'closed' });
  const open = load.state !== 'closed';
  const fetchPage = async (rows: AccessChange[], before?: string) => {
    setLoad({ state: 'loading', rows });
    try {
      const page = await fetchAccessHistory(appId, before);
      setLoad({ state: 'ready', rows: [...rows, ...page.history], next: page.nextBefore });
    } catch {
      setLoad({ state: 'failed', rows });
    }
  };
  const name = (id: string) => table.find((a) => a.id === id)?.label ?? id;
  const rows = load.state === 'closed' ? [] : load.rows;
  const listId = `hist-${appId}`;
  return (
    <div className="set-history">
      <Button tone="ghost" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => (open ? setLoad({ state: 'closed' }) : void fetchPage([]))}>
        <Icon name="history" size={18} />
        {C.history}
      </Button>
      {open ? (
        <div id={listId}>
          {rows.length ? (
            <table className="data set-hist-table">
              <caption className="sr-only">{C.history}</caption>
              <thead>
                <tr>
                  <th scope="col">Area</th>
                  <th scope="col">Change</th>
                  <th scope="col">When</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((h, i) => (
                  <tr key={`${h.at}-${h.area}-${i}`}>
                    <td>{name(h.area)}</td>
                    <td>
                      {LEVEL_WORD[h.from]} → {LEVEL_WORD[h.to]}
                    </td>
                    <td>{[shortDay(h.at), h.reason === 'migration' ? C.migration : h.reason === 'cutoff' ? C.cutoff : null].filter(Boolean).join(' · ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {load.state === 'ready' && rows.length === 0 ? <Empty title={C.historyEmpty} /> : null}
          {load.state === 'loading' ? <Loading /> : null}
          {load.state === 'failed' ? (
            <p role="status">
              {C.historyFailed}{' '}
              <Button tone="ghost" onClick={() => void fetchPage(rows)}>
                {C.retry}
              </Button>
            </p>
          ) : null}
          {load.state === 'ready' && load.next ? (
            <Button tone="ghost" onClick={() => void fetchPage(rows, load.next!)}>
              {C.historyMore}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
