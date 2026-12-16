import React, { ReactNode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Outlet, Route, RouterProvider, Routes } from 'react-router-dom';
import './index.css';
import Layout from './components/Layout';
import { Toasts } from './lib/ui';
import Dashboard from './pages/Dashboard';
import QuotationList from './pages/QuotationList';
import QuotationForm from './pages/QuotationForm';
import QuotationView from './pages/QuotationView';
import DocumentViewer from './pages/DocumentViewer';
import SettingsPage from './pages/Settings';
import Login from './pages/Login';
import Privacy from './pages/Privacy';
import { api, AUTH_EVENT, session, Who } from './api';
import { AuthContext } from './lib/auth';
import { NavGuard } from './lib/nav';

/** Shows the login page until there is a token; any 401 from the API (or Logout) comes back here. */
function AuthGate({ children }: { children: ReactNode }) {
  const [who, setWho] = useState<Who | null>(() => (session.token() ? session.who() ?? { username: '', role: 'user' } : null));
  useEffect(() => { const out = () => setWho(null); window.addEventListener(AUTH_EVENT, out); return () => window.removeEventListener(AUTH_EVENT, out); }, []);
  // Ask the server who the token belongs to (after a reload, or if the stored role was changed by hand).
  useEffect(() => { if (who && session.token()) api.me().then((w) => { session.saveWho(w); setWho((cur) => (cur && cur.username === w.username && cur.role === w.role ? cur : w)); }).catch(() => {}); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [!!who]);
  return who ? <AuthContext.Provider value={who}>{children}</AuthContext.Provider> : <Login onLogin={setWho} />;
}

// Every page has its own URL, so browser Back/Forward and reload work everywhere. The data router is used for its
// navigation blocker (NavGuard: Back closes an open dialog first; unsaved changes ask before leaving).
// /privacy is public: it sits outside the login gate and outside Layout (which calls the API). The login page has no
// URL of its own (it is shown in place), so Back can never lead into it while logged in.
const router = createBrowserRouter([{
  element: <><NavGuard /><Outlet /></>,
  children: [
    { path: 'privacy', element: <Privacy /> },
    { path: '*', element: <AuthGate><AppRoutes /></AuthGate> },
  ],
}]);
createRoot(document.getElementById('root')!).render(
  <React.StrictMode><Toasts><RouterProvider router={router} /></Toasts></React.StrictMode>,
);

function AppRoutes() {
  return (<Routes>
    <Route element={<Layout />}>
      <Route index element={<Dashboard />} />
      <Route path="quotations" element={<QuotationList />} />
      <Route path="new" element={<QuotationForm />} />
      <Route path="edit/:id" element={<QuotationForm />} />
      <Route path="q/:id" element={<QuotationView />} />
      <Route path="quotations/:id/view" element={<DocumentViewer />} />
      <Route path="settings" element={<SettingsPage />} />
      <Route path="*" element={<div className="card p-10 text-center">Page not found.</div>} />
    </Route>
  </Routes>);
}
