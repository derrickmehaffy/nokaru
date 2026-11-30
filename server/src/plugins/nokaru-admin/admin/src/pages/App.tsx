import { Page } from '@strapi/admin/strapi-admin';
import { Route, Routes } from 'react-router-dom';

import { SignupsPage } from './SignupsPage';
import { StatsPage } from './StatsPage';

export const App = () => (
  <Routes>
    <Route index element={<SignupsPage />} />
    <Route path="stats" element={<StatsPage />} />
    <Route path="*" element={<Page.Error />} />
  </Routes>
);
