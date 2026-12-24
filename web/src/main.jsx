import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import '../../css/styles.css';
import App from './App.jsx';

// The second click of a double-click never saves twice, or presses the button that has just appeared
// under the pointer. detail counts quick clicks in one place. Mark other saving buttons with data-once.
document.addEventListener('click', (e) => {
  if (e.detail > 1 && e.target.closest('.btn-primary, .btn-danger, [type="submit"], .row-actions button, [data-once]')) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}, true);

createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>);
