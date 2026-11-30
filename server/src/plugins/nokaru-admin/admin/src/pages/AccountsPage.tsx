import { ConfirmDialog, Layouts, Page, useFetchClient, useNotification, useRBAC } from '@strapi/admin/strapi-admin';
import { Badge, Box, Button, Dialog, Field, Flex, Grid, Table, Tbody, Td, Th, Thead, TextInput, Tr, Typography } from '@strapi/design-system';
import * as React from 'react';

import { PageNav } from '../components/PageNav';
import { PERMISSIONS } from '../permissions';

/** The lookup's answer (plugin server/services/accounts.ts): state and counts, nothing else. */
type Account = {
  documentId: string;
  roles: string[];
  emailVerified: boolean;
  banned: boolean;
  lockedUntil: string | null;
  twoFactorEnabled: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  sessions: number;
  connectedApps: number;
};
type App = { id: string; clientHost: string; verified: boolean; scopes: string[]; connectedAt: string; lastUsedAt: string | null };
type Action = 'sign-out' | 'disconnect-apps' | 'resend-verification' | 'unlock';

const ACTIONS: Record<Action, { label: string; confirm?: string; done: string }> = {
  'sign-out': { label: 'Sign out everywhere', confirm: 'Every session of this account ends. They sign in again with their password.', done: 'Signed out everywhere.' },
  'disconnect-apps': { label: 'Disconnect apps', confirm: 'Every connected app (Claude) loses access at once.', done: 'Apps disconnected.' },
  'resend-verification': { label: 'Resend verification email', done: 'Verification email sent.' },
  unlock: { label: 'Unlock sign-in', done: 'Sign-in unlocked.' },
};

/** The status of a failed request, when the server answered (Strapi's FetchError carries it). */
const statusOf = (error: unknown): number | undefined => {
  const e = error as { status?: number; response?: { status?: number; data?: { error?: { status?: number } } } };
  return e?.status ?? e?.response?.status ?? e?.response?.data?.error?.status;
};

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');

const Fact = ({ label, value }: { label: string; value: string }) => (
  <Box>
    <Typography variant="sigma" textColor="neutral600">
      {label}
    </Typography>
    <Box paddingTop={1}>
      <Typography>{value}</Typography>
    </Box>
  </Box>
);

/**
 * Accounts: one account by its exact address, never a search or a list. The address goes in a POST
 * body, never a URL. Its state and counts only: no health data, IPs or tokens. Every lookup and action
 * is audited on the server. Values are rendered as React text; no link is built from data.
 */
