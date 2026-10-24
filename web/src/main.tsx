import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import { App } from './App';
import { UserProvider } from './hooks/useCurrentUser';
import { PhoneLayout } from './components/PhoneFrame';
import { applyTheme, readTheme } from './hooks/useTheme';

applyTheme(readTheme());

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <UserProvider>
        <PhoneLayout>
          <App />
        </PhoneLayout>
      </UserProvider>
    </BrowserRouter>
  </StrictMode>,
);
