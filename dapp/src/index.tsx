import ReactDOM from 'react-dom/client';
import { initApp } from 'lib';
import { App } from './App';
import { isFramed, showFramedNotice } from './frameGuard';
import { config } from './initConfig';

// Inside another site's frame nothing of the app starts (sixth audit, A6-FRK-07).
if (isFramed()) {
  showFramedNotice(document.getElementById('root')!);
} else {
  initApp(config).then(() => {
    ReactDOM.createRoot(document.getElementById('root')!).render(<App />);
  });
}
