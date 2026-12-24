/**
 * App shell, browser-local sample login, router, and shared UI utilities.
 */
(function () {
  const AUTH_KEY = 'petrochem_erp_session_v1';

  const DEMO_USERS = {
    'operator@petrochem.in': { name: 'R. Sharma', role: 'Operator', email: 'operator@petrochem.in' },
    'manager@petrochem.in': { name: 'V. Deshmukh', role: 'Manager', email: 'manager@petrochem.in' },
    'qc@petrochem.in': { name: 'S. Kulkarni', role: 'QC', email: 'qc@petrochem.in' },
    'admin@petrochem.in': { name: 'V. Deshmukh', role: 'Manager', email: 'admin@petrochem.in' }
  };

  let currentRoute = 'dashboard';
  let currentParams = {};
  let currentUser = null;

  // Pages each role may open; null = every page. A role that is not listed here gets nothing.
  // QC staff work only in the QC dashboard; operators do not see sales or QC.
  // The first page listed is where the role lands after signing in.
  const ROLE_ROUTES = {
    Manager: null,
    QC: ['qc'],
    Operator: ['dashboard', 'production-batch', 'purchases']
  };
  // Roles that see costs on the dashboard, batch details and QC pages.
  const COST_ROLES = ['Manager'];
  // Roles that do not get the "Reset Demo DB" button (it wipes everyone's data).
  const NO_RESET_ROLES = ['QC'];

  // Old routes that now live as a tab inside a combined module page.
  const ROUTE_ALIASES = {
    'receive-material': { route: 'purchases', params: { tab: 'grn' } }
  };

  const App = {
    views: {},

    // Screens add a function here to forget what they hold in memory (open draft, chosen dashboard…).
    // Called when someone signs in and when the demo is reset, so nothing leaks to the next user.
    sessionResets: [],

    getUser() {
      return currentUser;
    },

    /** Pages a role may open, or null when the role may open every page. */
    allowedRoutes(role) {
      if (!Object.keys(ROLE_ROUTES).includes(role)) return [];
      return ROLE_ROUTES[role] ? ROLE_ROUTES[role].slice() : null;
    },

    canAccess(route, user = currentUser) {
      const allowed = this.allowedRoutes(user && user.role);
      return !allowed || allowed.includes(route);
    },

    canSeeCosts(user = currentUser) {
      return Boolean(user) && COST_ROLES.includes(user.role);
    },

    homeRoute(user = currentUser) {
      const allowed = this.allowedRoutes(user && user.role);
      return (allowed && allowed[0]) || 'dashboard';
    },

    formatINR(val) {
      const n = Number(val) || 0;
      return '₹ ' + n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
    },

    /** Rupees with paise, for invoices and payments, where the figures must add up. */
    formatMoney(val) {
      return '₹ ' + (Number(val) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    },

    /** Tonnes: 2 decimals, or 3 when the quantity has odd kilograms. */
    formatMt(val) {
      const n = Number(val) || 0;
      return this.formatNum(n, Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? 2 : 3);
    },

    formatNum(val, decimals = 2) {
      const n = Number(val) || 0;
      return n.toLocaleString('en-IN', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
      });
    },

    esc(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    },

    toast(message, type = 'default') {
      const container = document.getElementById('toast-container');
      const el = document.createElement('div');
      el.className = `toast ${type}`;
      el.textContent = message;
      container.appendChild(el);
      setTimeout(() => {
        el.remove();
      }, 3400);
    },

    openModal(title, htmlContent, options = {}) {
      document.getElementById('modal-title').textContent = title;
      document.getElementById('modal-body').innerHTML = htmlContent;
      const dialog = document.querySelector('#modal-backdrop .modal-dialog');
      if (dialog) dialog.classList.toggle('wide', Boolean(options.wide));
      document.getElementById('modal-backdrop').classList.remove('hidden');
      return document.getElementById('modal-body');
    },

    todayISO() {
      return window.DB.today(); // the plant's date (India), not UTC
    },

    addDaysISO(iso, days) {
      const date = new Date(`${iso}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + Number(days || 0));
      return date.toISOString().slice(0, 10);
    },

    formatDate(iso) {
      if (!iso) return '—';
      const date = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
      if (Number.isNaN(date.getTime())) return String(iso);
      return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(/ /g, '\u00a0');
    },

    formatLakhs(val) {
      const n = Number(val) || 0;
      if (Math.abs(n) >= 1e7) return `₹ ${(n / 1e7).toFixed(2)} Cr`;
      if (Math.abs(n) >= 1e5) return `₹ ${(n / 1e5).toFixed(1)} L`;
      return this.formatINR(n);
    },

    /** Underlined module tabs, Zoho-style. tabs: [{ id, label, count? }] */
    subTabsHtml(tabs, activeId) {
      return `<div class="subtabs" role="tablist">${tabs
        .map((t) => `<button type="button" role="tab" class="subtab ${t.id === activeId ? 'active' : ''}" data-subtab="${this.esc(t.id)}" aria-selected="${t.id === activeId}">
            ${this.esc(t.label)}${t.count != null ? ` <span class="subtab-count">${this.esc(t.count)}</span>` : ''}
          </button>`)
        .join('')}</div>`;
    },

    closeModal() {
      document.getElementById('modal-backdrop').classList.add('hidden');
      document.getElementById('modal-body').innerHTML = '';
    },

    async navigate(route, params = {}) {
      if (ROUTE_ALIASES[route]) {
        params = { ...ROUTE_ALIASES[route].params, ...params };
        route = ROUTE_ALIASES[route].route;
      }
      if (!this.canAccess(route)) {
        // e.g. a QC user following a dashboard link: stay inside the pages that role may use.
        route = this.homeRoute();
        params = {};
      }
      currentRoute = route;
      currentParams = params;
      document.querySelectorAll('.nav-item').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.route === route);
      });

      if (this.closeMenus) this.closeMenus();
      // Close mobile sidebar if open
      document.getElementById('sidebar').classList.remove('open');

      const main = document.getElementById('main-content');
      const renderer = this.views[route];
      if (renderer) {
        try {
          await renderer(main, params);
        } catch (err) {
          console.error('View render error:', err);
          main.innerHTML = `<div class="card"><h3>Error rendering ${this.esc(route)}</h3><p class="form-error">${this.esc(err.message)}</p></div>`;
        }
      } else {
        main.innerHTML = '<div class="card">View not found.</div>';
      }
      this.refreshQcBadge();
    },

    /** Sidebar count of receipts and batches waiting for QC. */
    refreshQcBadge() {
      const badge = document.getElementById('nav-qc-count');
      if (!badge || !window.DB || typeof window.DB.qcPendingCounts !== 'function') return;
      try {
        const { total } = window.DB.qcPendingCounts();
        badge.textContent = total ? String(total) : '';
        badge.classList.toggle('hidden', !total);
      } catch (_) {
        badge.classList.add('hidden');
      }
    },

    refreshCurrent() {
      this.navigate(currentRoute, currentParams);
    }
  };

  window.App = App;

  function applySessionUI(user) {
    currentUser = user;
    document.getElementById('user-display-name').textContent = user.name;
    document.getElementById('user-display-role').textContent = user.role;
    document.getElementById('login-view').classList.add('hidden');
    document.getElementById('erp-shell').classList.remove('hidden');
    applyRoleNav(user);
    App.sessionResets.forEach((reset) => reset());
    App.navigate(App.homeRoute(user));
  }

  // Hide the pages, and the demo reset, that this role may not use.
  function applyRoleNav(user) {
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('hidden', !App.canAccess(btn.dataset.route, user));
    });
    document.getElementById('reset-db-btn').classList.toggle('hidden', NO_RESET_ROLES.includes(user.role));
  }

  function showLogin() {
    currentUser = null;
    localStorage.removeItem(AUTH_KEY);
    document.getElementById('erp-shell').classList.add('hidden');
    document.getElementById('login-view').classList.remove('hidden');
  }

  // The saved data cannot be read: let the user keep a copy, then start again from the demo.
  function showDamagedData(err) {
    document.getElementById('app-loading').innerHTML = `
      <div class="loading-card">
        <h3>Saved data cannot be opened</h3>
        <p>${App.esc(err.message)}</p>
        <p>Download a copy first if you may need it, then reset to start again with the demo data.</p>
        <div class="modal-actions" style="justify-content:center;">
          <button type="button" class="btn btn-outline" id="damaged-download">Download a copy</button>
          <button type="button" class="btn btn-danger" id="damaged-reset">Reset to demo data</button>
        </div>
      </div>`;
    document.getElementById('damaged-download').addEventListener('click', () => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([window.DB.savedData() || ''], { type: 'text/plain' }));
      link.download = 'petrochem-erp-damaged-data.txt';
      link.click();
    });
    document.getElementById('damaged-reset').addEventListener('click', () => {
      if (!confirm('Reset to the demo data? The damaged data will be removed from this browser.')) return;
      window.DB.discardSaved();
      window.location.reload();
    });
  }

  async function bootstrap() {
    try {
      await window.DB.init();
    } catch (err) {
      if (err.damaged) {
        showDamagedData(err);
        return;
      }
      document.getElementById('app-loading').innerHTML = `
        <div class="loading-card">
          <h3>Local Database Failed to Initialize</h3>
          <p>${App.esc(err.message)}</p>
          <p style="font-size:12px;color:#5b6472;">Start a local static server from this project folder with <code>npm start</code>, then open <code>http://localhost:8080</code>. The demo data stays in this browser.</p>
        </div>`;
      return;
    }

    document.getElementById('app-loading').classList.add('hidden');

    // Demo quick-fill buttons
    document.querySelectorAll('[data-demo-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const role = btn.dataset.demoRole;
        const emailInput = document.getElementById('login-email');
        const passInput = document.getElementById('login-password');
        const demoEmails = { Manager: 'manager@petrochem.in', QC: 'qc@petrochem.in', Operator: 'operator@petrochem.in' };
        emailInput.value = demoEmails[role] || demoEmails.Operator;
        passInput.value = 'petro123';
      });
    });

    // Login form
    document.getElementById('login-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const email = document.getElementById('login-email').value.trim().toLowerCase();
      const password = document.getElementById('login-password').value;
      const errBox = document.getElementById('login-error');

      if (!email || password !== 'petro123') {
        errBox.textContent = 'Invalid credentials. Use sample password "petro123" with any sample email.';
        errBox.classList.remove('hidden');
        return;
      }

      errBox.classList.add('hidden');
      const user = DEMO_USERS[email] || {
        name: email.split('@')[0],
        role: email.includes('manager') ? 'Manager' : /^qc[@.]|^quality/.test(email) ? 'QC' : 'Operator',
        email
      };
      localStorage.setItem(AUTH_KEY, JSON.stringify(user));
      applySessionUI(user);
    });

    // Sidebar nav
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        App.navigate(btn.dataset.route);
      });
    });

    // Mobile menu toggle
    document.getElementById('mobile-menu-btn').addEventListener('click', () => {
      document.getElementById('sidebar').classList.toggle('open');
    });

    // Logout
    document.getElementById('logout-btn').addEventListener('click', () => {
      showLogin();
    });

    // Reset Demo DB
    document.getElementById('reset-db-btn').addEventListener('click', async () => {
      if (confirm('Reset the demo? This discards changes made in this browser and rebuilds the sample plant history up to today.')) {
        try {
          await window.DB.reset();
          // QC report files belong to the QC records that were just wiped.
          if (App.QcFiles) App.QcFiles.clear().catch(() => {});
          App.sessionResets.forEach((reset) => reset());
          App.toast('Demo data rebuilt: plant history now runs up to today', 'success');
          App.refreshCurrent();
        } catch (err) {
          console.error('Database reset failed:', err);
          App.toast(`Database reset failed: ${err.message}`, 'error');
        }
      }
    });

    // Another tab saved the database (db.js has already reloaded it): refresh read-only screens and the QC count.
    window.addEventListener('erp-db-changed', () => {
      if (!currentUser) return;
      App.refreshQcBadge();
      const modalOpen = !document.getElementById('modal-backdrop').classList.contains('hidden');
      if (['dashboard', 'inventory', 'qc'].includes(currentRoute) && !modalOpen) App.refreshCurrent();
    });

    // Modal close handlers
    document.getElementById('modal-close-btn').addEventListener('click', App.closeModal);
    // Close on a click outside the window, but not when a text selection that began inside it ends there.
    let pressedOutside = false;
    document.getElementById('modal-backdrop').addEventListener('pointerdown', (e) => {
      pressedOutside = e.target.id === 'modal-backdrop';
    });
    document.getElementById('modal-backdrop').addEventListener('click', (e) => {
      if (pressedOutside && e.target.id === 'modal-backdrop') App.closeModal();
    });

    // The second click of a double-click never saves twice, or presses the button that has just appeared
    // under the pointer. detail counts quick clicks in one place. Mark other saving buttons with data-once.
    document.addEventListener('click', (e) => {
      if (e.detail > 1 && e.target.closest('.btn-primary, .btn-danger, [type="submit"], .row-actions button, [data-once]')) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);

    // Check existing session
    const savedSession = localStorage.getItem(AUTH_KEY);
    if (savedSession) {
      try {
        const user = JSON.parse(savedSession);
        if (user && Object.keys(ROLE_ROUTES).includes(user.role)) {
          applySessionUI(user);
          return;
        }
      } catch (_) { /* not a valid session: sign in again */ }
    }

    showLogin();
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})();
