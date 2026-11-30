import { Page } from '@strapi/admin/strapi-admin';
import { Route, Routes } from 'react-router-dom';

import { SignupsPage } from './SignupsPage';

export const App = () => (
  <Routes>
    <Route index element={<SignupsPage />} />
    <Route path="*" element={<Page.Error />} />
  </Routes>
);
