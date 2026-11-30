import {
  ConfirmDialog,
  Layouts,
  Page,
  useFetchClient,
  useNotification,
  useRBAC,
} from '@strapi/admin/strapi-admin';
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Dialog,
  Flex,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  Typography,
} from '@strapi/design-system';
import * as React from 'react';

import { PageNav } from '../components/PageNav';
import { PERMISSIONS } from '../permissions';

/** A Pending account, as the server lists it (plugin server/services/signups.ts). */
type Signup = { documentId: string; email: string; name: string | null; emailVerified: boolean; createdAt: string };
type ListAnswer = { data: Signup[]; page: number; pageSize: number; total: number };
type Outcome = { documentId: string; result: string };

const BULK_MAX = 50;

/** Why a refusal happened, in words (the server's `details.code`). */
const REFUSALS: Record<string, string> = {
  not_found: 'That account no longer exists.',
  not_pending: 'That account is no longer waiting for approval.',
  not_verified: "That account hasn't verified its email address yet.",
  has_data: 'That account has logged data, so it was not deleted.',
};

const codeOf = (error: unknown): string | undefined =>
  (error as { response?: { data?: { error?: { details?: { code?: string } } } } })?.response?.data?.error?.details?.code;

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Sign-ups: the accounts waiting for approval, newest first. Approve one, approve the selected ones
 * (verified only, at most 50), or reject one after a confirmation (it deletes the account).
 * Every value is rendered as React text: nothing is injected as HTML, and no user value goes into
 * a link.
 */
