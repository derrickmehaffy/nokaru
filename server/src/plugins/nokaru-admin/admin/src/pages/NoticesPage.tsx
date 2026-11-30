import { ConfirmDialog, Layouts, Page, useFetchClient, useNotification, useRBAC } from '@strapi/admin/strapi-admin';
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Dialog,
  Field,
  Flex,
  Grid,
  SingleSelect,
  SingleSelectOption,
  Table,
  Tbody,
  Td,
  Textarea,
  TextInput,
  Th,
  Thead,
  Tr,
  Typography,
} from '@strapi/design-system';
import * as React from 'react';

import { PageNav } from '../components/PageNav';
import { PERMISSIONS } from '../permissions';

type Kind = 'announcement' | 'maintenance' | 'compat';
type Notice = {
  id: string;
  title: string;
  body: string;
  kind: Kind;
  important: boolean;
  startsAt: string;
  endsAt: string | null;
  minVersionCode: number | null;
  maxVersionCode: number | null;
  link: string | null;
  status: 'scheduled' | 'active' | 'ended';
};
/** The form: strings as typed (dates as datetime-local, in the admin's own time zone). */
type Draft = { title: string; body: string; kind: Kind; important: boolean; startsAt: string; endsAt: string; minVersionCode: string; maxVersionCode: string; link: string };

const KINDS: Array<{ value: Kind; label: string }> = [
  { value: 'announcement', label: 'Announcement' },
  { value: 'maintenance', label: 'Maintenance' },
  { value: 'compat', label: 'About this app version' },
];

/** datetime-local ↔ ISO, in the browser's own time zone. */
const toLocal = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const fromLocal = (local: string) => (local ? new Date(local).toISOString() : null);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Until ended');

const empty = (): Draft => ({ title: '', body: '', kind: 'announcement', important: false, startsAt: toLocal(new Date().toISOString()), endsAt: '', minVersionCode: '', maxVersionCode: '', link: '' });
const draftOf = (n: Notice): Draft => ({
  title: n.title,
  body: n.body,
  kind: n.kind,
  important: n.important,
  startsAt: toLocal(n.startsAt),
  endsAt: toLocal(n.endsAt),
  minVersionCode: n.minVersionCode === null ? '' : String(n.minVersionCode),
  maxVersionCode: n.maxVersionCode === null ? '' : String(n.maxVersionCode),
  link: n.link ?? '',
});
const toData = (d: Draft) => ({
  title: d.title,
  body: d.body,
  kind: d.kind,
  important: d.important,
  startsAt: fromLocal(d.startsAt),
  endsAt: fromLocal(d.endsAt),
  minVersionCode: d.minVersionCode.trim() === '' ? null : Number(d.minVersionCode),
  maxVersionCode: d.maxVersionCode.trim() === '' ? null : Number(d.maxVersionCode),
  link: d.link.trim() || null,
});

