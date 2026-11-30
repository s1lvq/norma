import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { EasterEggs } from './components/EasterEggs.tsx';
import { NotFoundPage } from './components/NotFoundPage.tsx';
import './index.css';

// The app lives at BASE_URL only; anything else is a 404 (GitHub Pages serves 404.html, a copy of index.html).
function isAppRoute(pathname: string): boolean {
  const base = import.meta.env.BASE_URL.replace(/\/+$/, '');
  const path = pathname.replace(/\/+$/, '');
  return path === base || path === `${base}/index.html`;
}

createRoot(document.getElementById('root')!).render(
  <>
    {isAppRoute(window.location.pathname) ? <App /> : <NotFoundPage />}
    <EasterEggs />
  </>
);
