import { Flex, Typography } from '@strapi/design-system';
import { NavLink } from 'react-router-dom';

import { pluginId } from '../pluginId';

/**
 * The pages of the Nokaru area. Absolute paths under the admin's router (a relative one would
 * resolve against the page it's on), and fixed: no link is built from data.
 */
const PAGES = [
  { to: `/plugins/${pluginId}`, label: 'Sign-ups', end: true },
  { to: `/plugins/${pluginId}/stats`, label: 'Stats', end: false },
  { to: `/plugins/${pluginId}/accounts`, label: 'Accounts', end: false },
] as const;

export const PageNav = () => (
  <Flex gap={4} paddingBottom={4}>
    {PAGES.map((p) => (
      <NavLink key={p.to} end={p.end} to={p.to} style={({ isActive }) => ({ fontWeight: isActive ? 700 : 400, textDecoration: 'none' })}>
        <Typography textColor="primary600">{p.label}</Typography>
      </NavLink>
    ))}
  </Flex>
);
