import React from 'react';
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

createRoot(document.getElementById('root')!).render(
  <React.StrictMode><Toasts><BrowserRouter><Routes>
    <Route element={<Layout />}>
      <Route index element={<Dashboard />} />
      <Route path="quotations" element={<QuotationList />} />
      <Route path="new" element={<QuotationForm />} />
      <Route path="edit/:id" element={<QuotationForm />} />
      <Route path="q/:id" element={<QuotationView />} />
      <Route path="settings" element={<SettingsPage />} />
      <Route path="*" element={<div className="card p-10 text-center">Page not found.</div>} />
    </Route>
  </Routes></BrowserRouter></Toasts></React.StrictMode>,
);
