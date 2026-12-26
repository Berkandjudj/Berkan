import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

// iOS verkleinert bei offener Tastatur nur den sichtbaren Ausschnitt. Die App folgt ihm.
const vv = window.visualViewport;
const fit = () => {
  document.documentElement.style.setProperty('--app-height', `${vv?.height ?? window.innerHeight}px`);
  document.documentElement.style.setProperty('--app-top', `${vv?.offsetTop ?? 0}px`);
};
fit();
vv?.addEventListener('resize', fit);
vv?.addEventListener('scroll', fit);
window.addEventListener('resize', fit);

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
