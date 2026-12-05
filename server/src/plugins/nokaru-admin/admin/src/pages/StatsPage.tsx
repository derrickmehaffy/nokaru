import { Layouts, Page, useFetchClient, useRBAC } from '@strapi/admin/strapi-admin';
import { Box, Button, Flex, Grid, Table, Tbody, Td, Th, Thead, Tr, Typography } from '@strapi/design-system';
import * as React from 'react';

import { PageNav } from '../components/PageNav';
import { PERMISSIONS } from '../permissions';

type Day = { date: string; count: number };
/** The server's answer (plugin server/services/stats.ts): aggregates only, nothing per user. */
type Stats = {
  generatedAt: string;
  range: string;
  users: { total: number; byRole: Record<string, number> };
  signupsPerWeek: Array<{ week: string; count: number }>;
  weeklyActiveUsers: number;
  mealsPerDay: Day[];
  weighInsPerDay: Day[];
  failedEstimatesPerDay: Day[];
  estimatorPerDay: Array<{ date: string; calls: number; costUsd: number }>;
  estimatorMonth: { spentUsd: number; budgetUsd: number };
  errors5xx: { since: string; total: number; byRoute: Array<{ status: number; method: string; route: string; count: number }> };
};

const RANGES = [
  { value: '4w', label: '4 weeks' },
  { value: '12w', label: '12 weeks' },
  { value: '26w', label: '26 weeks' },
] as const;
type Range = (typeof RANGES)[number]['value'];

const Tile = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <Box background="neutral0" hasRadius shadow="tableShadow" padding={5}>
    <Typography variant="sigma" textColor="neutral600">
      {label}
    </Typography>
    <Box paddingTop={2}>
      <Typography variant="alpha">{value}</Typography>
    </Box>
    {hint && (
      <Typography variant="pi" textColor="neutral600">
        {hint}
      </Typography>
    )}
  </Box>
);

/** A small bar chart: one bar per point, its height relative to the largest. Text labels only. */
const Bars = ({ title, points }: { title: string; points: Array<{ label: string; value: number }> }) => {
  const max = Math.max(1, ...points.map((p) => p.value));
  const total = points.reduce((n, p) => n + p.value, 0);
  const summary = `${title}: ${points.map((p) => `${p.label} ${p.value}`).join(', ')}`;
  return (
    <Box background="neutral0" hasRadius shadow="tableShadow" padding={5}>
      <Flex justifyContent="space-between" gap={2}>
        <Typography variant="delta">{title}</Typography>
        <Typography variant="pi" textColor="neutral600">{`Total ${total}`}</Typography>
      </Flex>
      <Flex alignItems="flex-end" gap={1} paddingTop={4} style={{ height: 120 }} role="img" aria-label={summary}>
        {points.map((p) => (
          <Box
            key={p.label}
            title={`${p.label}: ${p.value}`}
            background="primary500"
            hasRadius
            style={{ flex: 1, minWidth: 2, height: `${Math.max(p.value ? 4 : 1, (p.value / max) * 100)}%`, opacity: p.value ? 1 : 0.25 }}
          />
        ))}
      </Flex>
      <Flex justifyContent="space-between" paddingTop={1}>
        <Typography variant="pi" textColor="neutral500">
          {points[0]?.label ?? ''}
        </Typography>
        <Typography variant="pi" textColor="neutral500">
          {points[points.length - 1]?.label ?? ''}
        </Typography>
      </Flex>
    </Box>
  );
};

/**
 * Stats: anonymous aggregates over fixed windows (the server caches them for 5 minutes). Every value
 * is rendered as React text; nothing is injected as HTML and no link is built from data.
 */
