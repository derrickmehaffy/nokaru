import { Flex, Typography } from '@strapi/design-system';
import { NavLink } from 'react-router-dom';

const style = ({ isActive }: { isActive: boolean }) => ({ fontWeight: isActive ? 700 : 400, textDecoration: 'none' });

/**
 * The pages of the Nokaru area. Absolute paths under the admin's router (a relative one would
 * resolve against the page it's on), written out as literals: no link is built from anything, which
 * tests/lint/nokaru-admin-ui.test.ts checks.
 */
export const PageNav = () => (
  <Flex gap={4} paddingBottom={4}>
    <NavLink end to="/plugins/nokaru-admin" style={style}>
      <Typography textColor="primary600">Sign-ups</Typography>
    </NavLink>
    <NavLink to="/plugins/nokaru-admin/stats" style={style}>
      <Typography textColor="primary600">Stats</Typography>
    </NavLink>
    <NavLink to="/plugins/nokaru-admin/accounts" style={style}>
      <Typography textColor="primary600">Accounts</Typography>
    </NavLink>
    <NavLink to="/plugins/nokaru-admin/notices" style={style}>
      <Typography textColor="primary600">Notices</Typography>
    </NavLink>
  </Flex>
);
