import { Link, NavLink, Route, Routes } from 'react-router-dom';
import Landing from './pages/Landing';
import Sim from './pages/Sim';
import Drive from './pages/Drive';
import Ops from './pages/Ops';
import { ModeBadge } from './components/ModeBadge';

export const DISCLAIMER = 'Research prototype. Does not replace safe driving, speed limits, road signs or emergency services.';

export default function App() {
  const nav = 'rounded-lg px-3 py-1.5 text-sm font-medium text-neutral-300 hover:bg-neutral-800';
  const active = ({ isActive }: { isActive: boolean }) => (isActive ? `${nav} bg-neutral-800 text-white` : nav);
  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b border-neutral-800 bg-neutral-950/95 px-3 py-2 backdrop-blur">
        <Link to="/" className="mr-2 text-lg font-black tracking-tight">
          <span className="text-red-500">Brake</span> Wave
        </Link>
        <nav className="flex flex-wrap gap-1">
          <NavLink to="/sim" className={active}>Simulator</NavLink>
          <NavLink to="/drive" className={active}>Drive</NavLink>
          <NavLink to="/ops" className={active}>Ops</NavLink>
        </nav>
        <div className="ml-auto"><ModeBadge /></div>
      </header>
      <main className="flex-1">
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/sim" element={<Sim />} />
          <Route path="/drive" element={<Drive />} />
          <Route path="/ops" element={<Ops />} />
          <Route path="*" element={<div className="p-8">Page not found. <Link className="underline" to="/">Home</Link></div>} />
        </Routes>
      </main>
      <footer className="border-t border-neutral-800 bg-neutral-950 px-3 py-2 text-center text-xs text-neutral-400" data-testid="disclaimer">
        ⚠️ {DISCLAIMER}
      </footer>
    </div>
  );
}
