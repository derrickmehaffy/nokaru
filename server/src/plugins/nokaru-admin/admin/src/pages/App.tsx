import { Page } from '@strapi/admin/strapi-admin';
import { Route, Routes } from 'react-router-dom';

import { AccountsPage } from './AccountsPage';
import { NoticesPage } from './NoticesPage';
import { SignupsPage } from './SignupsPage';
import { StatsPage } from './StatsPage';

export const App = () => (
  <Routes>
    <Route index element={<SignupsPage />} />
    <Route path="stats" element={<StatsPage />} />
    <Route path="accounts" element={<AccountsPage />} />
    <Route path="notices" element={<NoticesPage />} />
    <Route path="*" element={<Page.Error />} />
  </Routes>
);
