import React, { ReactNode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import './index.css';
import Layout from './components/Layout';
import { Toasts } from './lib/ui';
import Dashboard from './pages/Dashboard';
import QuotationList from './pages/QuotationList';
import QuotationForm from './pages/QuotationForm';
import QuotationView from './pages/QuotationView';
import SettingsPage from './pages/Settings';
import Login from './pages/Login';
import { AUTH_EVENT, session } from './api';

/** Shows the login page until there is a token; any 401 from the API (or Logout) comes back here. */
function AuthGate({ children }: { children: ReactNode }) {
  const [in_, setIn] = useState(() => !!session.token());
  useEffect(() => { const out = () => setIn(false); window.addEventListener(AUTH_EVENT, out); return () => window.removeEventListener(AUTH_EVENT, out); }, []);
  return in_ ? <>{children}</> : <Login onLogin={() => setIn(true)} />;
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode><Toasts><AuthGate><BrowserRouter><Routes>
    <Route element={<Layout />}>
      <Route index element={<Dashboard />} />
      <Route path="quotations" element={<QuotationList />} />
      <Route path="new" element={<QuotationForm />} />
      <Route path="edit/:id" element={<QuotationForm />} />
      <Route path="q/:id" element={<QuotationView />} />
      <Route path="settings" element={<SettingsPage />} />
      <Route path="*" element={<div className="card p-10 text-center">Page not found.</div>} />
    </Route>
  </Routes></BrowserRouter></AuthGate></Toasts></React.StrictMode>,
);
