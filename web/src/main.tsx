import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './styles.css';
import { DataProvider } from './data/DataContext';
import { ThemeProvider } from './theme';
import { Shell } from './ui/Shell';
import { Today } from './pages/Today';
import { Food, FoodDay } from './pages/Food';
import { Progress } from './pages/Progress';
import { Gym, GymSession } from './pages/Gym';
import { Plan } from './pages/Plan';
import { Settings } from './pages/Settings';

function NotFound() {
  return <p className="empty">There’s no page here.</p>;
}

const router = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { path: '/', element: <Today /> },
      { path: '/food', element: <Food /> },
      { path: '/food/:date', element: <FoodDay /> },
      { path: '/progress', element: <Progress /> },
      { path: '/gym', element: <Gym /> },
      { path: '/gym/:id', element: <GymSession /> },
      { path: '/plan', element: <Plan /> },
      { path: '/settings', element: <Settings /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <DataProvider>
        <RouterProvider router={router} />
      </DataProvider>
    </ThemeProvider>
  </StrictMode>,
);