export const AccountsPage = () => {
  const { post, get } = useFetchClient();
  const { toggleNotification } = useNotification();
  const {
    isLoading: loadingRbac,
    allowedActions: { canRead, canManage },
  } = useRBAC({ read: PERMISSIONS.accountsRead, manage: PERMISSIONS.accountsManage });

  const [email, setEmail] = React.useState('');
  const [account, setAccount] = React.useState<Account | null>(null);
  const [apps, setApps] = React.useState<App[]>([]);
  const [appsFailed, setAppsFailed] = React.useState(false);
  // 'missing': no account has the address (404); 'failed': the lookup itself failed (an expired session, a server error)
  const [lookupError, setLookupError] = React.useState<'missing' | 'failed' | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [confirming, setConfirming] = React.useState<Action | null>(null);

  const loadApps = async (documentId: string) => {
    try {
      const { data } = await get<{ data: App[] }>(`/nokaru-admin/accounts/${documentId}/connected-apps`);
      setApps(data.data);
      setAppsFailed(false);
    } catch {
      // Not "no apps": the read failed, so say so rather than show an empty list
      setApps([]);
      setAppsFailed(true);
    }
  };

  const lookup = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    setLookupError(null);
    try {
      const { data } = await post<{ data: Account }>('/nokaru-admin/accounts/lookup', { email: email.trim() });
      setAccount(data.data);
      await loadApps(data.data.documentId);
    } catch (error) {
      setAccount(null);
      setApps([]);
      setAppsFailed(false);
      setLookupError(statusOf(error) === 404 ? 'missing' : 'failed');
    }
    setBusy(false);
  };

  const run = async (action: Action) => {
    if (!account) return;
    setBusy(true);
    try {
      const { data } = await post<{ data: Account }>(`/nokaru-admin/accounts/${account.documentId}/${action}`);
      setAccount(data.data);
      await loadApps(data.data.documentId);
      toggleNotification({ type: 'success', message: ACTIONS[action].done });
    } catch {
      toggleNotification({ type: 'warning', message: 'That didn’t work. Look the account up again and retry.' });
    }
    setConfirming(null);
    setBusy(false);
  };

  if (loadingRbac) return <Page.Loading />;
  if (!canRead) return <Page.NoPermissions />;

  const locked = account?.lockedUntil ? new Date(account.lockedUntil).getTime() > Date.now() : false;
  const available: Action[] = account
    ? (['sign-out', 'disconnect-apps', 'resend-verification', 'unlock'] as Action[]).filter(
        (a) => (a !== 'resend-verification' || !account.emailVerified) && (a !== 'unlock' || locked)
      )
    : [];

  return (
    <Page.Main>
      <Page.Title>Accounts</Page.Title>
      <Layouts.Header title="Accounts" subtitle="Find one account by its exact email address" />
      <Layouts.Content>
        <PageNav />
        <Box background="neutral0" hasRadius shadow="tableShadow" padding={5}>
          <form onSubmit={lookup}>
            <Flex gap={2} alignItems="flex-end">
              <Box style={{ flex: 1 }}>
                <Field.Root name="email">
                  <Field.Label>Email address</Field.Label>
                  <TextInput
                    type="email"
                    autoComplete="off"
                    value={email}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)}
                  />
                </Field.Root>
              </Box>
              <Button type="submit" disabled={busy || !email.trim()}>
                Look up
              </Button>
            </Flex>
          </form>
          {lookupError && (
            <Box paddingTop={3}>
              <Typography textColor={lookupError === 'missing' ? 'neutral600' : 'danger600'}>
                {lookupError === 'missing' ? 'No account has exactly that address.' : 'Couldn’t look that up. Try again.'}
              </Typography>
            </Box>
          )}
        </Box>

        {account && (
          <Box paddingTop={4}>
            <Box background="neutral0" hasRadius shadow="tableShadow" padding={5}>
              <Flex gap={2} paddingBottom={4} wrap="wrap">
                {account.roles.map((r) => (
                  <Badge key={r}>{r}</Badge>
                ))}
                {account.banned && <Badge>Banned</Badge>}
                {locked && <Badge>Locked</Badge>}
              </Flex>
              <Grid.Root gap={4}>
                <Grid.Item col={3} s={6} direction="column" alignItems="stretch">
                  <Fact label="Email verified" value={account.emailVerified ? 'Yes' : 'Not yet'} />
                </Grid.Item>
                <Grid.Item col={3} s={6} direction="column" alignItems="stretch">
                  <Fact label="Two-step sign-in" value={account.twoFactorEnabled ? 'On' : 'Off'} />
                </Grid.Item>
                <Grid.Item col={3} s={6} direction="column" alignItems="stretch">
                  <Fact label="Signed up" value={when(account.createdAt)} />
                </Grid.Item>
                <Grid.Item col={3} s={6} direction="column" alignItems="stretch">
                  <Fact label="Last sign-in" value={when(account.lastSignInAt)} />
                </Grid.Item>
                <Grid.Item col={3} s={6} direction="column" alignItems="stretch">
                  <Fact label="Active sessions" value={String(account.sessions)} />
                </Grid.Item>
                <Grid.Item col={3} s={6} direction="column" alignItems="stretch">
                  <Fact label="Connected apps" value={String(account.connectedApps)} />
                </Grid.Item>
                {locked && (
                  <Grid.Item col={3} s={6} direction="column" alignItems="stretch">
                    <Fact label="Locked until" value={when(account.lockedUntil)} />
                  </Grid.Item>
                )}
              </Grid.Root>
              {canManage && available.length > 0 && (
                <Flex gap={2} paddingTop={5} wrap="wrap">
                  {available.map((a) => (
                    <Button
                      key={a}
                      variant={ACTIONS[a].confirm ? 'danger-light' : 'secondary'}
                      disabled={busy}
                      onClick={() => (ACTIONS[a].confirm ? setConfirming(a) : run(a))}
                    >
                      {ACTIONS[a].label}
                    </Button>
                  ))}
                </Flex>
              )}
            </Box>

            {appsFailed && (
              <Box paddingTop={4}>
                <Typography textColor="danger600">Couldn’t load the connected apps. Look the account up again.</Typography>
              </Box>
            )}

            {apps.length > 0 && (
              <Box paddingTop={4}>
                <Typography variant="delta">Connected apps</Typography>
                <Box paddingTop={2}>
                  <Table colCount={3} rowCount={apps.length + 1}>
                    <Thead>
                      <Tr>
                        <Th>
                          <Typography variant="sigma">App</Typography>
                        </Th>
                        <Th>
                          <Typography variant="sigma">Connected</Typography>
                        </Th>
                        <Th>
                          <Typography variant="sigma">Last used</Typography>
                        </Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {apps.map((app) => (
                        <Tr key={app.id}>
                          <Td>
                            <Typography>{`${app.clientHost}${app.verified ? '' : ' (not verified)'}`}</Typography>
                          </Td>
                          <Td>
                            <Typography>{when(app.connectedAt)}</Typography>
                          </Td>
                          <Td>
                            <Typography>{when(app.lastUsedAt)}</Typography>
                          </Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                </Box>
              </Box>
            )}
          </Box>
        )}
      </Layouts.Content>
      <Dialog.Root open={confirming !== null} onOpenChange={(open: boolean) => !open && setConfirming(null)}>
        {confirming && (
          <ConfirmDialog onConfirm={() => run(confirming)} title={`${ACTIONS[confirming].label}?`}>
            <Typography>{ACTIONS[confirming].confirm ?? ''}</Typography>
          </ConfirmDialog>
        )}
      </Dialog.Root>
    </Page.Main>
  );
};