export const StatsPage = () => {
  const { get } = useFetchClient();
  const {
    isLoading: loadingRbac,
    allowedActions: { canRead },
  } = useRBAC({ read: PERMISSIONS.statsRead });
  const [range, setRange] = React.useState<Range>('12w');
  const [stats, setStats] = React.useState<Stats | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (!canRead) return;
    let live = true;
    get<{ data: Stats }>(`/nokaru-admin/stats?range=${range}`)
      .then(({ data }) => {
        if (!live) return;
        setStats(data.data);
        setFailed(false);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [get, range, canRead]);

  if (loadingRbac) return <Page.Loading />;
  if (!canRead) return <Page.NoPermissions />;
  if (failed) return <Page.Error />;
  if (!stats) return <Page.Loading />;

  const roles = stats.users.byRole;
  const days = (series: Day[]) => series.map((d) => ({ label: d.date.slice(5), value: d.count }));
  const spend = stats.estimatorMonth;
  const updated = new Date(stats.generatedAt).toLocaleTimeString(undefined, { timeStyle: 'short' });
  const errorsSince = new Date(stats.errors5xx.since).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <Page.Main>
      <Page.Title>Stats</Page.Title>
      <Layouts.Header
        title="Stats"
        subtitle={`Anonymous totals, updated ${updated} (refreshed every 5 minutes)`}
        primaryAction={
          <Flex gap={2}>
            {RANGES.map((r) => (
              <Button key={r.value} variant={r.value === range ? 'default' : 'tertiary'} onClick={() => setRange(r.value)}>
                {r.label}
              </Button>
            ))}
          </Flex>
        }
      />
      <Layouts.Content>
        <PageNav />
        <Grid.Root gap={4}>
          <Grid.Item direction="column" alignItems="stretch" col={3} s={6} xs={12}>
            <Tile label="Users" value={String(stats.users.total)} hint={`${roles.Member ?? 0} members, ${roles.Pending ?? 0} waiting`} />
          </Grid.Item>
          <Grid.Item direction="column" alignItems="stretch" col={3} s={6} xs={12}>
            <Tile label="Active this week" value={String(stats.weeklyActiveUsers)} hint="Signed in during the last 7 days" />
          </Grid.Item>
          <Grid.Item direction="column" alignItems="stretch" col={3} s={6} xs={12}>
            <Tile label="Estimator this month" value={`$${spend.spentUsd.toFixed(2)}`} hint={`of $${spend.budgetUsd.toFixed(2)} budget`} />
          </Grid.Item>
          <Grid.Item direction="column" alignItems="stretch" col={3} s={6} xs={12}>
            <Tile label="Server errors" value={String(stats.errors5xx.total)} hint={`since ${errorsSince}`} />
          </Grid.Item>
          <Grid.Item direction="column" alignItems="stretch" col={6} s={12}>
            <Bars title="Sign-ups per week" points={stats.signupsPerWeek.map((w) => ({ label: w.week.slice(5), value: w.count }))} />
          </Grid.Item>
          <Grid.Item direction="column" alignItems="stretch" col={6} s={12}>
            <Bars title="Estimator calls per day" points={stats.estimatorPerDay.map((d) => ({ label: d.date.slice(5), value: d.calls }))} />
          </Grid.Item>
          <Grid.Item direction="column" alignItems="stretch" col={4} s={12}>
            <Bars title="Meals logged per day" points={days(stats.mealsPerDay)} />
          </Grid.Item>
          <Grid.Item direction="column" alignItems="stretch" col={4} s={12}>
            <Bars title="Weigh-ins per day" points={days(stats.weighInsPerDay)} />
          </Grid.Item>
          <Grid.Item direction="column" alignItems="stretch" col={4} s={12}>
            <Bars title="Failed estimates per day" points={days(stats.failedEstimatesPerDay)} />
          </Grid.Item>
        </Grid.Root>
        {stats.errors5xx.byRoute.length > 0 && (
          <Box paddingTop={6}>
            <Typography variant="delta">Server errors by route</Typography>
            <Box paddingTop={2}>
              <Table colCount={3} rowCount={stats.errors5xx.byRoute.length + 1}>
                <Thead>
                  <Tr>
                    <Th>
                      <Typography variant="sigma">Status</Typography>
                    </Th>
                    <Th>
                      <Typography variant="sigma">Route</Typography>
                    </Th>
                    <Th>
                      <Typography variant="sigma">Count</Typography>
                    </Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {stats.errors5xx.byRoute.map((r) => (
                    <Tr key={`${r.status} ${r.method} ${r.route}`}>
                      <Td>
                        <Typography>{r.status ? String(r.status) : ''}</Typography>
                      </Td>
                      <Td>
                        <Typography>{`${r.method} ${r.route}`.trim()}</Typography>
                      </Td>
                      <Td>
                        <Typography>{String(r.count)}</Typography>
                      </Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            </Box>
          </Box>
        )}
      </Layouts.Content>
    </Page.Main>
  );
};