const errorMessage = (error: unknown) =>
  (error as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? 'That didn’t work. Try again.';

/** How the app shows it: a banner with the title, the body as plain text, and the link's host. */
const hostOf = (link: string) => {
  try {
    return link ? new URL(link).host : '';
  } catch {
    return '';
  }
};

const Preview = ({ d }: { d: Draft }) => {
  const host = hostOf(d.link);
  return (
    <Box background={d.kind === 'maintenance' ? 'warning100' : 'primary100'} hasRadius padding={4}>
      <Typography variant="sigma" textColor="neutral600">
        {`${KINDS.find((k) => k.value === d.kind)?.label ?? ''}${d.important ? ' · also a notification' : ''}`}
      </Typography>
      <Box paddingTop={1}>
        <Typography variant="delta">{d.title || 'Title'}</Typography>
      </Box>
      <Box paddingTop={1}>
        <Typography style={{ whiteSpace: 'pre-wrap' }}>{d.body || 'The message, as plain text.'}</Typography>
      </Box>
      {host && (
        <Box paddingTop={2}>
          <Typography textColor="primary600">{`Open ${host}`}</Typography>
        </Box>
      )}
    </Box>
  );
};

/**
 * Notices: the in-app banners (docs/contracts/notices.md) and the minimum app version. The server
 * checks every rule and audits every change; this page is the only way to write them. Values are
 * rendered as React text, the link only as its host in the preview: no link is built from data.
 */
export const NoticesPage = () => {
  const { get, post, put } = useFetchClient();
  const { toggleNotification } = useNotification();
  const {
    isLoading: loadingRbac,
    allowedActions: { canManage },
  } = useRBAC({ manage: PERMISSIONS.noticesManage });

  const [list, setList] = React.useState<Notice[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<Draft>(empty);
  const [minVersion, setMinVersion] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [ending, setEnding] = React.useState<Notice | null>(null);

  const load = React.useCallback(async () => {
    try {
      const [{ data: n }, { data: c }] = await Promise.all([
        get<{ data: Notice[] }>('/nokaru-admin/notices'),
        get<{ data: { minVersionCode: number | null } }>('/nokaru-admin/app-config'),
      ]);
      setList(n.data);
      setMinVersion(c.data.minVersionCode === null ? '' : String(c.data.minVersionCode));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [get]);

  React.useEffect(() => {
    if (canManage) void load();
  }, [load, canManage]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const say = (type: 'success' | 'warning', message: string) => toggleNotification({ type, message });

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      if (editing) await put(`/nokaru-admin/notices/${editing}`, { data: toData(draft) });
      else await post('/nokaru-admin/notices', { data: toData(draft) });
      say('success', editing ? 'Notice saved.' : 'Notice created.');
      setEditing(null);
      setDraft(empty());
      await load();
    } catch (error) {
      say('warning', errorMessage(error));
    }
    setBusy(false);
  };

  const end = async (n: Notice) => {
    setBusy(true);
    try {
      await post(`/nokaru-admin/notices/${n.id}/end`);
      say('success', 'Notice ended. The app stops showing it on its next read.');
      await load();
    } catch (error) {
      say('warning', errorMessage(error));
    }
    setBusy(false);
  };

  const saveMinVersion = async () => {
    setBusy(true);
    try {
      await put('/nokaru-admin/app-config', { data: { minVersionCode: minVersion.trim() === '' ? null : Number(minVersion) } });
      say('success', 'Minimum app version saved.');
      await load();
    } catch (error) {
      say('warning', errorMessage(error));
    }
    setBusy(false);
  };

  if (loadingRbac) return <Page.Loading />;
  if (!canManage) return <Page.NoPermissions />;
  if (failed) return <Page.Error />;
  if (!list) return <Page.Loading />;

  const text = (key: keyof Draft, label: string, hint?: string, type = 'text') => (
    <Field.Root name={key} hint={hint}>
      <Field.Label>{label}</Field.Label>
      <TextInput type={type} value={draft[key] as string} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set(key, e.target.value as never)} />
      {hint && <Field.Hint />}
    </Field.Root>
  );

  return (
    <Page.Main>
      <Page.Title>Notices</Page.Title>
      <Layouts.Header title="Notices" subtitle="In-app banners, and the minimum app version" />
      <Layouts.Content>
        <PageNav />

        <Box background="neutral0" hasRadius shadow="tableShadow" padding={5}>
          <Typography variant="delta">{editing ? 'Edit notice' : 'New notice'}</Typography>
          <form onSubmit={save}>
            <Grid.Root gap={4} paddingTop={4}>
              <Grid.Item col={7} s={12} direction="column" alignItems="stretch" gap={3}>
                {text('title', 'Title', 'Up to 80 characters')}
                <Field.Root name="body" hint="Plain text, up to 1,000 characters">
                  <Field.Label>Message</Field.Label>
                  <Textarea value={draft.body} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => set('body', e.target.value)} />
                  <Field.Hint />
                </Field.Root>
                <Field.Root name="kind">
                  <Field.Label>Kind</Field.Label>
                  <SingleSelect value={draft.kind} onChange={(v: string | number) => set('kind', String(v) as Kind)}>
                    {KINDS.map((k) => (
                      <SingleSelectOption key={k.value} value={k.value}>
                        {k.label}
                      </SingleSelectOption>
                    ))}
                  </SingleSelect>
                </Field.Root>
                <Checkbox checked={draft.important} onCheckedChange={(on: boolean | 'indeterminate') => set('important', on === true)}>
                  Important: also a notification on the phone, once
                </Checkbox>
                <Flex gap={3}>
                  <Box style={{ flex: 1 }}>{text('startsAt', 'Starts', undefined, 'datetime-local')}</Box>
                  <Box style={{ flex: 1 }}>{text('endsAt', 'Ends', 'Empty: until you end it', 'datetime-local')}</Box>
                </Flex>
                <Flex gap={3}>
                  <Box style={{ flex: 1 }}>{text('minVersionCode', 'Only from app version code', 'Optional, e.g. 10200 for 1.2.0')}</Box>
                  <Box style={{ flex: 1 }}>{text('maxVersionCode', 'Only up to app version code', 'Optional')}</Box>
                </Flex>
                {text('link', 'Link', 'Optional, https only')}
                <Flex gap={2}>
                  <Button type="submit" disabled={busy || !draft.title.trim() || !draft.body.trim()}>
                    {editing ? 'Save' : 'Create'}
                  </Button>
                  {editing && (
                    <Button
                      variant="tertiary"
                      onClick={() => {
                        setEditing(null);
                        setDraft(empty());
                      }}
                    >
                      Cancel
                    </Button>
                  )}
                </Flex>
              </Grid.Item>
              <Grid.Item col={5} s={12} direction="column" alignItems="stretch">
                <Typography variant="sigma" textColor="neutral600">
                  Preview
                </Typography>
                <Box paddingTop={2}>
                  <Preview d={draft} />
                </Box>
              </Grid.Item>
            </Grid.Root>
          </form>
        </Box>

        <Box paddingTop={6}>
          <Typography variant="delta">Notices</Typography>
          <Box paddingTop={2}>
            {list.length === 0 ? (
              <Box background="neutral0" hasRadius padding={5}>
                <Typography>No notices yet.</Typography>
              </Box>
            ) : (
              <Table colCount={5} rowCount={list.length + 1}>
                <Thead>
                  <Tr>
                    <Th>
                      <Typography variant="sigma">Title</Typography>
                    </Th>
                    <Th>
                      <Typography variant="sigma">Status</Typography>
                    </Th>
                    <Th>
                      <Typography variant="sigma">Starts</Typography>
                    </Th>
                    <Th>
                      <Typography variant="sigma">Ends</Typography>
                    </Th>
                    <Th>
                      <Typography variant="sigma">Actions</Typography>
                    </Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {list.map((n) => (
                    <Tr key={n.id}>
                      <Td>
                        <Typography>{`${n.title}${n.important ? ' (important)' : ''}`}</Typography>
                      </Td>
                      <Td>
                        <Badge>{n.status}</Badge>
                      </Td>
                      <Td>
                        <Typography>{when(n.startsAt)}</Typography>
                      </Td>
                      <Td>
                        <Typography>{when(n.endsAt)}</Typography>
                      </Td>
                      <Td>
                        {n.status !== 'ended' && (
                          <Flex gap={2}>
                            <Button
                              size="S"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => {
                                setEditing(n.id);
                                setDraft(draftOf(n));
                              }}
                            >
                              Edit
                            </Button>
                            <Button size="S" variant="danger-light" disabled={busy} onClick={() => setEnding(n)}>
                              End now
                            </Button>
                          </Flex>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            )}
          </Box>
        </Box>

        <Box paddingTop={6}>
          <Box background="neutral0" hasRadius shadow="tableShadow" padding={5}>
            <Typography variant="delta">Minimum app version</Typography>
            <Box paddingTop={1} paddingBottom={3}>
              <Typography textColor="neutral600">
                An app below this version code shows a calm “Update available” prompt. It never blocks the app.
              </Typography>
            </Box>
            <Flex gap={2} alignItems="flex-end">
              <Field.Root name="minVersionCode" hint="Empty: no minimum. 10200 is 1.2.0">
                <Field.Label>Version code</Field.Label>
                <TextInput value={minVersion} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMinVersion(e.target.value)} />
                <Field.Hint />
              </Field.Root>
              <Button onClick={saveMinVersion} disabled={busy}>
                Save
              </Button>
            </Flex>
          </Box>
        </Box>
      </Layouts.Content>
      {/* Ending can't be undone, so it asks first (QA on N5). */}
      <Dialog.Root open={ending !== null} onOpenChange={(open: boolean) => !open && setEnding(null)}>
        {ending && (
          <ConfirmDialog
            onConfirm={() => {
              const n = ending;
              setEnding(null);
              return end(n);
            }}
            title="End this notice now?"
          >
            <Typography>People will stop seeing it. This can't be undone.</Typography>
          </ConfirmDialog>
        )}
      </Dialog.Root>
    </Page.Main>
  );
};