export const SignupsPage = () => {
  const { get, post } = useFetchClient();
  const { toggleNotification } = useNotification();
  const {
    allowedActions: { canApprove },
  } = useRBAC({ approve: PERMISSIONS.signupsApprove });

  const [page, setPage] = React.useState(1);
  const [answer, setAnswer] = React.useState<ListAnswer | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);
  const [rejecting, setRejecting] = React.useState<Signup | null>(null);

  const load = React.useCallback(async () => {
    try {
      const { data } = await get<ListAnswer>(`/nokaru-admin/signups?page=${page}`);
      setAnswer(data);
      setFailed(false);
      setSelected(new Set());
    } catch {
      setFailed(true);
    }
  }, [get, page]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const say = (type: 'success' | 'warning' | 'danger', message: string) => toggleNotification({ type, message });

  const approve = async (signup: Signup) => {
    setBusy(true);
    try {
      await post(`/nokaru-admin/signups/${signup.documentId}/approve`);
      say('success', `${signup.email} is approved.`);
    } catch (error) {
      say('warning', REFUSALS[codeOf(error) ?? ''] ?? 'The approval failed. Try again.');
    }
    setBusy(false);
    await load();
  };

  const approveSelected = async () => {
    setBusy(true);
    try {
      const { data } = await post<{ data: Outcome[] }>('/nokaru-admin/signups/approve', { documentIds: [...selected] });
      const ok = data.data.filter((o) => o.result === 'ok').length;
      const refused = data.data.length - ok;
      say(refused ? 'warning' : 'success', `${ok} approved${refused ? `, ${refused} not (they changed or aren't verified)` : ''}.`);
    } catch {
      say('danger', 'The approvals failed. Try again.');
    }
    setBusy(false);
    await load();
  };

  const reject = async () => {
    if (!rejecting) return;
    const signup = rejecting;
    setBusy(true);
    try {
      await post(`/nokaru-admin/signups/${signup.documentId}/reject`);
      say('success', `${signup.email} was rejected and deleted.`);
    } catch (error) {
      say('warning', REFUSALS[codeOf(error) ?? ''] ?? 'The rejection failed. Try again.');
    }
    setRejecting(null);
    setBusy(false);
    await load();
  };

  const rows = answer?.data ?? [];
  const selectable = rows.filter((s) => s.emailVerified);
  const allSelected = selectable.length > 0 && selectable.every((s) => selected.has(s.documentId));
  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on && next.size < BULK_MAX) next.add(id);
      else next.delete(id);
      return next;
    });
  const pages = answer ? Math.max(1, Math.ceil(answer.total / answer.pageSize)) : 1;

  if (failed) return <Page.Error />;
  if (!answer) return <Page.Loading />;

  return (
    <Page.Main>
      <Page.Title>Sign-ups</Page.Title>
      <Layouts.Header
        title="Sign-ups"
        subtitle={`${answer.total} waiting for approval`}
        primaryAction={
          canApprove ? (
            <Button onClick={approveSelected} disabled={busy || selected.size === 0}>
              {selected.size ? `Approve ${selected.size} selected` : 'Approve selected'}
            </Button>
          ) : undefined
        }
      />
      <Layouts.Content>
        <PageNav />
        {rows.length === 0 ? (
          <Box padding={8} background="neutral0" hasRadius>
            <Typography>Nobody is waiting for approval.</Typography>
          </Box>
        ) : (
          <Table colCount={canApprove ? 6 : 5} rowCount={rows.length + 1}>
            <Thead>
              <Tr>
                {canApprove && (
                  <Th>
                    <Checkbox
                      aria-label="Select every verified account"
                      checked={allSelected}
                      disabled={selectable.length === 0}
                      onCheckedChange={(on: boolean | 'indeterminate') =>
                        setSelected(on === true ? new Set(selectable.slice(0, BULK_MAX).map((s) => s.documentId)) : new Set())
                      }
                    />
                  </Th>
                )}
                <Th><Typography variant="sigma">Email</Typography></Th>
                <Th><Typography variant="sigma">Name</Typography></Th>
                <Th><Typography variant="sigma">Verified</Typography></Th>
                <Th><Typography variant="sigma">Signed up</Typography></Th>
                <Th><Typography variant="sigma">Actions</Typography></Th>
              </Tr>
            </Thead>
            <Tbody>
              {rows.map((s) => (
                <Tr key={s.documentId}>
                  {canApprove && (
                    <Td>
                      <Checkbox
                        aria-label={`Select ${s.email}`}
                        checked={selected.has(s.documentId)}
                        disabled={!s.emailVerified}
                        onCheckedChange={(on: boolean | 'indeterminate') => toggle(s.documentId, on === true)}
                      />
                    </Td>
                  )}
                  <Td><Typography>{s.email}</Typography></Td>
                  <Td><Typography>{s.name ?? ''}</Typography></Td>
                  <Td>
                    <Badge>{s.emailVerified ? 'Yes' : 'Not yet'}</Badge>
                  </Td>
                  <Td><Typography>{when(s.createdAt)}</Typography></Td>
                  <Td>
                    {canApprove && (
                      <Flex gap={2}>
                        <Button size="S" onClick={() => approve(s)} disabled={busy || !s.emailVerified}>
                          Approve
                        </Button>
                        <Button size="S" variant="danger-light" onClick={() => setRejecting(s)} disabled={busy}>
                          Reject
                        </Button>
                      </Flex>
                    )}
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        )}
        {pages > 1 && (
          <Flex gap={2} paddingTop={4} justifyContent="flex-end">
            <Button variant="tertiary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <Typography>{`Page ${page} of ${pages}`}</Typography>
            <Button variant="tertiary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
              Next
            </Button>
          </Flex>
        )}
      </Layouts.Content>
      <Dialog.Root open={rejecting !== null} onOpenChange={(open: boolean) => !open && setRejecting(null)}>
        {rejecting && (
          <ConfirmDialog onConfirm={reject} title="Reject this sign-up?">
            <Flex direction="column" alignItems="stretch" gap={2}>
              <Typography>{`${rejecting.email} will be deleted. They can sign up again with the same address.`}</Typography>
              <Typography textColor="neutral600">An account that has logged anything is never deleted here.</Typography>
            </Flex>
          </ConfirmDialog>
        )}
      </Dialog.Root>
    </Page.Main>
  );
};
