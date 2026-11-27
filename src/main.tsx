import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { migrateLegacyBrowserStorage } from './engine/storageMigration.ts';
import './index.css';

migrateLegacyBrowserStorage();
registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(<App />);
