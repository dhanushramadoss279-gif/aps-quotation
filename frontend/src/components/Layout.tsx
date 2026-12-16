import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { FilePlus2, LayoutDashboard, List, LogOut, Settings, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, session } from '../api';
import { useAuth } from '../lib/auth';
import { ThemeToggle } from '../lib/theme';
import { BackButton } from '../lib/nav';
import { hasBackButton } from '../lib/navLogic';

export default function Layout() {
  const [logo, setLogo] = useState(''); const me = useAuth(); const { pathname } = useLocation();
  useEffect(() => { api.settings().then((s) => setLogo(s.company.logo)).catch(() => {}); }, []);
  const link = ({ isActive }: { isActive: boolean }) => `flex items-center gap-2 px-3 py-2 rounded-lg text-sm whitespace-nowrap ${isActive ? 'bg-white/15 text-white' : 'text-white/75 hover:bg-white/10'}`;
  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-brand text-white sticky top-0 z-30 border-b border-white/10">
        <div className="max-w-6xl mx-auto px-3 sm:px-6 py-2 flex items-center gap-3 flex-wrap">
          <NavLink to="/" className="flex items-center gap-3 mr-2"><span className="bg-white rounded-md p-1 w-12 h-10 flex items-center justify-center">{logo && <img src={logo} alt="APS Fabrication" className="max-h-full max-w-full object-contain" />}</span>
            <span className="leading-tight"><b className="block">APS Fabrication</b><span className="text-[11px] text-white/60">Quotation Generator (demo)</span></span></NavLink>
          <nav className="flex gap-1 overflow-x-auto ml-auto">
            <NavLink to="/" end className={link}><LayoutDashboard size={16} />Dashboard</NavLink>
            <NavLink to="/new" className={link}><FilePlus2 size={16} />New Quotation</NavLink>
            <NavLink to="/quotations" className={link}><List size={16} />All Quotations</NavLink>
            <NavLink to="/settings" className={link}><Settings size={16} />Settings</NavLink>
            <ThemeToggle showLabel className="flex items-center gap-2 px-3 py-2 text-sm whitespace-nowrap text-white/75 hover:text-white cursor-pointer rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-gold" />
            <span className="flex items-center gap-1.5 px-2 py-1 text-sm whitespace-nowrap text-white/90" title={me.isAdmin ? 'Admin: can also delete quotations' : 'User: can do everything except delete quotations'}><UserRound size={16} />{me.username}<span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${me.isAdmin ? 'bg-gold text-on-gold' : 'bg-white/20 text-white'}`}>{me.role}</span></span>
            <button type="button" onClick={session.logout} className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm whitespace-nowrap text-white/75 hover:bg-white/10"><LogOut size={16} />Logout</button>
          </nav>
        </div>
      </header>
      <main className="flex-1 max-w-6xl w-full mx-auto p-3 sm:p-6">{hasBackButton(pathname) && <div className="mb-3"><BackButton /></div>}<Outlet /></main>
    </div>
  );
}
