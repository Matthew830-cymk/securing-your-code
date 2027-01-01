/* ==========================================================================
   Sackious Ventures — Core Application Controller
   Shared cloud data · Individual logins & roles · Daily/Weekly/Monthly/Yearly Reports
   ========================================================================== */

(function () {
  const { icon, brandLogo, googleMark, appleMark } = window.SVIcons;
  const { mediaHTML } = window.SVBottleArt;
  const D = window.SVData;

  const STORAGE_KEY = 'sv_business_state_v1'; // records saved by the old single-device version
  const PREFS_KEY = 'sv_device_prefs_v1';
  const Cloud = window.SVCloud;
  const DEVICE_PREFS = ['theme', 'activeTab', 'activeDivisionId', 'viewMode', 'period', 'branchId'];
  const ROLE_LABELS = { owner: 'Owner', manager: 'Manager', counter_staff: 'Counter Staff' };

  // Escape HTML safely
  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Currency formatter for Ghana Cedis
  function fmtGHS(n, showDecimals = true) {
    const num = Number(n || 0);
    return num.toLocaleString('en-GH', {
      minimumFractionDigits: showDecimals ? 2 : 0,
      maximumFractionDigits: showDecimals ? 2 : 0
    });
  }

  function isoDateInput(d = new Date()) {
    const dt = new Date(d);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function getWeekBounds(dateObj) {
    const d = new Date(dateObj);
    const day = d.getDay(); // 0 Sun..6 Sat
    const diffToMon = (day === 0 ? -6 : 1 - day);
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diffToMon, 0, 0, 0, 0);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 23, 59, 59, 999);
    return { start, end };
  }

  function filterSalesByPeriod(sales, period, refDateStr) {
    const ref = refDateStr ? new Date(refDateStr + 'T12:00:00') : new Date();
    const { start: wkStart, end: wkEnd } = getWeekBounds(ref);
    return sales.filter(s => {
      const dt = new Date(s.timestamp);
      if (period === 'daily') return sameDay(dt, ref);
      if (period === 'weekly') return dt >= wkStart && dt <= wkEnd;
      if (period === 'monthly') return dt.getFullYear() === ref.getFullYear() && dt.getMonth() === ref.getMonth();
      if (period === 'yearly') return dt.getFullYear() === ref.getFullYear();
      return true;
    });
  }

  function periodLabel(period, refDateStr) {
    const ref = refDateStr ? new Date(refDateStr + 'T12:00:00') : new Date();
    if (period === 'daily') {
      return sameDay(ref, new Date())
        ? `Today · ${ref.toLocaleDateString('en-GH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}`
        : ref.toLocaleDateString('en-GH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    }
    if (period === 'weekly') {
      const { start, end } = getWeekBounds(ref);
      return `${start.toLocaleDateString('en-GH', { day: 'numeric', month: 'short' })} – ${end.toLocaleDateString('en-GH', { day: 'numeric', month: 'short', year: 'numeric' })}`;
    }
    if (period === 'monthly') {
      return ref.toLocaleDateString('en-GH', { month: 'long', year: 'numeric' });
    }
    return `Year ${ref.getFullYear()}`;
  }

  // Initial / persisted app state
  function buildDefaultState() {
    return {
      user: null,
      theme: 'light',
      branchId: null,
      activeTab: 'dashboard', // 'dashboard' | 'counter' | 'divisions' | 'ledger' | 'settings'
      activeDivisionId: 'oil',
      selectedSubcat: 'all',
      selectedGroup: 'all', // filters only: 'all' | 'toyota' | 'other'
      selectedSize: 'all',
      searchQuery: '',
      stockFilter: 'all', // 'all' | 'low' | 'out' | 'review'
      viewMode: 'grid', // 'grid' | 'list'
      sortBy: 'default',
      period: 'daily', // 'daily' | 'weekly' | 'monthly' | 'yearly'
      refDate: isoDateInput(new Date()),
      ledgerPaymentFilter: 'all',
      creditFilter: 'all', // 'all' | 'owing' | 'partial' | 'paid'
      creditSearch: '',
      pnlSort: 'profit-desc',
      divisions: JSON.parse(JSON.stringify(D.INITIAL_DIVISIONS)),
      products: JSON.parse(JSON.stringify(D.INITIAL_PRODUCTS)),
      sales: [],
      credits: [],
      purchases: [],
      expenses: [],
      hasDemoData: false
    };
  }

  // Only this device's view preferences are read at start-up
  function loadState() {
    const base = buildDefaultState();
    try {
      const prefs = JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
      DEVICE_PREFS.forEach(k => { if (prefs[k] != null) base[k] = prefs[k]; });
    } catch (_) { /* use defaults */ }
    return base;
  }

  let state = loadState();
  let booting = true;
  let authError = '';
  let mobileMenuOpen = false;
  let lastTickedProductId = null;

  function saveState() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(Object.fromEntries(DEVICE_PREFS.map(k => [k, state[k]]))));
    } catch (_) { /* ignore */ }
    Cloud.changed();
  }

  function isAdminUnlocked() {
    return !!state.user && (state.user.roleId === 'owner' || state.user.roleId === 'manager');
  }

  function isOwner() {
    return !!state.user && state.user.roleId === 'owner';
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme === 'dark' ? 'dark' : 'light');
  }

  // Advanced actions are for the owner and managers
  function requireAdmin(actionLabel, callback) {
    if (isAdminUnlocked()) {
      callback();
      return;
    }
    toast(`${actionLabel}: only the owner or a manager can do this.`, 'error');
  }

  // --------------------------------------------------------------------------
  // Cloud data
  // --------------------------------------------------------------------------
  function getShared() {
    return Object.fromEntries(Cloud.LISTS.map(k => [k, state[k]]));
  }

  // Update records in place so open pop-ups keep pointing at the live item
  function reconcile(target, source) {
    const existing = new Map(target.map(x => [x.id, x]));
    const out = source.map(s => {
      const t = existing.get(s.id);
      if (!t) return JSON.parse(JSON.stringify(s));
      Object.keys(t).forEach(k => { if (!(k in s)) delete t[k]; });
      Object.keys(s).forEach(k => {
        if ((k === 'items' || k === 'payments') && Array.isArray(t[k])) reconcile(t[k], s[k]);
        else t[k] = s[k] && typeof s[k] === 'object' ? JSON.parse(JSON.stringify(s[k])) : s[k];
      });
      return t;
    });
    target.length = 0;
    out.forEach(x => target.push(x));
  }

  function applyShared(data) {
    Cloud.LISTS.forEach(k => reconcile(state[k], data[k] || []));
    state.hasDemoData = false;
  }

  // First ever upload (owner only): use this device's old records if there are any
  function makeSeed() {
    let old = null;
    try { old = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (_) { /* none */ }
    const fresh = buildDefaultState();
    const useOld = old && Array.isArray(old.products) && window.confirm(
      'This device has records from the old version of the app.\n\nOK = upload them for everyone to share (sample data is left out).\nCancel = start with the standard catalogue.');
    return Object.fromEntries(Cloud.LISTS.map(k => {
      const list = useOld && Array.isArray(old[k]) ? old[k] : fresh[k];
      return [k, list.filter(x => !x.isDemo)];
    }));
  }

  function userFrom(profile) {
    const name = profile.full_name || (profile.email || 'User').split('@')[0];
    return { name, email: profile.email, provider: 'email', roleId: profile.role, role: ROLE_LABELS[profile.role] || profile.role };
  }

  // Redraw after someone else's change without losing what is being typed
  function refreshFromCloud() {
    const el = document.activeElement;
    const inApp = el && document.getElementById('root').contains(el);
    if (inApp && (el.tagName === 'SELECT' || el.type === 'date')) {
      el.addEventListener('blur', () => setTimeout(render, 0), { once: true });
      return;
    }
    const id = inApp ? el.id : '';
    const pos = id && el.selectionStart;
    const y = window.scrollY;
    render();
    const again = id && document.getElementById(id);
    if (again) {
      again.focus();
      if (pos != null && again.setSelectionRange) again.setSelectionRange(pos, pos);
    }
    window.scrollTo(0, y);
  }

  // --------------------------------------------------------------------------
  // Toast Notifications (with optional Undo action)
  // --------------------------------------------------------------------------
  function toast(message, type = 'success', undoFn = null) {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    const ic = type === 'error' ? 'alertTriangle' : type === 'amber' ? 'lock' : 'checkCircle2';
    el.innerHTML = `
      <div class="toast-msg">${icon(ic, 17)}<span>${esc(message)}</span></div>
      ${undoFn ? '<button class="toast-undo" type="button">Undo</button>' : ''}
    `;
    root.appendChild(el);
    if (undoFn) {
      el.querySelector('.toast-undo').addEventListener('click', () => {
        undoFn();
        el.remove();
      });
    }
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'all 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, undoFn ? 5200 : 3200);
  }

  // --------------------------------------------------------------------------
  // Modal Helpers
  // --------------------------------------------------------------------------
  function closeModal() {
    const mr = document.getElementById('modal-root');
    if (mr) mr.innerHTML = '';
  }

  function showModal(html, onBind) {
    const mr = document.getElementById('modal-root');
    mr.innerHTML = html;
    const backdrop = mr.firstElementChild;
    if (backdrop) {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal();
      });
    }
    mr.querySelectorAll('[data-close-modal]').forEach(btn => btn.addEventListener('click', closeModal));
    if (typeof onBind === 'function') onBind(mr);
  }

  // --------------------------------------------------------------------------
  // Credit Account Helpers
  // --------------------------------------------------------------------------
  function creditSummary(acct) {
    const total = (acct.items || []).reduce((s, it) => s + Number(it.total || 0), 0);
    const paid = (acct.payments || []).reduce((s, pm) => s + Number(pm.amount || 0), 0);
    const balance = Math.max(0, total - paid);
    const status = balance <= 0.005 ? 'paid' : paid > 0 ? 'partial' : 'owing';
    return { total, paid, balance, status };
  }

  function paymentBadgeClass(method) {
    if (method === 'Credit') return 'badge-credit';
    if (method === 'MoMo') return 'badge-momo';
    return 'badge-cash';
  }

  // Cost & profit helpers (use snapshot on sale if present, else product's current costPrice)
  function getSaleUnitCost(sale) {
    if (sale.unitCost != null) return Number(sale.unitCost);
    const prod = state.products.find(p => p.id === sale.productId);
    if (prod && prod.costPrice != null) return Number(prod.costPrice);
    return Math.round(Number(sale.unitPrice || 0) * 0.8 * 100) / 100;
  }
  function getSaleTotalCost(sale) {
    if (sale.totalCost != null) return Number(sale.totalCost);
    return getSaleUnitCost(sale) * Number(sale.qty || 0);
  }
  function getSaleGrossProfit(sale) {
    return Number(sale.total || 0) - getSaleTotalCost(sale);
  }

  // Collect all credit repayments (deposits + later settlements) inside selected period
  function filterCreditPaymentsByPeriod(period, refDateStr) {
    const ref = refDateStr ? new Date(refDateStr + 'T12:00:00') : new Date();
    const { start: wkStart, end: wkEnd } = getWeekBounds(ref);
    const list = [];
    state.credits.forEach(c => {
      (c.payments || []).forEach(pm => {
        const dt = new Date(pm.timestamp);
        let ok = false;
        if (period === 'daily') ok = sameDay(dt, ref);
        else if (period === 'weekly') ok = dt >= wkStart && dt <= wkEnd;
        else if (period === 'monthly') ok = dt.getFullYear() === ref.getFullYear() && dt.getMonth() === ref.getMonth();
        else if (period === 'yearly') ok = dt.getFullYear() === ref.getFullYear();
        else ok = true;
        if (ok) list.push({ ...pm, customerName: c.customerName });
      });
    });
    return list;
  }

  // --------------------------------------------------------------------------
  // Core Sale Ticking, Credit Recording & Undo Logic
  // --------------------------------------------------------------------------
  function recordSale(productId, qty = 1, paymentMethod = 'Cash', note = '', creditInfo = null) {
    const p = state.products.find(x => x.id === productId);
    if (!p) return;
    const q = Math.max(1, parseInt(qty, 10) || 1);
    if (!(Number(p.price) > 0)) {
      toast(`Set a selling price for ${p.name} first (open it and tap Edit).`, 'error');
      return;
    }
    if (p.stock < q) {
      toast(`Only ${p.stock} left in stock for ${p.name}.`, 'error');
      return;
    }
    p.stock -= q;
    const nowIso = new Date().toISOString();
    const saleTotal = Number(p.price || 0) * q;
    const unitCost = Number(p.costPrice != null ? p.costPrice : p.price * 0.8);
    const totalCost = unitCost * q;
    const isCredit = paymentMethod === 'Credit';
    const customerLabel = isCredit && creditInfo ? creditInfo.customerName : '';
    const sale = {
      id: 'sale-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      branchId: 'new-atuabo',
      divisionId: p.divisionId,
      productId: p.id,
      productName: p.name,
      size: p.size,
      subcategory: p.subcategory || p.divisionId,
      qty: q,
      unitPrice: Number(p.price || 0),
      unitCost,
      total: saleTotal,
      totalCost,
      grossProfit: saleTotal - totalCost,
      paymentMethod,
      note: isCredit ? (`Credit: ${customerLabel}` + (note.trim() ? ` · ${note.trim()}` : '')) : note.trim(),
      sellerName: state.user ? state.user.name : 'Counter Staff',
      sellerProvider: state.user ? state.user.provider : 'local',
      timestamp: nowIso,
      isDemo: false
    };
    state.sales.unshift(sale);

    let creditRef = null;
    if (isCredit && creditInfo) {
      const deposit = Math.min(saleTotal, Math.max(0, Number(creditInfo.deposit || 0)));
      const itemEntry = {
        id: 'ci-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
        saleId: sale.id,
        productId: p.id,
        productName: p.name,
        size: p.size,
        qty: q,
        unitPrice: Number(p.price || 0),
        total: saleTotal,
        timestamp: nowIso,
        note: note.trim()
      };
      if (creditInfo.existingId) {
        const existing = state.credits.find(c => c.id === creditInfo.existingId);
        if (existing) {
          existing.items.push(itemEntry);
          if (creditInfo.dueDate) existing.dueDate = creditInfo.dueDate;
          if (deposit > 0) {
            existing.payments.push({
              id: 'cp-' + Date.now(),
              amount: deposit,
              method: creditInfo.depositMethod || 'Cash',
              timestamp: nowIso,
              note: 'Deposit on pickup'
            });
          }
          creditRef = existing;
        }
      }
      if (!creditRef) {
        creditRef = {
          id: 'cred-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
          customerName: creditInfo.customerName.trim(),
          phone: (creditInfo.phone || '').trim(),
          location: (creditInfo.location || '').trim(),
          note: (creditInfo.note || '').trim(),
          dueDate: creditInfo.dueDate || '',
          createdAt: nowIso,
          isDemo: false,
          items: [itemEntry],
          payments: deposit > 0 ? [{
            id: 'cp-' + Date.now(),
            amount: deposit,
            method: creditInfo.depositMethod || 'Cash',
            timestamp: nowIso,
            note: 'Deposit on pickup'
          }] : []
        };
        state.credits.unshift(creditRef);
      }
      sale.creditId = creditRef.id;
    }

    lastTickedProductId = p.id;
    saveState();
    render();
    setTimeout(() => { lastTickedProductId = null; }, 750);

    if (isCredit && creditRef) {
      const sum = creditSummary(creditRef);
      toast(`Credit logged for ${creditRef.customerName} · Left to pay: GH₵ ${fmtGHS(sum.balance)}`, 'amber');
    } else {
      toast(`Sold ${q}× ${p.name} · GH₵ ${fmtGHS(sale.total)}`, 'success', () => {
        const idx = state.sales.findIndex(s => s.id === sale.id);
        if (idx !== -1) {
          state.sales.splice(idx, 1);
          p.stock += q;
          saveState();
          render();
          toast(`Sale undone · ${p.name} restored to ${p.stock} in stock.`, 'amber');
        }
      });
    }
  }

  function voidSale(saleId) {
    requireAdmin('Void Recorded Sale', () => {
      const idx = state.sales.findIndex(s => s.id === saleId);
      if (idx === -1) return;
      const sale = state.sales[idx];
      const p = state.products.find(x => x.id === sale.productId);
      if (p) p.stock += sale.qty;
      if (sale.creditId) {
        const acct = state.credits.find(c => c.id === sale.creditId);
        if (acct) {
          acct.items = (acct.items || []).filter(it => it.saleId !== sale.id);
          if (acct.items.length === 0 && (acct.payments || []).length === 0) {
            state.credits = state.credits.filter(c => c.id !== acct.id);
          }
        }
      }
      state.sales.splice(idx, 1);
      saveState();
      render();
      toast(`Voided ${sale.qty}× ${sale.productName} and restored stock.`, 'amber');
    });
  }

  // Subcategory lookup helper (supports Oil & Cleaners/Epoxy divisions)
  function getSubcatMeta(id) {
    return D.OIL_SUBCATEGORIES.find(s => s.id === id)
      || (D.CLEANER_SUBCATEGORIES || []).find(s => s.id === id)
      || D.FILTER_SUBCATEGORIES.concat(D.PLUG_SUBCATEGORIES).find(s => s.id === id)
      || { id, label: id, color: '#475569', bg: '#E2E8F0', icon: 'package' };
  }
  // New items with no price or stock yet are not "low stock" until they are set up
  function isLowStock(p) {
    return p.stock <= p.minStock && !(Number(p.price) <= 0 && p.stock === 0);
  }
  function priceHTML(p, decimals = true) {
    return Number(p.price) > 0 ? `<small>GH₵</small>${fmtGHS(p.price, decimals)}` : '<small>Set price</small>';
  }
  function getDivision(id) {
    return state.divisions.find(d => d.id === id) || state.divisions[0];
  }

  // Count how many units of a product sold today
  function soldTodayCount(productId) {
    const today = new Date();
    return state.sales.reduce((sum, s) => {
      if (s.productId === productId && sameDay(new Date(s.timestamp), today)) return sum + s.qty;
      return sum;
    }, 0);
  }

  function soldPeriodCount(productId, period) {
    return filterSalesByPeriod(state.sales, period, state.refDate)
      .filter(s => s.productId === productId)
      .reduce((sum, s) => sum + s.qty, 0);
  }

  // --------------------------------------------------------------------------
  // Modals: Sales, Product Detail, Edit, Add Division
  // --------------------------------------------------------------------------
  function openQuickSaleModal(productId, defaultMethod = 'Cash') {
    const p = state.products.find(x => x.id === productId);
    if (!p) return;
    const openCredits = state.credits.filter(c => creditSummary(c).status !== 'paid');
    showModal(`
      <div class="modal-backdrop">
        <div class="modal">
          <div class="modal-head">
            <h3>Record Sale</h3>
            <button class="btn btn-ghost btn-icon btn-sm" data-close-modal>${icon('x', 18)}</button>
          </div>
          <form id="quick-sale-form">
            <div class="modal-body">
              <div style="display:flex;gap:12px;align-items:center;margin-bottom:16px;padding:10px;background:var(--bg-subtle);border-radius:var(--radius);border:1px solid var(--border);">
                <div class="thumb-mini" style="width:54px;height:54px;">${mediaHTML(p)}</div>
                <div style="min-width:0;flex:1;">
                  <strong style="display:block;font-size:13.5px;">${esc(p.name)}</strong>
                  <span style="font-size:12px;color:var(--ink-muted);">${esc(p.size)} · ${p.stock} left · Q:${p.unitsPerBox || 1}/box · GH₵ ${fmtGHS(p.price)}</span>
                </div>
              </div>
              <div class="form-grid">
                <div class="field">
                  <label class="field-label">Quantity</label>
                  <div class="qty-stepper" style="width:100%;justify-content:space-between;">
                    <button type="button" id="qs-minus">${icon('minus', 15)}</button>
                    <input type="number" id="qs-qty" min="1" max="${Math.max(1, p.stock)}" value="1"/>
                    <button type="button" id="qs-plus">${icon('plus', 15)}</button>
                  </div>
                </div>
                <div class="field">
                  <label class="field-label">Payment Method</label>
                  <select class="select" name="payment" id="qs-pay">
                    <option value="Cash" ${defaultMethod === 'Cash' ? 'selected' : ''}>Cash</option>
                    <option value="MoMo" ${defaultMethod === 'MoMo' ? 'selected' : ''}>MoMo (Mobile Money)</option>
                    <option value="Credit" ${defaultMethod === 'Credit' ? 'selected' : ''}>Credit (Pay Later)</option>
                  </select>
                </div>
                <div class="field full">
                  <label class="field-label">Note (optional)</label>
                  <input class="input" name="note" placeholder="e.g. Taxi driver, corolla service"/>
                </div>
              </div>

              <div id="qs-credit-fields" class="credit-panel-box" style="display:${defaultMethod === 'Credit' ? 'flex' : 'none'};">
                <div style="display:flex;align-items:center;gap:7px;font-weight:800;font-size:12.5px;color:var(--danger);">
                  ${icon('handCoins', 15)} Credit Customer Details (Pay Later)
                </div>
                ${openCredits.length ? `
                  <div class="field">
                    <label class="field-label">Add to Existing Credit Person or New?</label>
                    <select class="select" id="qs-cred-existing">
                      <option value="">+ New Credit Person</option>
                      ${openCredits.map(c => `<option value="${c.id}">${esc(c.customerName)} (${esc(c.phone || 'no phone')}) — owes GH₵ ${fmtGHS(creditSummary(c).balance)}</option>`).join('')}
                    </select>
                  </div>
                ` : ''}
                <div id="qs-cred-new-wrap" class="form-grid">
                  <div class="field">
                    <label class="field-label">Customer Full Name *</label>
                    <input class="input" id="qs-cred-name" placeholder="e.g. Kofi Mensah"/>
                  </div>
                  <div class="field">
                    <label class="field-label">Phone Number *</label>
                    <input class="input" id="qs-cred-phone" type="tel" placeholder="e.g. 024 123 4567"/>
                  </div>
                  <div class="field">
                    <label class="field-label">Location / Vehicle</label>
                    <input class="input" id="qs-cred-loc" placeholder="e.g. Fitting shop, GR-2341"/>
                  </div>
                  <div class="field">
                    <label class="field-label">Expected Pay Date</label>
                    <input class="input" id="qs-cred-due" type="date"/>
                  </div>
                </div>
                <div class="form-grid">
                  <div class="field">
                    <label class="field-label">Amount Paid Now (Deposit GH₵)</label>
                    <input class="input tabular" id="qs-cred-deposit" type="number" step="0.01" min="0" value="0"/>
                  </div>
                  <div class="field">
                    <label class="field-label">Deposit Method</label>
                    <select class="select" id="qs-cred-dep-method">
                      <option value="Cash">Cash</option>
                      <option value="MoMo">MoMo</option>
                    </select>
                  </div>
                </div>
                <div class="credit-balance-bar">
                  <span>Left to Pay Later:</span>
                  <strong id="qs-cred-balance" class="tabular" style="color:var(--danger);font-size:16px;">GH₵ ${fmtGHS(p.price)}</strong>
                </div>
              </div>

              <div style="display:flex;justify-content:space-between;align-items:center;margin-top:16px;padding-top:12px;border-top:1px solid var(--border);">
                <span style="color:var(--ink-muted);font-weight:600;">Total Amount</span>
                <strong id="qs-total" class="tabular" style="font-size:21px;color:var(--accent-ink);">GH₵ ${fmtGHS(p.price)}</strong>
              </div>
            </div>
            <div class="modal-foot">
              <button type="button" class="btn btn-outline" data-close-modal>Cancel</button>
              <button type="submit" class="btn btn-success" id="qs-submit-btn">${icon('check', 16)} ${defaultMethod === 'Credit' ? 'Record Credit Sale' : 'Confirm Sale'}</button>
            </div>
          </form>
        </div>
      </div>
    `, (mr) => {
      const qInp = mr.querySelector('#qs-qty');
      const paySel = mr.querySelector('#qs-pay');
      const credBox = mr.querySelector('#qs-credit-fields');
      const existingSel = mr.querySelector('#qs-cred-existing');
      const newWrap = mr.querySelector('#qs-cred-new-wrap');
      const depInp = mr.querySelector('#qs-cred-deposit');
      const balEl = mr.querySelector('#qs-cred-balance');
      const subBtn = mr.querySelector('#qs-submit-btn');
      const tot = mr.querySelector('#qs-total');

      const syncTotal = () => {
        const v = Math.min(Math.max(1, parseInt(qInp.value, 10) || 1), Math.max(1, p.stock));
        qInp.value = v;
        const total = v * p.price;
        tot.textContent = `GH₵ ${fmtGHS(total)}`;
        const dep = Math.min(total, Math.max(0, Number(depInp.value) || 0));
        balEl.textContent = `GH₵ ${fmtGHS(total - dep)}`;
      };
      const syncCreditUI = () => {
        const isCred = paySel.value === 'Credit';
        credBox.style.display = isCred ? 'flex' : 'none';
        subBtn.innerHTML = isCred ? `${icon('handCoins', 15)} Record Credit Sale` : `${icon('check', 16)} Confirm Sale`;
        if (existingSel && newWrap) {
          newWrap.style.display = existingSel.value ? 'none' : 'grid';
        }
      };

      mr.querySelector('#qs-minus').addEventListener('click', () => { qInp.value = Number(qInp.value) - 1; syncTotal(); });
      mr.querySelector('#qs-plus').addEventListener('click', () => { qInp.value = Number(qInp.value) + 1; syncTotal(); });
      qInp.addEventListener('input', syncTotal);
      depInp.addEventListener('input', syncTotal);
      paySel.addEventListener('change', syncCreditUI);
      if (existingSel) existingSel.addEventListener('change', syncCreditUI);

      mr.querySelector('#quick-sale-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const method = String(fd.get('payment'));
        const note = String(fd.get('note') || '');
        if (method === 'Credit') {
          const exId = existingSel ? existingSel.value : '';
          const cName = mr.querySelector('#qs-cred-name').value.trim();
          const cPhone = mr.querySelector('#qs-cred-phone').value.trim();
          if (!exId && (!cName || !cPhone)) {
            toast('Please enter both customer name and phone number for credit.', 'error');
            return;
          }
          const creditInfo = {
            existingId: exId || null,
            customerName: exId ? (state.credits.find(c => c.id === exId)?.customerName || '') : cName,
            phone: cPhone,
            location: mr.querySelector('#qs-cred-loc').value.trim(),
            dueDate: mr.querySelector('#qs-cred-due').value,
            deposit: Number(depInp.value) || 0,
            depositMethod: mr.querySelector('#qs-cred-dep-method').value,
            note
          };
          closeModal();
          recordSale(p.id, Number(qInp.value), 'Credit', note, creditInfo);
        } else {
          closeModal();
          recordSale(p.id, Number(qInp.value), method, note);
        }
      });
    });
  }

  function openCreditPaymentModal(creditId) {
    const acct = state.credits.find(c => c.id === creditId);
    if (!acct) return;
    const sum = creditSummary(acct);
    showModal(`
      <div class="modal-backdrop">
        <div class="modal modal-sm">
          <div class="modal-head">
            <h3>Record Credit Payment</h3>
            <button class="btn btn-ghost btn-icon btn-sm" data-close-modal>${icon('x', 18)}</button>
          </div>
          <form id="cred-pay-form">
            <div class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
              <div style="padding:11px;background:var(--bg-subtle);border-radius:var(--radius);border:1px solid var(--border);">
                <strong style="display:block;font-size:14px;">${esc(acct.customerName)}</strong>
                <span style="font-size:12px;color:var(--ink-muted);">${esc(acct.phone || '')}</span>
                <div style="display:flex;justify-content:space-between;margin-top:8px;font-size:12.5px;">
                  <span>Remaining Balance:</span>
                  <strong class="tabular" style="color:var(--danger);">GH₵ ${fmtGHS(sum.balance)}</strong>
                </div>
              </div>
              <div class="field">
                <label class="field-label">Amount Paying Now (GH₵)</label>
                <div style="display:flex;gap:7px;">
                  <input class="input tabular" type="number" step="0.01" min="0.01" max="${sum.balance.toFixed(2)}" name="amount" id="cp-amt" value="${sum.balance.toFixed(2)}" required/>
                  <button type="button" class="btn btn-outline btn-sm" id="cp-full-btn">Full</button>
                </div>
              </div>
              <div class="field">
                <label class="field-label">Payment Method</label>
                <select class="select" name="method">
                  <option value="Cash">Cash</option>
                  <option value="MoMo">MoMo (Mobile Money)</option>
                </select>
              </div>
              <div class="field">
                <label class="field-label">Note (optional)</label>
                <input class="input" name="note" placeholder="e.g. MoMo Ref / Paid in shop"/>
              </div>
              <div class="credit-balance-bar" style="border-top:1px solid var(--border);">
                <span>New Balance Left:</span>
                <strong id="cp-new-bal" class="tabular" style="color:var(--success);">GH₵ 0.00</strong>
              </div>
            </div>
            <div class="modal-foot">
              <button type="button" class="btn btn-outline" data-close-modal>Cancel</button>
              <button type="submit" class="btn btn-success">${icon('check', 15)} Save Payment</button>
            </div>
          </form>
        </div>
      </div>
    `, (mr) => {
      const amtInp = mr.querySelector('#cp-amt');
      const nb = mr.querySelector('#cp-new-bal');
      const updateBal = () => {
        const v = Math.min(sum.balance, Math.max(0, Number(amtInp.value) || 0));
        const rem = Math.max(0, sum.balance - v);
        nb.textContent = `GH₵ ${fmtGHS(rem)}`;
        nb.style.color = rem <= 0.005 ? 'var(--success)' : 'var(--danger)';
      };
      amtInp.addEventListener('input', updateBal);
      mr.querySelector('#cp-full-btn').addEventListener('click', () => { amtInp.value = sum.balance.toFixed(2); updateBal(); });
      mr.querySelector('#cred-pay-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const amount = Math.min(sum.balance, Math.max(0, Number(fd.get('amount')) || 0));
        if (amount <= 0) return;
        acct.payments.push({
          id: 'cp-' + Date.now(),
          amount,
          method: String(fd.get('method')),
          timestamp: new Date().toISOString(),
          note: String(fd.get('note') || '').trim()
        });
        saveState();
        closeModal();
        render();
        const after = creditSummary(acct);
        toast(after.status === 'paid'
          ? `${acct.customerName} has PAID IN FULL!`
          : `Recorded GH₵ ${fmtGHS(amount)} from ${acct.customerName} · Left: GH₵ ${fmtGHS(after.balance)}`, 'success');
      });
    });
  }

  function openPurchaseModal(defaultProductId = '') {
    requireAdmin('Record Purchase / Restock Boxes', () => {
      const initialProd = state.products.find(p => p.id === defaultProductId) || state.products[0];
      if (!initialProd) return;
      showModal(`
        <div class="modal-backdrop">
          <div class="modal modal-lg">
            <div class="modal-head">
              <div style="display:flex;align-items:center;gap:9px;">
                <span class="kpi-icon amber">${icon('boxes', 19)}</span>
                <h3>Record Purchase (Restock by Boxes)</h3>
              </div>
              <button class="btn btn-ghost btn-icon btn-sm" data-close-modal>${icon('x', 18)}</button>
            </div>
            <form id="purchase-form">
              <div class="modal-body">
                <div class="form-grid">
                  <div class="field full">
                    <label class="field-label">Select Product to Restock *</label>
                    <select class="select" id="pur-prod" name="productId" required>
                      ${D.OIL_SUBCATEGORIES.map(sc => {
                        const group = state.products.filter(p => p.divisionId === 'oil' && p.subcategory === sc.id);
                        if (!group.length) return '';
                        return `<optgroup label="Oils · ${esc(sc.label)}">
                          ${group.map(p => `<option value="${p.id}" ${p.id === initialProd.id ? 'selected' : ''}>${esc(p.name)} (${esc(p.size)}) — ${p.stock} left · Q:${p.unitsPerBox || 1}/box</option>`).join('')}
                        </optgroup>`;
                      }).join('')}
                      ${(D.CLEANER_SUBCATEGORIES || []).map(sc => {
                        const group = state.products.filter(p => p.divisionId === 'cleaners-workshop' && p.subcategory === sc.id);
                        if (!group.length) return '';
                        return `<optgroup label="Cleaners & Epoxy · ${esc(sc.label)}">
                          ${group.map(p => `<option value="${p.id}" ${p.id === initialProd.id ? 'selected' : ''}>${esc(p.name)} (${esc(p.size)}) — ${p.stock} left · Q:${p.unitsPerBox || 1}/box</option>`).join('')}
                        </optgroup>`;
                      }).join('')}
                      ${state.products.some(p => p.divisionId === 'grease') ? `
                        <optgroup label="Grease">
                          ${state.products.filter(p => p.divisionId === 'grease').map(p => `<option value="${p.id}" ${p.id === initialProd.id ? 'selected' : ''}>${esc(p.name)} (${esc(p.size)}) — ${p.stock} left · Q:${p.unitsPerBox || 1}/box</option>`).join('')}
                        </optgroup>` : ''}
                      ${state.products.some(p => p.divisionId !== 'oil' && p.divisionId !== 'cleaners-workshop' && p.divisionId !== 'grease') ? `
                        <optgroup label="Other Divisions">
                          ${state.products.filter(p => p.divisionId !== 'oil' && p.divisionId !== 'cleaners-workshop' && p.divisionId !== 'grease').map(p => `<option value="${p.id}" ${p.id === initialProd.id ? 'selected' : ''}>${esc(p.name)} (${esc(p.size)}) — ${p.stock} left · Q:${p.unitsPerBox || 1}/box</option>`).join('')}
                        </optgroup>` : ''}
                    </select>
                  </div>

                  <div class="field">
                    <label class="field-label">Number of Boxes Purchased *</label>
                    <input class="input tabular" type="number" min="0" step="1" id="pur-boxes" name="boxes" value="1" required/>
                  </div>
                  <div class="field">
                    <label class="field-label">Units per Box (Q) *</label>
                    <input class="input tabular" type="number" min="1" step="1" id="pur-q" name="unitsPerBox" value="${initialProd.unitsPerBox || 1}" required/>
                    <span class="field-hint" id="pur-q-hint">${initialProd.boxQtyVerify ? 'Verify pack qty from box label.' : 'Pre-filled from your handwritten Q-sheet.'}</span>
                  </div>
                  <div class="field">
                    <label class="field-label">Extra Loose Units (optional)</label>
                    <input class="input tabular" type="number" min="0" step="1" id="pur-extra" name="extraUnits" value="0"/>
                  </div>
                  <div class="field">
                    <label class="field-label">Cost per Box (GH₵, optional)</label>
                    <input class="input tabular" type="number" min="0" step="0.01" id="pur-cost" name="costPerBox" value="" placeholder="e.g. 840"/>
                  </div>
                  <div class="field">
                    <label class="field-label">Supplier / Depot (optional)</label>
                    <input class="input" name="supplier" placeholder="e.g. TotalEnergies Depot, Tarkwa"/>
                  </div>
                  <div class="field">
                    <label class="field-label">Purchase Date</label>
                    <input class="input" type="date" name="date" value="${isoDateInput()}"/>
                  </div>
                  <div class="field full">
                    <label class="field-label">Invoice / Note (optional)</label>
                    <input class="input" name="note" placeholder="e.g. Delivery receipt #104"/>
                  </div>
                </div>

                <div class="calc-preview" id="pur-preview">
                  <div class="calc-preview-formula">${icon('calculator', 16)} <span id="pur-formula">1 box × ${initialProd.unitsPerBox || 1}/box = +${initialProd.unitsPerBox || 1} units</span></div>
                  <div class="calc-preview-total tabular" id="pur-total-units">+${initialProd.unitsPerBox || 1} units will be added</div>
                  <div class="calc-preview-stock tabular" id="pur-stock-after">Remaining stock: ${initialProd.stock} → ${initialProd.stock + (initialProd.unitsPerBox || 1)} units</div>
                  <div class="calc-preview-stock tabular" id="pur-cost-summary" style="display:none;"></div>
                </div>
              </div>
              <div class="modal-foot">
                <button type="button" class="btn btn-outline" data-close-modal>Cancel</button>
                <button type="submit" class="btn btn-amber">${icon('packagePlus', 16)} Add Stock to Store</button>
              </div>
            </form>
          </div>
        </div>
      `, (mr) => {
        const prodSel = mr.querySelector('#pur-prod');
        const boxesInp = mr.querySelector('#pur-boxes');
        const qInp = mr.querySelector('#pur-q');
        const extraInp = mr.querySelector('#pur-extra');
        const costInp = mr.querySelector('#pur-cost');
        const qHint = mr.querySelector('#pur-q-hint');
        const fEl = mr.querySelector('#pur-formula');
        const tEl = mr.querySelector('#pur-total-units');
        const sEl = mr.querySelector('#pur-stock-after');
        const cEl = mr.querySelector('#pur-cost-summary');

        const recalc = () => {
          const prod = state.products.find(p => p.id === prodSel.value);
          if (!prod) return;
          const b = Math.max(0, parseInt(boxesInp.value, 10) || 0);
          const q = Math.max(1, parseInt(qInp.value, 10) || 1);
          const ex = Math.max(0, parseInt(extraInp.value, 10) || 0);
          const tot = b * q + ex;
          fEl.textContent = `${b} box${b === 1 ? '' : 'es'} × ${q}/box${ex > 0 ? ` + ${ex} loose` : ''} = +${tot} units`;
          tEl.textContent = `+${tot} units will be added`;
          sEl.textContent = `Remaining stock: ${prod.stock} → ${prod.stock + tot} units`;
          const cpb = Number(costInp.value) || 0;
          if (cpb > 0 && b > 0) {
            const newUnitCost = cpb / q;
            const prevQty = Math.max(0, Number(prod.stock || 0));
            const prevCost = Number(prod.costPrice != null ? prod.costPrice : prod.price * 0.8);
            const avgCost = tot > 0 ? ((prevQty * prevCost) + (b * cpb)) / (prevQty + tot) : prevCost;
            const margin = prod.price > 0 ? ((prod.price - avgCost) / prod.price) * 100 : 0;
            cEl.style.display = 'block';
            cEl.textContent = `Purchase Bill: GH₵ ${fmtGHS(cpb * b)} (GH₵ ${fmtGHS(newUnitCost)}/unit) · Updates avg cost: GH₵ ${fmtGHS(prevCost)} → GH₵ ${fmtGHS(avgCost)} (Est. margin: ${margin.toFixed(1)}%)`;
          } else {
            cEl.style.display = 'none';
          }
        };

        prodSel.addEventListener('change', () => {
          const prod = state.products.find(p => p.id === prodSel.value);
          if (prod) {
            qInp.value = prod.unitsPerBox || 1;
            qHint.textContent = prod.boxQtyVerify ? 'Verify pack qty from box label.' : 'Pre-filled from your handwritten Q-sheet.';
            recalc();
          }
        });
        [boxesInp, qInp, extraInp, costInp].forEach(el => el.addEventListener('input', recalc));
        recalc();

        mr.querySelector('#purchase-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const prod = state.products.find(p => p.id === prodSel.value);
          if (!prod) return;
          const boxes = Math.max(0, parseInt(boxesInp.value, 10) || 0);
          const q = Math.max(1, parseInt(qInp.value, 10) || 1);
          const extraUnits = Math.max(0, parseInt(extraInp.value, 10) || 0);
          const totalUnits = boxes * q + extraUnits;
          if (totalUnits <= 0) {
            toast('Enter at least 1 box or loose unit to restock.', 'error');
            return;
          }
          const costPerBox = Math.max(0, Number(costInp.value) || 0);
          const fd = new FormData(e.target);
          const dtStr = String(fd.get('date') || isoDateInput());
          const ts = new Date(dtStr + 'T' + new Date().toTimeString().slice(0, 8)).toISOString();

          // Update product stock, weighted-average unit cost (when box cost entered), and remember unitsPerBox
          const prevQty = Math.max(0, Number(prod.stock || 0));
          const prevCost = Number(prod.costPrice != null ? prod.costPrice : prod.price * 0.8);
          if (costPerBox > 0 && boxes > 0) {
            const unitCostNew = costPerBox / q;
            const addedCostValue = costPerBox * boxes + unitCostNew * extraUnits;
            prod.costPrice = Math.round((((prevQty * prevCost) + addedCostValue) / (prevQty + totalUnits)) * 100) / 100;
          }
          prod.stock += totalUnits;
          prod.unitsPerBox = q;
          prod.boxQtyVerify = false;

          state.purchases.unshift({
            id: 'pur-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
            productId: prod.id,
            productName: prod.name,
            size: prod.size,
            subcategory: prod.subcategory || prod.divisionId,
            boxes,
            unitsPerBox: q,
            extraUnits,
            totalUnits,
            costPerBox,
            totalCost: costPerBox * boxes,
            supplier: String(fd.get('supplier') || '').trim(),
            note: String(fd.get('note') || '').trim(),
            recordedBy: state.user ? state.user.name : 'Owner',
            timestamp: ts,
            isDemo: false
          });

          saveState();
          closeModal();
          render();
          toast(`Added +${totalUnits} units to ${prod.name} (${prod.stock} now in stock).`, 'success');
        });
      });
    });
  }

  function reversePurchase(purchaseId) {
    requireAdmin('Reverse Purchase Entry', () => {
      const idx = state.purchases.findIndex(x => x.id === purchaseId);
      if (idx === -1) return;
      const pur = state.purchases[idx];
      const p = state.products.find(x => x.id === pur.productId);
      if (p) p.stock = Math.max(0, p.stock - pur.totalUnits);
      state.purchases.splice(idx, 1);
      saveState();
      render();
      toast(`Reversed purchase (+${pur.totalUnits} units removed from ${pur.productName}).`, 'amber');
    });
  }

  function openProductDrawer(productId) {
    const p = state.products.find(x => x.id === productId);
    if (!p) return;
    const sub = D.getDivisionSubcategories(p.divisionId).length ? getSubcatMeta(p.subcategory) : getDivision(p.divisionId);
    const recentSales = state.sales.filter(s => s.productId === p.id).slice(0, 6);
    const sDay = soldPeriodCount(p.id, 'daily');
    const sWk = soldPeriodCount(p.id, 'weekly');
    const sMo = soldPeriodCount(p.id, 'monthly');
    const sYr = soldPeriodCount(p.id, 'yearly');
    const stockCls = p.stock === 0 ? 'out' : p.stock <= p.minStock ? 'low' : 'ok';

    showModal(`
      <div class="drawer-backdrop">
        <div class="drawer">
          <div class="drawer-hero">
            <button class="btn btn-outline btn-icon btn-sm" data-close-modal style="position:absolute;top:14px;right:14px;">${icon('x', 17)}</button>
            <span class="badge" style="position:absolute;top:14px;left:14px;background:${sub.bg || 'var(--accent-soft)'};color:${sub.color || 'var(--accent-ink)'};">${esc(sub.label || sub.name)}</span>
            ${mediaHTML(p)}
          </div>
          <div class="modal-body" style="flex:1;">
            <div class="product-brand">${esc(p.brand)}</div>
            <h2 style="margin:2px 0 8px;font-size:21px;font-weight:800;letter-spacing:-0.02em;">${esc(p.name)}</h2>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
              <div class="tabular" style="font-size:24px;font-weight:800;">
                <small style="font-size:13px;color:var(--ink-muted);margin-right:3px;">GH₵</small>${fmtGHS(p.price)}
              </div>
              <span class="stock-pill ${stockCls}">${p.stock === 0 ? 'Out of stock' : p.stock <= p.minStock ? `Low · ${p.stock} left` : `${p.stock} in stock`}</span>
            </div>
            <p style="margin:0 0 12px;color:var(--ink-secondary);font-size:13px;line-height:1.55;">${esc(p.description || 'Quality automotive product stocked at Sackious Ventures New Atuabo.')}</p>

            ${p.needsReview ? `<div class="demo-banner" style="margin-bottom:12px;"><div class="demo-banner-left">${icon('info', 15)}<span>Verify exact grade/size from handwritten sheet inside <strong>Edit</strong>.</span></div></div>` : ''}

            <div class="spec-grid">
              <div class="spec-box"><small>Pack Size</small><strong>${esc(p.size)}</strong></div>
              <div class="spec-box"><small>Units per Box (Q)</small><strong class="tabular">${p.unitsPerBox || 1} / box ${p.boxQtyVerify ? '<span style="color:var(--accent);font-size:10.5px;">(Verify)</span>' : ''}</strong></div>
              <div class="spec-box"><small>Avg Buy Cost</small><strong class="tabular">GH₵ ${fmtGHS(p.costPrice != null ? p.costPrice : p.price * 0.8)}</strong></div>
              <div class="spec-box"><small>Profit / Unit</small><strong class="tabular" style="color:${(p.price - (p.costPrice != null ? p.costPrice : p.price * 0.8)) >= 0 ? 'var(--success)' : 'var(--danger)'};">GH₵ ${fmtGHS(p.price - (p.costPrice != null ? p.costPrice : p.price * 0.8))} (${p.price > 0 ? (((p.price - (p.costPrice != null ? p.costPrice : p.price * 0.8)) / p.price) * 100).toFixed(1) : '0.0'}%)</strong></div>
              <div class="spec-box"><small>Viscosity / Grade</small><strong>${esc(p.grade || 'Standard')}</strong></div>
              <div class="spec-box"><small>Specification</small><strong>${esc(p.spec || 'OEM Quality')}</strong></div>
            </div>

            <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:var(--ink-muted);margin-top:16px;">Units Sold Performance</div>
            <div class="period-mini-grid">
              <div class="period-mini"><small>Daily</small><strong class="tabular">${sDay}</strong></div>
              <div class="period-mini"><small>Weekly</small><strong class="tabular">${sWk}</strong></div>
              <div class="period-mini"><small>Monthly</small><strong class="tabular">${sMo}</strong></div>
              <div class="period-mini"><small>Yearly</small><strong class="tabular">${sYr}</strong></div>
            </div>

            <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:var(--ink-muted);margin:16px 0 8px;">Recent Ticks for This Item</div>
            ${recentSales.length ? recentSales.map(s => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);font-size:12.5px;">
                <div>
                  <strong>${s.qty}× sold</strong> · <span style="color:var(--ink-muted);">${esc(s.paymentMethod)}</span>
                  <div style="font-size:11px;color:var(--ink-muted);">${new Date(s.timestamp).toLocaleDateString('en-GH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
                </div>
                <strong class="tabular">GH₵ ${fmtGHS(s.total)}</strong>
              </div>
            `).join('') : `<p style="font-size:12.5px;color:var(--ink-muted);margin:0;">No recorded sales yet for this item.</p>`}
          </div>
          <div class="modal-foot" style="justify-content:space-between;flex-wrap:wrap;">
            <div style="display:flex;gap:7px;">
              <button class="btn btn-outline btn-sm" id="drw-edit">${icon('lock', 13)} Edit</button>
              <button class="btn btn-soft-amber btn-sm" id="drw-restock">${icon('boxes', 13)} Restock</button>
              <button class="btn btn-soft-danger btn-sm" id="drw-del">${icon('trash2', 13)}</button>
            </div>
            <button class="btn btn-success" id="drw-sell" ${p.stock <= 0 ? 'disabled' : ''}>${icon('check', 16)} Mark Sold</button>
          </div>
        </div>
      </div>
    `, (mr) => {
      mr.querySelector('#drw-sell').addEventListener('click', () => { closeModal(); openQuickSaleModal(p.id); });
      mr.querySelector('#drw-restock').addEventListener('click', () => { closeModal(); openPurchaseModal(p.id); });
      mr.querySelector('#drw-edit').addEventListener('click', () => {
        closeModal();
        requireAdmin(`Edit "${p.name}"`, () => openProductFormModal(p));
      });
      mr.querySelector('#drw-del').addEventListener('click', () => {
        closeModal();
        requireAdmin(`Delete "${p.name}"`, () => {
          state.products = state.products.filter(x => x.id !== p.id);
          saveState();
          render();
          toast(`Removed ${p.name} from inventory.`, 'amber');
        });
      });
    });
  }

  function openProductFormModal(existing = null, defaultDivId = null) {
    const isEdit = !!existing;
    const opened = existing ? Object.assign({}, existing) : null;
    const divId = existing ? existing.divisionId : (defaultDivId || state.activeDivisionId || 'oil');
    const divSubcats = D.getDivisionSubcategories(divId);
    const hasSubcats = divSubcats.length > 0;
    let uploadedPhotoData = existing ? (existing.image || '') : '';

    showModal(`
      <div class="modal-backdrop">
        <div class="modal modal-lg">
          <div class="modal-head">
            <h3>${isEdit ? 'Edit Product &amp; Stock' : 'Add New Product'}</h3>
            <button class="btn btn-ghost btn-icon btn-sm" data-close-modal>${icon('x', 18)}</button>
          </div>
          <form id="prod-form">
            <div class="modal-body">
              <div class="form-grid">
                <div class="field full">
                  <label class="field-label">Product Name</label>
                  <input class="input" name="name" value="${esc(existing?.name || '')}" placeholder="e.g. Shell Helix HX5 15W-40" required/>
                </div>
                <div class="field">
                  <label class="field-label">Brand / Maker</label>
                  <input class="input" name="brand" value="${esc(existing?.brand || '')}" placeholder="e.g. Shell, Toyota, Abro" required/>
                </div>
                <div class="field">
                  <label class="field-label">Pack Size / Unit</label>
                  <input class="input" name="size" value="${esc(existing?.size || '4 litres')}" placeholder="e.g. 4 litres, 1 piece" required/>
                </div>
                ${hasSubcats ? `
                  <div class="field">
                    <label class="field-label">Subcategory</label>
                    <select class="select" name="subcategory">
                      ${divSubcats.map(sc => `<option value="${sc.id}" ${(existing?.subcategory || divSubcats[0].id) === sc.id ? 'selected' : ''}>${esc(sc.label)}</option>`).join('')}
                    </select>
                  </div>
                ` : `
                  <div class="field">
                    <label class="field-label">Division</label>
                    <select class="select" name="divisionId">
                      ${state.divisions.map(d => `<option value="${d.id}" ${divId === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}
                    </select>
                  </div>
                `}
                ${divId === 'filters' ? `
                  <div class="field">
                    <label class="field-label">Brand Group</label>
                    <select class="select" name="group">
                      ${D.FILTER_GROUPS.map(g => `<option value="${g.id}" ${(existing?.group || 'other') === g.id ? 'selected' : ''}>${g.label}</option>`).join('')}
                    </select>
                  </div>
                ` : ''}
                <div class="field">
                  <label class="field-label">Viscosity / Part Code</label>
                  <input class="input" name="grade" value="${esc(existing?.grade || '')}" placeholder="e.g. 20W-50, DOT 3, OEM"/>
                </div>
                <div class="field">
                  <label class="field-label">Selling Price (GH₵)</label>
                  <input class="input tabular" type="number" step="0.01" min="0" name="price" id="pf-price" value="${existing ? existing.price : 0}" required/>
                </div>
                <div class="field">
                  <label class="field-label">Buy Cost per Unit (GH₵)</label>
                  <input class="input tabular" type="number" step="0.01" min="0" name="costPrice" id="pf-cost" value="${existing ? (existing.costPrice != null ? existing.costPrice : Math.round(existing.price * 0.8)) : 0}" required/>
                  <span class="field-hint" id="pf-margin-hint">Auto-updates from Box Purchases</span>
                </div>
                <div class="field">
                  <label class="field-label">Current Stock Quantity</label>
                  <input class="input tabular" type="number" step="1" min="0" name="stock" value="${existing ? existing.stock : 10}" required/>
                </div>
                <div class="field">
                  <label class="field-label">Low-Stock Alert Level</label>
                  <input class="input tabular" type="number" step="1" min="0" name="minStock" value="${existing ? existing.minStock : 4}" required/>
                </div>
                <div class="field">
                  <label class="field-label">Units per Box (Q)</label>
                  <input class="input tabular" type="number" step="1" min="1" name="unitsPerBox" value="${existing ? (existing.unitsPerBox || 1) : 4}" required/>
                  <span class="field-hint">Used by Purchases to auto-calculate box restocks</span>
                </div>
                <div class="field">
                  <label class="field-label">Spec / Compatibility</label>
                  <input class="input" name="spec" value="${esc(existing?.spec || '')}" placeholder="e.g. API SN/CF · Mineral"/>
                </div>
                <div class="field">
                  <label class="field-label">Fluid / Product Color</label>
                  <input class="input" name="fluidColor" value="${esc(existing?.fluidColor || '')}" placeholder="e.g. Amber, Red, Green"/>
                </div>
                <div class="field full">
                  <label class="field-label">Upload Real Photo (Phone Camera or Gallery)</label>
                  <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
                    <input type="file" id="prod-photo-file" accept="image/*" class="input" style="flex:1;min-width:200px;"/>
                    <button type="button" class="btn btn-outline btn-sm" id="clear-photo-btn">Use Default Graphic</button>
                  </div>
                  <span class="field-hint">Tip: Snapped photos are automatically resized to save space cleanly in your browser.</span>
                </div>
                <div class="field full">
                  <label class="field-label">Description / Details</label>
                  <textarea class="textarea" name="description" placeholder="Brief notes on vehicle compatibility or packaging...">${esc(existing?.description || '')}</textarea>
                </div>
              </div>
            </div>
            <div class="modal-foot">
              <button type="button" class="btn btn-outline" data-close-modal>Cancel</button>
              <button type="submit" class="btn btn-amber">${icon('check', 16)} ${isEdit ? 'Save Changes' : 'Add Product'}</button>
            </div>
          </form>
        </div>
      </div>
    `, (mr) => {
      const fileInp = mr.querySelector('#prod-photo-file');
      const pfPrice = mr.querySelector('#pf-price');
      const pfCost = mr.querySelector('#pf-cost');
      const pfHint = mr.querySelector('#pf-margin-hint');
      const syncMargin = () => {
        const sp = Number(pfPrice.value) || 0;
        const cp = Number(pfCost.value) || 0;
        const pr = sp - cp;
        const mg = sp > 0 ? ((pr / sp) * 100).toFixed(1) : '0.0';
        pfHint.textContent = `Profit/unit: GH₵ ${fmtGHS(pr)} (${mg}% margin)`;
        pfHint.style.color = pr >= 0 ? 'var(--success)' : 'var(--danger)';
      };
      pfPrice.addEventListener('input', syncMargin);
      pfCost.addEventListener('input', syncMargin);
      syncMargin();
      fileInp.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            const max = 420;
            let w = img.width, h = img.height;
            if (w > h && w > max) { h = Math.round(h * max / w); w = max; }
            else if (h > max) { w = Math.round(w * max / h); h = max; }
            canvas.width = w; canvas.height = h;
            canvas.getContext('2d').drawImage(img, 0, 0, w, h);
            uploadedPhotoData = canvas.toDataURL('image/jpeg', 0.8);
            toast('Photo ready! Click Save to apply.', 'success');
          };
          img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
      });
      mr.querySelector('#clear-photo-btn').addEventListener('click', () => {
        uploadedPhotoData = '';
        fileInp.value = '';
        toast('Reset to default studio illustration.', 'amber');
      });
      mr.querySelector('#prod-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const subcat = hasSubcats ? String(fd.get('subcategory') || divSubcats[0].id) : '';
        const targetDiv = hasSubcats ? divId : String(fd.get('divisionId') || divId);
        const payload = {
          divisionId: targetDiv,
          subcategory: hasSubcats ? subcat : targetDiv,
          group: targetDiv === 'filters' ? String(fd.get('group') || 'other') : '',
          name: String(fd.get('name')).trim(),
          brand: String(fd.get('brand')).trim(),
          size: String(fd.get('size')).trim(),
          grade: String(fd.get('grade') || '').trim(),
          price: Math.max(0, Number(fd.get('price')) || 0),
          costPrice: Math.max(0, Number(fd.get('costPrice')) || 0),
          stock: Math.max(0, parseInt(fd.get('stock'), 10) || 0),
          minStock: Math.max(0, parseInt(fd.get('minStock'), 10) || 0),
          unitsPerBox: Math.max(1, parseInt(fd.get('unitsPerBox'), 10) || 1),
          boxQtyVerify: false,
          spec: String(fd.get('spec') || '').trim(),
          fluidColor: String(fd.get('fluidColor') || '').trim(),
          description: String(fd.get('description') || '').trim(),
          image: uploadedPhotoData,
          needsReview: false
        };
        if (isEdit) {
          Object.keys(payload).forEach(k => {
            if (String(payload[k] ?? '') !== String(opened[k] ?? '')) existing[k] = payload[k];
          });
          toast(`Updated ${existing.name}.`, 'success');
        } else {
          state.products.unshift(Object.assign({
            id: 'sku-' + Date.now(),
            imageKey: divId === 'oil' ? (subcat === 'atf' ? 'atf1l' : subcat === 'coolant' ? 'coolantGreen' : subcat === 'brake-fluid' ? 'brakeFluid' : subcat === 'hydraulic' ? 'hydraulic' : subcat === 'gear-oil' ? 'gearOil' : 'hd5l') : divId === 'filters' ? 'filter' : divId === 'spark-plugs' ? 'plug' : 'brakeFluid'
          }, payload));
          toast(`Added ${payload.name} to inventory.`, 'success');
        }
        saveState();
        closeModal();
        render();
      });
    });
  }

  function openAddDivisionModal() {
    requireAdmin('Add New Division', () => {
      const iconChoices = ['wrench', 'filter', 'battery', 'disc', 'zap', 'car', 'settings', 'package', 'layers', 'truck'];
      const colorChoices = ['#0284C7', '#059669', '#E11D48', '#7C3AED', '#EA580C', '#D97706', '#475569', '#0F172A'];
      showModal(`
        <div class="modal-backdrop">
          <div class="modal">
            <div class="modal-head">
              <h3>Add Store Division</h3>
              <button class="btn btn-ghost btn-icon btn-sm" data-close-modal>${icon('x', 18)}</button>
            </div>
            <form id="div-form">
              <div class="modal-body">
                <div class="field-label" style="margin-bottom:4px;">Quick Templates (click to autofill)</div>
                <div class="preset-grid" style="margin-bottom:16px;">
                  ${D.DIVISION_SUGGESTIONS.map((s, idx) => `
                    <button type="button" class="preset-chip" data-preset="${idx}">
                      ${icon(s.icon, 14)}<span>${esc(s.shortName)}</span>
                    </button>
                  `).join('')}
                </div>
                <div class="form-grid">
                  <div class="field full">
                    <label class="field-label">Division Name</label>
                    <input class="input" name="name" id="div-name" placeholder="e.g. Car Filters &amp; Plugs" required/>
                  </div>
                  <div class="field">
                    <label class="field-label">Icon</label>
                    <select class="select" name="icon" id="div-icon">
                      ${iconChoices.map(ic => `<option value="${ic}">${ic}</option>`).join('')}
                    </select>
                  </div>
                  <div class="field">
                    <label class="field-label">Accent Color</label>
                    <select class="select" name="color" id="div-color">
                      ${colorChoices.map(c => `<option value="${c}">${c}</option>`).join('')}
                    </select>
                  </div>
                  <div class="field full">
                    <label class="field-label">Details / Description</label>
                    <textarea class="textarea" name="description" id="div-desc" placeholder="Describe what parts or goods belong in this division..."></textarea>
                  </div>
                </div>
              </div>
              <div class="modal-foot">
                <button type="button" class="btn btn-outline" data-close-modal>Cancel</button>
                <button type="submit" class="btn btn-amber">${icon('folderPlus', 15)} Create Division</button>
              </div>
            </form>
          </div>
        </div>
      `, (mr) => {
        mr.querySelectorAll('[data-preset]').forEach(btn => {
          btn.addEventListener('click', () => {
            const p = D.DIVISION_SUGGESTIONS[Number(btn.dataset.preset)];
            mr.querySelector('#div-name').value = p.name;
            mr.querySelector('#div-icon').value = p.icon;
            mr.querySelector('#div-color').value = p.color;
            mr.querySelector('#div-desc').value = p.description;
          });
        });
        mr.querySelector('#div-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const name = String(fd.get('name')).trim();
          const color = String(fd.get('color'));
          const id = 'div-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Math.random().toString(36).slice(2, 5);
          state.divisions.push({
            id,
            branchId: 'new-atuabo',
            name,
            shortName: name.split(' ')[0],
            icon: String(fd.get('icon')),
            color,
            bg: color + '20',
            description: String(fd.get('description') || '').trim(),
            isCore: false
          });
          saveState();
          closeModal();
          render();
          toast(`Created division: ${name}`, 'success');
        });
      });
    });
  }

  // --------------------------------------------------------------------------
  // CSV Export & JSON Backup
  // --------------------------------------------------------------------------
  function exportSalesCSV() {
    const filtered = filterSalesByPeriod(state.sales, state.period, state.refDate);
    const headers = ['Date', 'Time', 'Product', 'Size', 'Category', 'Qty', 'Unit Price (GHS)', 'Total (GHS)', 'Payment', 'Seller', 'Note'];
    const rows = filtered.map(s => {
      const dt = new Date(s.timestamp);
      return [
        dt.toISOString().slice(0, 10),
        dt.toTimeString().slice(0, 5),
        s.productName,
        s.size,
        s.subcategory,
        s.qty,
        s.unitPrice.toFixed(2),
        s.total.toFixed(2),
        s.paymentMethod,
        s.sellerName,
        s.note || ''
      ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',');
    });
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Sackious_Ventures_${state.period}_${state.refDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Exported ${filtered.length} sales to CSV.`, 'success');
  }

  function exportBackupJSON() {
    const blob = new Blob([JSON.stringify(getShared(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Sackious_Ventures_Backup_${isoDateInput()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Full backup JSON downloaded.', 'success');
  }

  function exportCreditsCSV() {
    const headers = ['Customer', 'Phone', 'Location', 'Due Date', 'Status', 'Total (GHS)', 'Paid (GHS)', 'Left to Pay (GHS)', 'Items Taken'];
    const rows = state.credits.map(c => {
      const sum = creditSummary(c);
      const itemsStr = (c.items || []).map(i => `${i.qty}x ${i.productName} (${i.size})`).join('; ');
      return [
        c.customerName, c.phone || '', c.location || '', c.dueDate || '',
        sum.status.toUpperCase(), sum.total.toFixed(2), sum.paid.toFixed(2), sum.balance.toFixed(2), itemsStr
      ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',');
    });
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Sackious_Ventures_Credit_${isoDateInput()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Exported ${state.credits.length} credit records to CSV.`, 'success');
  }

  function exportPurchasesCSV() {
    const filtered = filterSalesByPeriod(state.purchases, state.period, state.refDate);
    const headers = ['Date', 'Time', 'Product', 'Size', 'Boxes', 'Units/Box (Q)', 'Extra Loose', 'Total Units Added', 'Cost/Box (GHS)', 'Total Cost (GHS)', 'Supplier', 'Note'];
    const rows = filtered.map(p => {
      const dt = new Date(p.timestamp);
      return [
        dt.toISOString().slice(0, 10), dt.toTimeString().slice(0, 5), p.productName, p.size,
        p.boxes, p.unitsPerBox, p.extraUnits || 0, p.totalUnits,
        (p.costPerBox || 0).toFixed(2), (p.totalCost || 0).toFixed(2), p.supplier || '', p.note || ''
      ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',');
    });
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Sackious_Ventures_Purchases_${state.period}_${state.refDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Exported ${filtered.length} purchase records to CSV.`, 'success');
  }

  function exportPnLCSV() {
    const sales = filterSalesByPeriod(state.sales, state.period, state.refDate);
    const purchases = filterSalesByPeriod(state.purchases, state.period, state.refDate);
    const expenses = filterSalesByPeriod(state.expenses, state.period, state.refDate);
    const credPayments = filterCreditPaymentsByPeriod(state.period, state.refDate);

    const revenue = sales.reduce((s, x) => s + Number(x.total || 0), 0);
    const cogs = sales.reduce((s, x) => s + getSaleTotalCost(x), 0);
    const grossProfit = revenue - cogs;
    const totalExp = expenses.reduce((s, x) => s + Number(x.amount || 0), 0);
    const netProfit = grossProfit - totalExp;
    const purchaseSpend = purchases.reduce((s, x) => s + Number(x.totalCost || 0), 0);
    const cashMomoSales = sales.filter(x => x.paymentMethod !== 'Credit').reduce((s, x) => s + Number(x.total || 0), 0);
    const creditRepay = credPayments.reduce((s, x) => s + Number(x.amount || 0), 0);
    const netCash = cashMomoSales + creditRepay - purchaseSpend - totalExp;

    const lines = [
      ['Sackious Ventures — Profit & Loss Statement', periodLabel(state.period, state.refDate)],
      ['Metric', 'Amount (GHS)'],
      ['Sales Revenue (Total)', revenue.toFixed(2)],
      ['Cost of Goods Sold (COGS)', cogs.toFixed(2)],
      ['Gross Profit', grossProfit.toFixed(2)],
      ['Gross Margin (%)', (revenue > 0 ? (grossProfit / revenue) * 100 : 0).toFixed(1)],
      ['Operating Expenses', totalExp.toFixed(2)],
      ['Net Profit / (Loss)', netProfit.toFixed(2)],
      ['Net Margin (%)', (revenue > 0 ? (netProfit / revenue) * 100 : 0).toFixed(1)],
      ['', ''],
      ['Cash Flow Summary', 'Amount (GHS)'],
      ['Cash & MoMo Sales Collected', cashMomoSales.toFixed(2)],
      ['Credit Repayments Collected', creditRepay.toFixed(2)],
      ['Box Purchases Spend (Out)', purchaseSpend.toFixed(2)],
      ['Operating Expenses (Out)', totalExp.toFixed(2)],
      ['Net Cash Flow', netCash.toFixed(2)]
    ].map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','));

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Sackious_Ventures_PnL_${state.period}_${state.refDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Profit & Loss CSV downloaded.', 'success');
  }

  function openAddExpenseModal() {
    requireAdmin('Add Operating Expense', () => {
      showModal(`
        <div class="modal-backdrop">
          <div class="modal modal-sm">
            <div class="modal-head">
              <h3>Add Operating Expense</h3>
              <button class="btn btn-ghost btn-icon btn-sm" data-close-modal>${icon('x', 18)}</button>
            </div>
            <form id="expense-form">
              <div class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
                <div class="field">
                  <label class="field-label">Expense Category</label>
                  <select class="select" name="category">
                    ${D.EXPENSE_CATEGORIES.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
                  </select>
                </div>
                <div class="field">
                  <label class="field-label">Description *</label>
                  <input class="input" name="description" placeholder="e.g. Waybill from Tarkwa depot" required/>
                </div>
                <div class="form-grid">
                  <div class="field">
                    <label class="field-label">Amount (GH₵) *</label>
                    <input class="input tabular" type="number" step="0.01" min="0.01" name="amount" required/>
                  </div>
                  <div class="field">
                    <label class="field-label">Date</label>
                    <input class="input" type="date" name="date" value="${isoDateInput()}"/>
                  </div>
                </div>
              </div>
              <div class="modal-foot">
                <button type="button" class="btn btn-outline" data-close-modal>Cancel</button>
                <button type="submit" class="btn btn-amber">${icon('check', 15)} Save Expense</button>
              </div>
            </form>
          </div>
        </div>
      `, (mr) => {
        mr.querySelector('#expense-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const amt = Math.max(0, Number(fd.get('amount')) || 0);
          if (amt <= 0) return;
          const dtStr = String(fd.get('date') || isoDateInput());
          state.expenses.unshift({
            id: 'exp-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
            category: String(fd.get('category')),
            description: String(fd.get('description')).trim(),
            amount: amt,
            recordedBy: state.user ? state.user.name : 'Owner',
            timestamp: new Date(dtStr + 'T' + new Date().toTimeString().slice(0, 8)).toISOString(),
            isDemo: false
          });
          saveState();
          closeModal();
          render();
          toast(`Recorded expense: GH₵ ${fmtGHS(amt)}`, 'amber');
        });
      });
    });
  }

  function buildPnLChartSVG(sales, expenses, period, refDateStr) {
    const ref = refDateStr ? new Date(refDateStr + 'T12:00:00') : new Date();
    let buckets = [];
    if (period === 'daily') {
      buckets = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18].map(h => ({ label: `${h}:00`, short: `${h}`, key: h, rev: 0, cost: 0 }));
      sales.forEach(s => { const b = buckets.find(x => x.key === new Date(s.timestamp).getHours()); if (b) { b.rev += Number(s.total || 0); b.cost += getSaleTotalCost(s); } });
      expenses.forEach(e => { const b = buckets.find(x => x.key === new Date(e.timestamp).getHours()); if (b) b.cost += Number(e.amount || 0); });
    } else if (period === 'weekly') {
      const { start } = getWeekBounds(ref);
      buckets = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((n, i) => {
        const d = new Date(start); d.setDate(start.getDate() + i);
        return { label: n, short: n, date: d, rev: 0, cost: 0 };
      });
      sales.forEach(s => { const dt = new Date(s.timestamp); const b = buckets.find(x => sameDay(x.date, dt)); if (b) { b.rev += Number(s.total || 0); b.cost += getSaleTotalCost(s); } });
      expenses.forEach(e => { const dt = new Date(e.timestamp); const b = buckets.find(x => sameDay(x.date, dt)); if (b) b.cost += Number(e.amount || 0); });
    } else if (period === 'monthly') {
      buckets = ['W1', 'W2', 'W3', 'W4', 'W5'].map((w, i) => ({ label: `Week ${i + 1}`, short: w, idx: i, rev: 0, cost: 0 }));
      sales.forEach(s => { const idx = Math.min(4, Math.floor((new Date(s.timestamp).getDate() - 1) / 7)); buckets[idx].rev += Number(s.total || 0); buckets[idx].cost += getSaleTotalCost(s); });
      expenses.forEach(e => { const idx = Math.min(4, Math.floor((new Date(e.timestamp).getDate() - 1) / 7)); buckets[idx].cost += Number(e.amount || 0); });
    } else {
      buckets = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map((m, i) => ({ label: m, short: m, idx: i, rev: 0, cost: 0 }));
      sales.forEach(s => { const m = new Date(s.timestamp).getMonth(); buckets[m].rev += Number(s.total || 0); buckets[m].cost += getSaleTotalCost(s); });
      expenses.forEach(e => { const m = new Date(e.timestamp).getMonth(); buckets[m].cost += Number(e.amount || 0); });
    }

    const maxVal = Math.max(100, ...buckets.map(b => Math.max(b.rev, b.cost)));
    const W = 640, H = 236, padL = 48, padR = 14, padT = 18, padB = 34;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const slot = plotW / buckets.length;
    const barW = Math.min(20, Math.max(7, slot * 0.34));

    const grid = [0, 0.25, 0.5, 0.75, 1].map(f => {
      const y = padT + plotH * (1 - f);
      const lbl = Math.round(maxVal * f);
      return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="currentColor" stroke-opacity="0.1" stroke-dasharray="3 3"/>
              <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.55">${lbl >= 1000 ? (lbl / 1000).toFixed(1) + 'k' : lbl}</text>`;
    }).join('');

    const bars = buckets.map((b, i) => {
      const cx = padL + i * slot + slot / 2;
      const rh = Math.max(b.rev > 0 ? 3 : 0, (b.rev / maxVal) * plotH);
      const ch = Math.max(b.cost > 0 ? 3 : 0, (b.cost / maxVal) * plotH);
      const net = b.rev - b.cost;
      return `
        <g>
          <title>${esc(b.label)} · Revenue: GH₵ ${fmtGHS(b.rev)} · Cost+Exp: GH₵ ${fmtGHS(b.cost)} · Net: ${net >= 0 ? '+' : ''}GH₵ ${fmtGHS(net)}</title>
          <rect x="${cx - barW - 1.5}" y="${padT + plotH - rh}" width="${barW}" height="${rh}" rx="4" fill="#059669"/>
          <rect x="${cx + 1.5}" y="${padT + plotH - ch}" width="${barW}" height="${ch}" rx="4" fill="#94A3B8"/>
          <text x="${cx}" y="${H - 12}" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" opacity="0.65">${esc(b.short)}</text>
        </g>`;
    }).join('');

    return `<svg class="bar-chart-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${grid}${bars}</svg>`;
  }

  // --------------------------------------------------------------------------
  // SVG Bar Chart Builder (Zero external dependency)
  // --------------------------------------------------------------------------
  function buildSalesChartSVG(sales, period, refDateStr) {
    const ref = refDateStr ? new Date(refDateStr + 'T12:00:00') : new Date();
    let buckets = [];
    if (period === 'daily') {
      const hours = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
      buckets = hours.map(h => ({ label: `${h}:00`, short: `${h}`, val: 0, units: 0 }));
      sales.forEach(s => {
        const h = new Date(s.timestamp).getHours();
        const b = buckets.find(x => Number(x.short) === h);
        if (b) { b.val += s.total; b.units += s.qty; }
      });
    } else if (period === 'weekly') {
      const { start } = getWeekBounds(ref);
      const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      buckets = dayNames.map((n, i) => {
        const d = new Date(start); d.setDate(start.getDate() + i);
        return { label: n, short: n, date: d, val: 0, units: 0 };
      });
      sales.forEach(s => {
        const dt = new Date(s.timestamp);
        const b = buckets.find(x => sameDay(x.date, dt));
        if (b) { b.val += s.total; b.units += s.qty; }
      });
    } else if (period === 'monthly') {
      buckets = [
        { label: 'Wk 1 (1–7)', short: 'W1', val: 0, units: 0 },
        { label: 'Wk 2 (8–14)', short: 'W2', val: 0, units: 0 },
        { label: 'Wk 3 (15–21)', short: 'W3', val: 0, units: 0 },
        { label: 'Wk 4 (22–28)', short: 'W4', val: 0, units: 0 },
        { label: 'Wk 5 (29–31)', short: 'W5', val: 0, units: 0 }
      ];
      sales.forEach(s => {
        const d = new Date(s.timestamp).getDate();
        const idx = Math.min(4, Math.floor((d - 1) / 7));
        buckets[idx].val += s.total;
        buckets[idx].units += s.qty;
      });
    } else {
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      buckets = months.map((m, i) => ({ label: m, short: m, idx: i, val: 0, units: 0 }));
      sales.forEach(s => {
        const m = new Date(s.timestamp).getMonth();
        buckets[m].val += s.total;
        buckets[m].units += s.qty;
      });
    }

    const maxVal = Math.max(100, ...buckets.map(b => b.val));
    const W = 640, H = 228, padL = 46, padR = 16, padT = 18, padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const barSlot = plotW / buckets.length;
    const barW = Math.min(36, Math.max(14, barSlot * 0.62));

    const gridLines = [0, 0.25, 0.5, 0.75, 1].map(f => {
      const y = padT + plotH * (1 - f);
      const lbl = Math.round(maxVal * f);
      return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="currentColor" stroke-opacity="0.1" stroke-dasharray="3 3"/>
              <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.55">${lbl >= 1000 ? (lbl / 1000).toFixed(1) + 'k' : lbl}</text>`;
    }).join('');

    const bars = buckets.map((b, i) => {
      const x = padL + i * barSlot + (barSlot - barW) / 2;
      const bh = Math.max(b.val > 0 ? 4 : 0, (b.val / maxVal) * plotH);
      const y = padT + plotH - bh;
      return `
        <g>
          <title>${esc(b.label)}: GH₵ ${fmtGHS(b.val)} (${b.units} units)</title>
          <rect x="${x}" y="${y}" width="${barW}" height="${bh}" rx="6" fill="url(#svBarGrad)"/>
          ${b.val > 0 && buckets.length <= 12 ? `<text x="${x + barW / 2}" y="${Math.max(12, y - 5)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="currentColor" opacity="0.72">${b.units}</text>` : ''}
          <text x="${x + barW / 2}" y="${H - 12}" text-anchor="middle" font-size="10.5" font-weight="600" fill="currentColor" opacity="0.65">${esc(b.short)}</text>
        </g>`;
    }).join('');

    return `
      <svg class="bar-chart-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="svBarGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#F59E0B"/>
            <stop offset="100%" stop-color="#D97706"/>
          </linearGradient>
        </defs>
        ${gridLines}
        ${bars}
      </svg>`;
  }

  // --------------------------------------------------------------------------
  // Views
  // --------------------------------------------------------------------------
  function renderAuthScreen() {
    const totalSKUs = state.products.length;
    return `
      <div class="auth-screen">
        <section class="auth-hero">
          <div class="auth-brand">
            ${brandLogo(48, 'dark')}
            <div class="auth-brand-text">
              <h1>Sackious Ventures</h1>
              <p>Business Control Center</p>
            </div>
          </div>

          <div class="auth-hero-copy">
            <div class="auth-hero-eyebrow">${icon('sparkles', 13)} New Atuabo &amp; Blocks Production</div>
            <h2>Run every bottle, sale &amp; stock count with clarity.</h2>
            <p>Built for both laptop and phone — tick daily sales in one tap, track stock left in real time, and review Daily, Weekly, Monthly &amp; Yearly Ghana Cedis reports across all divisions.</p>
          </div>

          <div class="auth-stats-strip">
            <div><div class="auth-stat-val tabular">2</div><div class="auth-stat-lbl">Business Branches</div></div>
            <div><div class="auth-stat-val tabular">${totalSKUs}</div><div class="auth-stat-lbl">Catalogued SKUs</div></div>
            <div><div class="auth-stat-val tabular">${state.divisions.length}</div><div class="auth-stat-lbl">Active Divisions</div></div>
          </div>
        </section>

        <section class="auth-panel">
          <div class="auth-card">
            <div class="auth-card-mobile-logo">${brandLogo(60, 'dark')}</div>
            <h3>Welcome back</h3>
            <p>Sign in with the email and password the owner gave you.</p>

            <form id="login-form" style="display:flex;flex-direction:column;gap:12px;">
              <div class="field">
                <label class="field-label" for="login-email">Email</label>
                <input class="input" type="email" id="login-email" autocomplete="username" required/>
              </div>
              <div class="field">
                <label class="field-label" for="login-password">Password</label>
                <input class="input" type="password" id="login-password" autocomplete="current-password" required/>
              </div>
              <div id="login-error" role="alert" style="color:var(--danger);font-size:12.5px;font-weight:600;">${esc(authError)}</div>
              <button class="btn btn-primary" type="submit" id="login-submit" style="width:100%;" ${booting ? 'disabled' : ''}>${booting ? 'Connecting…' : 'Sign in'}</button>
            </form>

            <div class="auth-divider">secure branch workspace</div>

            <div class="auth-note" style="margin-top:0;">
              ${icon('shieldCheck', 17)}
              <span>Price edits, restocks, new divisions &amp; voiding sales are for the <strong>Owner and Managers</strong>.</span>
            </div>
          </div>
        </section>
      </div>`;
  }

  function renderBranchScreen() {
    const oilUnitsLeft = state.products.reduce((s, p) => s + p.stock, 0);
    const todayUnits = filterSalesByPeriod(state.sales, 'daily', isoDateInput()).reduce((s, x) => s + x.qty, 0);
    const invVal = state.products.reduce((s, p) => s + (p.stock * p.price), 0);

    return `
      <div class="store-screen">
        <header class="store-topbar">
          <div class="brand-inline">
            ${brandLogo(36, 'dark')}
            <div>
              <strong>Sackious Ventures</strong>
              <span>Select a Store Branch</span>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <button class="btn btn-ghost btn-icon" id="toggle-theme-btn" title="Toggle theme">${icon(state.theme === 'dark' ? 'sun' : 'moon', 18)}</button>
            <button class="btn btn-outline btn-sm" id="btn-signout">${icon('logOut', 14)} <span class="hide-mobile">Sign out</span></button>
          </div>
        </header>

        <main class="store-container">
          <div class="store-header">
            <h1>Hello, ${esc(state.user.name.split(' ')[0])}</h1>
            <p>Choose a branch to open. We're focused on <strong>New Atuabo (Oils &amp; Car Spare Parts)</strong> first.</p>
          </div>

          <div class="branch-grid">
            ${D.BRANCHES.map(b => {
              const active = b.status === 'active';
              return `
                <button type="button" class="branch-card ${active ? 'is-active' : 'is-coming'}" data-open-branch="${b.id}">
                  <div class="branch-card-top">
                    <div class="branch-icon-box ${b.accent}">${icon(b.icon, 28)}</div>
                    ${active
                      ? `<span class="badge badge-success">${icon('checkCircle2', 12)} Active Store</span>`
                      : `<span class="badge badge-neutral">${icon('clock', 12)} Phase 2</span>`}
                  </div>
                  <div>
                    <h2>${esc(b.name)}</h2>
                    <div class="branch-sub">${esc(b.subtitle)}</div>
                  </div>
                  <p class="branch-desc">${esc(b.description)}</p>
                  ${active ? `
                    <div class="branch-metrics">
                      <div class="branch-metric"><strong class="tabular">${state.products.length}</strong><span>Products</span></div>
                      <div class="branch-metric"><strong class="tabular">${oilUnitsLeft}</strong><span>Units Left</span></div>
                      <div class="branch-metric"><strong class="tabular">${todayUnits}</strong><span>Sold Today</span></div>
                    </div>
                  ` : `
                    <div class="branch-metrics">
                      <div class="branch-metric"><strong>5" / 6" / 9"</strong><span>Block Sizes</span></div>
                      <div class="branch-metric"><strong>Queued</strong><span>Setup Stage</span></div>
                      <div class="branch-metric"><strong>Ready</strong><span>Next Rollout</span></div>
                    </div>
                  `}
                  <div class="branch-footer">
                    <span class="branch-loc">${icon('mapPin', 13)} ${esc(b.location)}</span>
                    <span class="btn ${active ? 'btn-amber' : 'btn-outline'} btn-sm">
                      ${active ? `Open Store ${icon('arrowUpRight', 14)}` : 'Preview'}
                    </span>
                  </div>
                </button>`;
            }).join('')}
          </div>

          <div class="auth-note" style="margin-top:24px;max-width:680px;">
            ${icon('wallet', 17)}
            <span>Total estimated New Atuabo stock value: <strong class="tabular">GH₵ ${fmtGHS(invVal)}</strong> across <strong>${state.divisions.length} division${state.divisions.length > 1 ? 's' : ''}</strong>. Click <strong>New Atuabo Branch</strong> to manage oils, tick daily sales, and view analytics.</span>
          </div>
        </main>
      </div>`;
  }

  function renderDemoBanner() {
    if (!state.hasDemoData) return '';
    return `
      <div class="demo-banner no-print">
        <div class="demo-banner-left">
          ${icon('info', 16)}
          <span>Showing <strong>sample sales history &amp; estimated GH₵ prices</strong> so you can explore all reports immediately. Ready to go live?</span>
        </div>
        <button class="btn btn-outline btn-sm" id="btn-clear-demo">${icon('lock', 12)} Clear Demo Sales</button>
      </div>`;
  }

  function renderDashboardView() {
    const filteredSales = filterSalesByPeriod(state.sales, state.period, state.refDate);
    const unitsSold = filteredSales.reduce((s, x) => s + x.qty, 0);
    const revenue = filteredSales.reduce((s, x) => s + x.total, 0);
    const totalRemaining = state.products.reduce((s, p) => s + p.stock, 0);
    const stockValue = state.products.reduce((s, p) => s + p.stock * p.price, 0);
    const lowStockItems = state.products.filter(isLowStock);

    // Breakdown by oil subcategory / division
    const catTotals = {};
    filteredSales.forEach(s => {
      const k = s.subcategory || s.divisionId || 'other';
      catTotals[k] = (catTotals[k] || { rev: 0, units: 0 });
      catTotals[k].rev += s.total;
      catTotals[k].units += s.qty;
    });
    const catEntries = Object.entries(catTotals).sort((a, b) => b[1].rev - a[1].rev).slice(0, 6);
    const maxCatRev = Math.max(1, ...catEntries.map(e => e[1].rev));

    // Top products in period
    const prodTotals = {};
    filteredSales.forEach(s => {
      if (!prodTotals[s.productId]) prodTotals[s.productId] = { name: s.productName, size: s.size, qty: 0, rev: 0, productId: s.productId };
      prodTotals[s.productId].qty += s.qty;
      prodTotals[s.productId].rev += s.total;
    });
    const topProds = Object.values(prodTotals).sort((a, b) => b.rev - a.rev).slice(0, 6);

    return `
      ${renderDemoBanner()}
      <div class="period-bar">
        <div class="segmented" role="tablist">
          ${['daily', 'weekly', 'monthly', 'yearly'].map(p => `
            <button type="button" class="seg-btn ${state.period === p ? 'active' : ''}" data-period="${p}">${p[0].toUpperCase() + p.slice(1)}</button>
          `).join('')}
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;" class="no-print">
          <div class="date-control">
            ${icon('calendar', 14)}
            <input type="date" id="ref-date-input" value="${esc(state.refDate)}"/>
          </div>
          <button class="btn btn-outline btn-sm" id="btn-export-csv">${icon('download', 14)} Export CSV</button>
          <button class="btn btn-outline btn-sm hide-mobile" id="btn-print-report">${icon('printer', 14)} Print</button>
        </div>
      </div>

      <div style="font-size:12.5px;color:var(--ink-muted);margin:-10px 0 14px;font-weight:600;">
        Showing accounting period: <strong style="color:var(--ink);">${esc(periodLabel(state.period, state.refDate))}</strong>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">Total Revenue</span><span class="kpi-icon amber">${icon('banknote', 17)}</span></div>
          <div class="kpi-val tabular">GH₵ ${fmtGHS(revenue)}</div>
          <div class="kpi-foot">${icon('trendingUp', 13)} ${filteredSales.length} recorded sale${filteredSales.length === 1 ? '' : 's'}</div>
        </div>
        <div class="kpi-card" style="cursor:pointer;" data-go-tab="pnl">
          <div class="kpi-top"><span class="kpi-label">Gross Profit</span><span class="kpi-icon green">${icon('scale', 17)}</span></div>
          <div class="kpi-val tabular" style="color:${filteredSales.reduce((s, x) => s + getSaleGrossProfit(x), 0) >= 0 ? 'var(--success)' : 'var(--danger)'};">GH₵ ${fmtGHS(filteredSales.reduce((s, x) => s + getSaleGrossProfit(x), 0))}</div>
          <div class="kpi-foot">Margin: <strong>${revenue > 0 ? ((filteredSales.reduce((s, x) => s + getSaleGrossProfit(x), 0) / revenue) * 100).toFixed(1) : '0.0'}%</strong> · Open P&amp;L →</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">Stock Remaining</span><span class="kpi-icon blue">${icon('package', 17)}</span></div>
          <div class="kpi-val tabular">${totalRemaining}</div>
          <div class="kpi-foot">Retail: <strong class="tabular">GH₵ ${fmtGHS(stockValue, false)}</strong></div>
        </div>
        <div class="kpi-card" style="cursor:pointer;" id="kpi-low-stock">
          <div class="kpi-top"><span class="kpi-label">Low / Out of Stock</span><span class="kpi-icon red">${icon('alertTriangle', 17)}</span></div>
          <div class="kpi-val tabular">${lowStockItems.length}</div>
          <div class="kpi-foot">Click to review &amp; restock</div>
        </div>
      </div>

      <div class="analytics-grid">
        <div class="panel">
          <div class="panel-head">
            <div>
              <h3>Sales Trend (${state.period[0].toUpperCase() + state.period.slice(1)})</h3>
              <p>${unitsSold} unit${unitsSold === 1 ? '' : 's'} sold · Revenue in GH₵ with units above each bar</p>
            </div>
            <span class="badge badge-amber">${esc(state.period)}</span>
          </div>
          <div class="panel-body">
            <div class="chart-wrap">${buildSalesChartSVG(filteredSales, state.period, state.refDate)}</div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <div>
              <h3>By Category</h3>
              <p>Top revenue oil subcategories</p>
            </div>
          </div>
          <div class="panel-body">
            ${catEntries.length ? `
              <div class="breakdown-list">
                ${catEntries.map(([cid, data]) => {
                  const meta = getSubcatMeta(cid);
                  const pct = Math.round((data.rev / maxCatRev) * 100);
                  return `
                    <div class="breakdown-row">
                      <div class="breakdown-meta">
                        <span class="breakdown-name"><span class="dot" style="background:${meta.color};"></span>${esc(meta.label)}</span>
                        <span class="tabular"><strong>GH₵ ${fmtGHS(data.rev, false)}</strong> <span style="color:var(--ink-muted);">· ${data.units}</span></span>
                      </div>
                      <div class="progress-track"><div class="progress-fill" style="width:${pct}%;background:${meta.color};"></div></div>
                    </div>`;
                }).join('')}
              </div>
            ` : `<div class="empty-state" style="padding:24px;">No sales recorded in this period yet.</div>`}
          </div>
        </div>
      </div>

      <div class="analytics-grid" style="grid-template-columns:1.25fr 1fr;">
        <div class="panel">
          <div class="panel-head">
            <div><h3>Top Selling Oils</h3><p>Best performers in selected period</p></div>
            <button class="btn btn-soft-amber btn-sm no-print" data-go-tab="counter">${icon('checkSquare', 13)} Open Counter</button>
          </div>
          <div class="table-scroll">
            <table class="table" style="min-width:440px;">
              <thead><tr><th>Product</th><th class="num">Units</th><th class="num">Revenue</th></tr></thead>
              <tbody>
                ${topProds.length ? topProds.map(tp => `
                  <tr style="cursor:pointer;" data-open-prod="${tp.productId}">
                    <td><strong>${esc(tp.name)}</strong><div style="font-size:11px;color:var(--ink-muted);">${esc(tp.size)}</div></td>
                    <td class="num tabular"><strong>${tp.qty}</strong></td>
                    <td class="num tabular">GH₵ ${fmtGHS(tp.rev)}</td>
                  </tr>
                `).join('') : `<tr><td colspan="3" style="text-align:center;color:var(--ink-muted);padding:24px;">No sales yet in this period.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <div><h3>Needs Restock</h3><p>Items at or below alert level</p></div>
            <span class="badge badge-danger">${lowStockItems.length}</span>
          </div>
          <div class="panel-body" style="padding:10px 18px;">
            ${lowStockItems.length ? lowStockItems.slice(0, 6).map(item => `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 0;border-bottom:1px solid var(--border);cursor:pointer;" data-open-prod="${item.id}">
                <div style="min-width:0;">
                  <strong style="display:block;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(item.name)}</strong>
                  <span style="font-size:11px;color:var(--ink-muted);">${esc(item.size)} · Alert ≤ ${item.minStock}</span>
                </div>
                <span class="stock-pill ${item.stock === 0 ? 'out' : 'low'} tabular">${item.stock} left</span>
              </div>
            `).join('') : `<div style="padding:22px 0;text-align:center;color:var(--success);font-weight:700;">All stock levels look healthy!</div>`}
          </div>
        </div>
      </div>`;
  }

  function renderDivisionsView() {
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:18px;">
        <div>
          <h2 style="margin:0;font-size:20px;font-weight:800;">New Atuabo Divisions</h2>
          <p style="margin:2px 0 0;color:var(--ink-muted);font-size:13px;">Select a division to manage products, or add new divisions like Filters, Batteries, or Brake Pads.</p>
        </div>
        <button class="btn btn-amber" id="btn-add-division">${icon('folderPlus', 14)} Add Division</button>
      </div>

      <div class="division-grid">
        ${state.divisions.map(d => {
          const items = state.products.filter(p => p.divisionId === d.id);
          const units = items.reduce((s, p) => s + p.stock, 0);
          const val = items.reduce((s, p) => s + p.stock * p.price, 0);
          return `
            <button type="button" class="division-card" data-open-division="${d.id}">
              <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;">
                <div class="division-icon" style="background:${d.bg || '#FEF3C7'};color:${d.color || '#D97706'};">${icon(d.icon || 'package', 24)}</div>
                ${d.isCore ? `<span class="badge badge-amber">Core Division</span>` : `<span class="badge badge-neutral">Custom</span>`}
              </div>
              <div>
                <h3>${esc(d.name)}</h3>
                <p>${esc(d.description || 'Products & spare parts stocked at New Atuabo.')}</p>
              </div>
              <div class="division-stats">
                <div><strong class="tabular">${items.length}</strong><br/>SKUs</div>
                <div><strong class="tabular">${units}</strong><br/>Units Left</div>
                <div style="margin-left:auto;text-align:right;"><strong class="tabular">GH₵ ${fmtGHS(val, false)}</strong><br/>Stock Value</div>
              </div>
            </button>`;
        }).join('')}

        <button type="button" class="division-card division-card-add" id="btn-add-division-card">
          ${icon('folderPlus', 30)}
          <div>
            <h3 style="margin-bottom:4px;">Add Another Division</h3>
            <p>Filters, Batteries, Brake Pads, Belts, Accessories &amp; more</p>
          </div>
          <span class="badge badge-neutral">${icon('lock', 11)} Owner &amp; managers</span>
        </button>
      </div>`;
  }

  function renderCounterView() {
    const activeDiv = getDivision(state.activeDivisionId);
    const isOil = activeDiv.id === 'oil';
    const divSubcats = D.getDivisionSubcategories(activeDiv.id);
    const hasSubcats = divSubcats.length > 0;
    let list = state.products.filter(p => p.divisionId === activeDiv.id);

    if (hasSubcats && state.selectedSubcat !== 'all') {
      list = list.filter(p => p.subcategory === state.selectedSubcat);
    }
    const hasGroups = activeDiv.id === 'filters';
    if (hasGroups && state.selectedGroup !== 'all') {
      list = list.filter(p => (p.group || 'other') === state.selectedGroup);
    }
    if (isOil && state.selectedSize !== 'all') {
      list = list.filter(p => D.sizeBucket(p.size) === state.selectedSize);
    }
    if (state.stockFilter === 'low') list = list.filter(p => p.stock > 0 && p.stock <= p.minStock);
    if (state.stockFilter === 'out') list = list.filter(p => p.stock === 0);
    if (state.stockFilter === 'review') list = list.filter(p => p.needsReview);

    const q = state.searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(p =>
        `${p.name} ${p.brand} ${p.grade || ''} ${p.size} ${p.spec || ''}`.toLowerCase().includes(q)
      );
    }

    if (state.sortBy === 'price-asc') list.sort((a, b) => a.price - b.price);
    else if (state.sortBy === 'price-desc') list.sort((a, b) => b.price - a.price);
    else if (state.sortBy === 'stock-asc') list.sort((a, b) => a.stock - b.stock);
    else if (state.sortBy === 'name') list.sort((a, b) => a.name.localeCompare(b.name));

    const divProducts = state.products.filter(p => p.divisionId === activeDiv.id);

    // Filters and plugs are shown under section headings (e.g. "Oil Filters · Toyota")
    const sectioned = hasGroups || activeDiv.id === 'spark-plugs';
    const sectionOf = p => {
      const si = divSubcats.findIndex(s => s.id === p.subcategory);
      const gi = hasGroups ? D.FILTER_GROUPS.findIndex(g => g.id === (p.group || 'other')) : 0;
      return (si < 0 ? divSubcats.length : si) * 10 + gi;
    };
    const sectionLabel = p => getSubcatMeta(p.subcategory).label
      + (hasGroups ? ` · ${D.FILTER_GROUPS.find(g => g.id === (p.group || 'other')).label}` : '');
    if (sectioned) list.sort((a, b) => sectionOf(a) - sectionOf(b));
    const startsSection = (p, i) => sectioned && (i === 0 || sectionOf(list[i - 1]) !== sectionOf(p));
    const sectionCount = p => list.filter(x => sectionOf(x) === sectionOf(p)).length;

    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <select class="select" id="div-switcher" style="width:auto;font-weight:700;">
            ${state.divisions.map(d => `<option value="${d.id}" ${d.id === activeDiv.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}
          </select>
          <span class="badge badge-neutral tabular">${list.length} showing</span>
        </div>
        <div style="display:flex;align-items:center;gap:7px;">
          <div class="segmented" style="padding:2px;">
            <button type="button" class="seg-btn ${state.viewMode === 'grid' ? 'active' : ''}" data-view="grid" style="padding:5px 9px;" title="Card view">${icon('grid', 15)}</button>
            <button type="button" class="seg-btn ${state.viewMode === 'list' ? 'active' : ''}" data-view="list" style="padding:5px 9px;" title="Checklist table view">${icon('list', 15)}</button>
          </div>
          <button class="btn btn-amber btn-sm" id="btn-add-product">${icon('plus', 14)} Add Item</button>
        </div>
      </div>

      <div class="toolbar">
        <div class="toolbar-row">
          <div class="search-box">
            ${icon('search', 16)}
            <input class="input" id="prod-search" value="${esc(state.searchQuery)}" placeholder="${sectioned ? 'Search name, brand or part number (e.g. Toyota, YZZD2, IK20TT)...' : 'Search oil, brand, grade (e.g. Shell, 20W-50, Toyota CVT)...'}"/>
          </div>
          ${isOil ? `
            <select class="select" id="size-filter" style="width:auto;">
              <option value="all" ${state.selectedSize === 'all' ? 'selected' : ''}>All Sizes</option>
              <option value="1L" ${state.selectedSize === '1L' ? 'selected' : ''}>1 Litre</option>
              <option value="4L" ${state.selectedSize === '4L' ? 'selected' : ''}>4L / 3.78L</option>
              <option value="5L" ${state.selectedSize === '5L' ? 'selected' : ''}>5 Litres</option>
              <option value="20L+" ${state.selectedSize === '20L+' ? 'selected' : ''}>16L–20L Bulk</option>
              <option value="Small" ${state.selectedSize === 'Small' ? 'selected' : ''}>Small (&lt;1L)</option>
            </select>
          ` : ''}
          <select class="select" id="stock-filter" style="width:auto;">
            <option value="all" ${state.stockFilter === 'all' ? 'selected' : ''}>All Stock</option>
            <option value="low" ${state.stockFilter === 'low' ? 'selected' : ''}>Low Stock</option>
            <option value="out" ${state.stockFilter === 'out' ? 'selected' : ''}>Out of Stock</option>
            <option value="review" ${state.stockFilter === 'review' ? 'selected' : ''}>Needs Verify</option>
          </select>
          <select class="select hide-mobile" id="sort-by" style="width:auto;">
            <option value="default" ${state.sortBy === 'default' ? 'selected' : ''}>Sheet Order</option>
            <option value="name" ${state.sortBy === 'name' ? 'selected' : ''}>Name A–Z</option>
            <option value="price-asc" ${state.sortBy === 'price-asc' ? 'selected' : ''}>Price: Low–High</option>
            <option value="price-desc" ${state.sortBy === 'price-desc' ? 'selected' : ''}>Price: High–Low</option>
            <option value="stock-asc" ${state.sortBy === 'stock-asc' ? 'selected' : ''}>Lowest Stock First</option>
          </select>
        </div>

        ${hasSubcats ? `
          <div class="chips-scroll">
            <button type="button" class="chip ${state.selectedSubcat === 'all' ? 'active' : ''}" data-subcat="all">
              All ${esc(activeDiv.shortName)} <span class="chip-count">${divProducts.length}</span>
            </button>
            ${divSubcats.map(sc => {
              const cnt = divProducts.filter(p => p.subcategory === sc.id).length;
              return `
                <button type="button" class="chip ${state.selectedSubcat === sc.id ? 'active' : ''}" data-subcat="${sc.id}">
                  ${icon(sc.icon, 13)} ${esc(sc.label)} <span class="chip-count">${cnt}</span>
                </button>`;
            }).join('')}
          </div>
        ` : ''}
        ${hasGroups ? `
          <div class="chips-scroll">
            ${[{ id: 'all', label: 'All Brands' }, ...D.FILTER_GROUPS].map(g => {
              const cnt = divProducts.filter(p => (state.selectedSubcat === 'all' || p.subcategory === state.selectedSubcat) && (g.id === 'all' || (p.group || 'other') === g.id)).length;
              return `<button type="button" class="chip ${state.selectedGroup === g.id ? 'active' : ''}" data-group="${g.id}">${g.label} <span class="chip-count">${cnt}</span></button>`;
            }).join('')}
          </div>
        ` : ''}
      </div>

      ${list.length === 0 ? `
        <div class="panel"><div class="empty-state">
          ${icon('packagePlus', 40)}
          <h3>${divProducts.length === 0 ? `No items in ${esc(activeDiv.name)} yet` : 'No matching items found'}</h3>
          <p>${divProducts.length === 0 ? 'Add your first product to start tracking stock and daily sales.' : 'Try adjusting your search or clearing the filter chips.'}</p>
          ${divProducts.length === 0
            ? `<button class="btn btn-amber" id="empty-add-prod">${icon('plus', 15)} Add First Product</button>`
            : `<button class="btn btn-outline" id="empty-clear-filters">Reset Filters</button>`}
        </div></div>
      ` : state.viewMode === 'grid' ? `
        <div class="product-grid">
          ${list.map((p, i) => {
            const sub = hasSubcats ? getSubcatMeta(p.subcategory) : { label: activeDiv.shortName, color: activeDiv.color, bg: activeDiv.bg };
            const sCls = p.stock === 0 ? 'out' : p.stock <= p.minStock ? 'low' : 'ok';
            const todaySold = soldTodayCount(p.id);
            const flashed = lastTickedProductId === p.id ? 'just-ticked' : '';
            const heading = startsSection(p, i)
              ? `<h3 style="grid-column:1/-1;margin:8px 0 0;font-size:15px;font-weight:800;">${esc(sectionLabel(p))} <span class="badge badge-neutral">${sectionCount(p)}</span></h3>`
              : '';
            return `${heading}
              <article class="product-card ${p.stock === 0 ? 'out-of-stock' : ''} ${flashed}">
                <div class="product-media" data-open-prod="${p.id}">
                  <span class="badge media-badge-top-left" style="background:${sub.bg};color:${sub.color};">${esc(sub.label)}</span>
                  <span class="badge badge-neutral media-badge-top-right tabular">${esc(p.size.replace(/litres?/i, 'L'))}</span>
                  ${todaySold > 0 ? `<span class="badge badge-success media-badge-bottom-left tabular">Today: ${todaySold}</span>` : ''}
                  ${mediaHTML(p)}
                </div>
                <div class="product-body">
                  <div class="product-brand">${esc(p.brand)} ${p.needsReview ? '· <span style="color:var(--accent);">Verify</span>' : ''}</div>
                  <h3 class="product-name" data-open-prod="${p.id}">${esc(p.name)}</h3>
                  <div class="product-meta">${esc(p.grade || p.spec || '')} · <strong class="tabular">Q: ${p.unitsPerBox || 1}/box</strong></div>
                  <div class="product-stats-row">
                    <div class="product-price tabular">${priceHTML(p, p.price % 1 !== 0)}</div>
                    <span class="stock-pill ${sCls} tabular">${p.stock} left</span>
                  </div>
                </div>
                <div class="product-actions">
                  <button type="button" class="tick-btn" data-quick-tick="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>
                    ${icon('check', 15)} ${p.stock <= 0 ? 'Sold Out' : 'Mark Sold'}
                  </button>
                  <button type="button" class="btn btn-outline btn-icon" data-sale-modal="${p.id}" title="Sell multiple / choose MoMo or Cash" ${p.stock <= 0 ? 'disabled' : ''}>
                    ${icon('plus', 15)}
                  </button>
                </div>
              </article>`;
          }).join('')}
        </div>
      ` : `
        <div class="panel">
          <div class="table-scroll">
            <table class="table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Category</th>
                  <th>Size</th>
                  <th class="num">Q/Box</th>
                  <th class="num">Price (GH₵)</th>
                  <th class="num">Left</th>
                  <th class="num">Sold Today</th>
                  <th style="text-align:right;">Quick Tick</th>
                </tr>
              </thead>
              <tbody>
                ${list.map((p, i) => {
                  const sub = hasSubcats ? getSubcatMeta(p.subcategory) : { label: activeDiv.shortName, color: activeDiv.color, bg: activeDiv.bg };
                  const sCls = p.stock === 0 ? 'out' : p.stock <= p.minStock ? 'low' : 'ok';
                  const todaySold = soldTodayCount(p.id);
                  const heading = startsSection(p, i)
                    ? `<tr><td colspan="8" style="background:var(--bg-subtle);font-weight:800;">${esc(sectionLabel(p))} (${sectionCount(p)})</td></tr>`
                    : '';
                  return `${heading}
                    <tr>
                      <td>
                        <div class="cell-prod" data-open-prod="${p.id}">
                          <div class="thumb-mini">${mediaHTML(p)}</div>
                          <div><strong>${esc(p.name)}</strong><span>${esc(p.brand)} · ${esc(p.grade || '')}</span></div>
                        </div>
                      </td>
                      <td><span class="badge" style="background:${sub.bg};color:${sub.color};">${esc(sub.label)}</span></td>
                      <td class="tabular">${esc(p.size)}</td>
                      <td class="num tabular" style="color:var(--ink-secondary);font-weight:700;">${p.unitsPerBox || 1}</td>
                      <td class="num tabular"><strong>${priceHTML(p)}</strong></td>
                      <td class="num"><span class="stock-pill ${sCls} tabular">${p.stock}</span></td>
                      <td class="num tabular" style="font-weight:700;color:${todaySold > 0 ? 'var(--success)' : 'var(--ink-muted)'};">${todaySold}</td>
                      <td style="text-align:right;white-space:nowrap;">
                        <button type="button" class="btn btn-success btn-sm" data-quick-tick="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>${icon('check', 13)} Sold</button>
                        <button type="button" class="btn btn-outline btn-icon btn-sm" data-sale-modal="${p.id}" ${p.stock <= 0 ? 'disabled' : ''} title="Custom qty / MoMo">${icon('plus', 13)}</button>
                      </td>
                    </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `}`;
  }

  function renderCreditView() {
    const q = state.creditSearch.trim().toLowerCase();
    const enriched = state.credits.map(c => ({ acct: c, sum: creditSummary(c) }));
    const totalIssued = enriched.reduce((s, x) => s + x.sum.total, 0);
    const totalPaid = enriched.reduce((s, x) => s + x.sum.paid, 0);
    const totalOwing = enriched.reduce((s, x) => s + x.sum.balance, 0);
    const openCount = enriched.filter(x => x.sum.status !== 'paid').length;

    let list = enriched;
    if (state.creditFilter !== 'all') list = list.filter(x => x.sum.status === state.creditFilter);
    if (q) {
      list = list.filter(x => {
        const hay = `${x.acct.customerName} ${x.acct.phone || ''} ${x.acct.location || ''} ${(x.acct.items || []).map(i => i.productName).join(' ')}`.toLowerCase();
        return hay.includes(q);
      });
    }

    return `
      ${renderDemoBanner()}
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">Total Left to Pay</span><span class="kpi-icon red">${icon('handCoins', 17)}</span></div>
          <div class="kpi-val tabular" style="color:var(--danger);">GH₵ ${fmtGHS(totalOwing)}</div>
          <div class="kpi-foot">${openCount} open credit ${openCount === 1 ? 'person' : 'people'}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">Total Credit Taken</span><span class="kpi-icon amber">${icon('receipt', 17)}</span></div>
          <div class="kpi-val tabular">GH₵ ${fmtGHS(totalIssued)}</div>
          <div class="kpi-foot">${state.credits.length} total account${state.credits.length === 1 ? '' : 's'}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">Amount Collected</span><span class="kpi-icon green">${icon('checkCircle2', 17)}</span></div>
          <div class="kpi-val tabular" style="color:var(--success);">GH₵ ${fmtGHS(totalPaid)}</div>
          <div class="kpi-foot">Deposits &amp; repayments</div>
        </div>
        <div class="kpi-card" style="cursor:pointer;" data-go-tab="counter">
          <div class="kpi-top"><span class="kpi-label">New Credit Sale</span><span class="kpi-icon blue">${icon('userPlus', 17)}</span></div>
          <div class="kpi-val" style="font-size:17px;">Go to Counter →</div>
          <div class="kpi-foot">Tap <strong>+</strong> &amp; pick Credit</div>
        </div>
      </div>

      <div class="toolbar">
        <div class="toolbar-row">
          <div class="search-box">
            ${icon('search', 16)}
            <input class="input" id="credit-search" value="${esc(state.creditSearch)}" placeholder="Search customer name, phone, location or item..."/>
          </div>
          <button class="btn btn-outline btn-sm" id="btn-export-credits-csv">${icon('download', 14)} Export CSV</button>
        </div>
        <div class="chips-scroll">
          ${[
            ['all', 'All Accounts', enriched.length],
            ['owing', 'Unpaid', enriched.filter(x => x.sum.status === 'owing').length],
            ['partial', 'Part Paid', enriched.filter(x => x.sum.status === 'partial').length],
            ['paid', 'Paid in Full', enriched.filter(x => x.sum.status === 'paid').length]
          ].map(([id, lbl, cnt]) => `
            <button type="button" class="chip ${state.creditFilter === id ? 'active' : ''}" data-cred-filter="${id}">${lbl} <span class="chip-count">${cnt}</span></button>
          `).join('')}
        </div>
      </div>

      ${list.length === 0 ? `
        <div class="panel"><div class="empty-state">
          ${icon('handCoins', 40)}
          <h3>No credit accounts match</h3>
          <p>To put an item on credit, open <strong>Sales Counter</strong>, tap the <strong>+</strong> button beside any item, and select <strong>Credit (Pay Later)</strong>.</p>
          <button class="btn btn-amber" data-go-tab="counter">Open Sales Counter</button>
        </div></div>
      ` : `
        <div class="credit-grid">
          ${list.map(({ acct, sum }) => {
            const pct = sum.total > 0 ? Math.min(100, Math.round((sum.paid / sum.total) * 100)) : 100;
            const statusBadge = sum.status === 'paid'
              ? '<span class="badge badge-success">Paid in Full</span>'
              : sum.status === 'partial'
                ? '<span class="badge badge-amber">Part Paid</span>'
                : '<span class="badge badge-danger">Unpaid</span>';
            return `
              <article class="credit-card ${sum.status === 'paid' ? 'settled' : ''}">
                <div class="credit-card-head">
                  <div class="credit-person">
                    <h3>${esc(acct.customerName)}</h3>
                    <div class="credit-person-meta">
                      ${acct.phone ? `<a href="tel:${esc(acct.phone.replace(/\s+/g, ''))}">${icon('phone', 12)} ${esc(acct.phone)}</a>` : ''}
                      ${acct.location ? `<span>${icon('mapPin', 12)} ${esc(acct.location)}</span>` : ''}
                      ${acct.dueDate ? `<span>${icon('calendar', 12)} Due: <strong>${esc(acct.dueDate)}</strong></span>` : ''}
                    </div>
                  </div>
                  ${statusBadge}
                </div>

                <div class="credit-amounts">
                  <div class="credit-amt"><small>Total Taken</small><strong class="tabular">GH₵ ${fmtGHS(sum.total)}</strong></div>
                  <div class="credit-amt paid"><small>Paid</small><strong class="tabular">GH₵ ${fmtGHS(sum.paid)}</strong></div>
                  <div class="credit-amt ${sum.balance > 0 ? 'owing' : 'paid'}"><small>Left to Pay</small><strong class="tabular">GH₵ ${fmtGHS(sum.balance)}</strong></div>
                </div>

                <div class="progress-track"><div class="progress-fill" style="width:${pct}%;background:${sum.status === 'paid' ? 'var(--success)' : sum.status === 'partial' ? 'var(--accent)' : 'var(--danger)'};"></div></div>

                <div class="credit-items-list">
                  <div style="font-size:10.5px;font-weight:800;text-transform:uppercase;letter-spacing:0.05em;color:var(--ink-muted);margin-bottom:2px;">Items Taken</div>
                  ${(acct.items || []).map(it => `
                    <div class="credit-item-row">
                      <span><strong>${it.qty}×</strong> ${esc(it.productName)} <small style="color:var(--ink-muted);">(${esc(it.size)})</small></span>
                      <strong class="tabular">GH₵ ${fmtGHS(it.total)}</strong>
                    </div>
                  `).join('')}
                </div>

                ${(acct.payments || []).length ? `
                  <div class="credit-pay-log">
                    <div style="font-weight:700;color:var(--ink-secondary);">Payment History:</div>
                    ${acct.payments.map(pm => `
                      <div class="credit-pay-row">
                        <span>${new Date(pm.timestamp).toLocaleDateString('en-GH', { day: 'numeric', month: 'short' })} · ${esc(pm.method)} ${pm.note ? '· ' + esc(pm.note) : ''}</span>
                        <strong class="tabular" style="color:var(--success);">+GH₵ ${fmtGHS(pm.amount)}</strong>
                      </div>
                    `).join('')}
                  </div>
                ` : ''}

                <div class="credit-actions">
                  <button type="button" class="btn btn-soft-danger btn-sm" data-del-credit="${acct.id}" title="Delete credit record (owner or manager)">${icon('trash2', 13)}</button>
                  ${sum.balance > 0.005
                    ? `<button type="button" class="btn btn-success btn-sm" data-pay-credit="${acct.id}">${icon('banknote', 14)} Record Payment</button>`
                    : `<span style="font-size:12px;color:var(--success);font-weight:700;">${icon('checkCircle2', 13)} Account settled</span>`}
                </div>
              </article>`;
          }).join('')}
        </div>
      `}`;
  }

  function renderPurchasesView() {
    const filtered = filterSalesByPeriod(state.purchases, state.period, state.refDate);
    const totalBoxes = filtered.reduce((s, x) => s + Number(x.boxes || 0), 0);
    const totalUnitsAdded = filtered.reduce((s, x) => s + Number(x.totalUnits || 0), 0);
    const totalSpend = filtered.reduce((s, x) => s + Number(x.totalCost || 0), 0);
    const lowStock = state.products.filter(isLowStock);

    return `
      ${renderDemoBanner()}
      <div class="period-bar">
        <div class="segmented">
          ${['daily', 'weekly', 'monthly', 'yearly'].map(p => `
            <button type="button" class="seg-btn ${state.period === p ? 'active' : ''}" data-period="${p}">${p[0].toUpperCase() + p.slice(1)}</button>
          `).join('')}
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;" class="no-print">
          <div class="date-control">
            ${icon('calendar', 14)}
            <input type="date" id="ref-date-input" value="${esc(state.refDate)}"/>
          </div>
          <button class="btn btn-outline btn-sm" id="btn-export-purchases-csv">${icon('download', 14)} CSV</button>
          <button class="btn btn-amber btn-sm" id="btn-new-purchase">${icon('boxes', 15)} + Record Purchase (Boxes)</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">Boxes Purchased</span><span class="kpi-icon amber">${icon('boxes', 17)}</span></div>
          <div class="kpi-val tabular">${totalBoxes}</div>
          <div class="kpi-foot">${esc(state.period)} deliveries</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">Units Added to Stock</span><span class="kpi-icon green">${icon('packagePlus', 17)}</span></div>
          <div class="kpi-val tabular">+${totalUnitsAdded}</div>
          <div class="kpi-foot">Auto-calculated from Q/box</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">Total Purchase Spend</span><span class="kpi-icon blue">${icon('wallet', 17)}</span></div>
          <div class="kpi-val tabular">GH₵ ${fmtGHS(totalSpend)}</div>
          <div class="kpi-foot">${filtered.length} purchase order${filtered.length === 1 ? '' : 's'}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">Low Stock Items</span><span class="kpi-icon red">${icon('alertTriangle', 17)}</span></div>
          <div class="kpi-val tabular">${lowStock.length}</div>
          <div class="kpi-foot">Ready for quick restock</div>
        </div>
      </div>

      ${lowStock.length ? `
        <div class="panel" style="margin-bottom:18px;">
          <div class="panel-head">
            <div><h3>Shortage / Low-Stock Quick Reorder</h3><p>Click <strong>Restock</strong> to add boxes — units per box (Q) is pre-filled from your sheet</p></div>
            <span class="badge badge-danger">${lowStock.length} low</span>
          </div>
          <div class="table-scroll">
            <table class="table" style="min-width:560px;">
              <thead><tr><th>Product</th><th class="num">Q / Box</th><th class="num">Current Left</th><th style="text-align:right;">Action</th></tr></thead>
              <tbody>
                ${lowStock.slice(0, 8).map(item => `
                  <tr>
                    <td><strong>${esc(item.name)}</strong><div style="font-size:11px;color:var(--ink-muted);">${esc(item.size)} · Alert ≤ ${item.minStock}</div></td>
                    <td class="num tabular"><strong>${item.unitsPerBox || 1}</strong>/box</td>
                    <td class="num"><span class="stock-pill ${item.stock === 0 ? 'out' : 'low'} tabular">${item.stock} left</span></td>
                    <td style="text-align:right;"><button type="button" class="btn btn-soft-amber btn-sm" data-restock-prod="${item.id}">${icon('boxes', 13)} Restock Boxes</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}

      <div class="panel">
        <div class="panel-head">
          <div>
            <h3>Purchase History · ${esc(periodLabel(state.period, state.refDate))}</h3>
            <p>Every recorded box purchase automatically increases remaining stock</p>
          </div>
          <span class="badge badge-neutral tabular">${filtered.length} entries</span>
        </div>
        <div class="table-scroll">
          <table class="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Product</th>
                <th>Calculation (Boxes × Q)</th>
                <th class="num">Units Added</th>
                <th class="num">Cost (GH₵)</th>
                <th>Supplier</th>
                <th style="text-align:right;" class="no-print">Action</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.length ? filtered.map(p => {
                const dt = new Date(p.timestamp);
                return `
                  <tr>
                    <td class="tabular" style="white-space:nowrap;">
                      <strong>${dt.toLocaleDateString('en-GH', { day: 'numeric', month: 'short', year: 'numeric' })}</strong>
                    </td>
                    <td>
                      <strong>${esc(p.productName)}</strong>
                      <div style="font-size:11px;color:var(--ink-muted);">${esc(p.size)} ${p.note ? '· ' + esc(p.note) : ''}</div>
                    </td>
                    <td class="tabular">
                      <span class="badge badge-neutral">${p.boxes} box${p.boxes === 1 ? '' : 'es'} × ${p.unitsPerBox}${p.extraUnits > 0 ? ` + ${p.extraUnits}` : ''}</span>
                    </td>
                    <td class="num tabular" style="color:var(--success);font-weight:800;">+${p.totalUnits}</td>
                    <td class="num tabular">${p.totalCost > 0 ? `GH₵ ${fmtGHS(p.totalCost)}` : '—'}</td>
                    <td style="font-size:12px;">${esc(p.supplier || '—')}</td>
                    <td style="text-align:right;" class="no-print">
                      <button type="button" class="btn btn-soft-danger btn-sm" data-rev-purchase="${p.id}" title="Reverse purchase & subtract stock">${icon('rotateCcw', 13)} Undo</button>
                    </td>
                  </tr>`;
              }).join('') : `<tr><td colspan="7" style="text-align:center;color:var(--ink-muted);padding:34px;">No purchases recorded in this period yet. Click <strong>+ Record Purchase (Boxes)</strong> to restock!</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function renderPnLView() {
    const sales = filterSalesByPeriod(state.sales, state.period, state.refDate);
    const purchases = filterSalesByPeriod(state.purchases, state.period, state.refDate);
    const expenses = filterSalesByPeriod(state.expenses, state.period, state.refDate);
    const credPayments = filterCreditPaymentsByPeriod(state.period, state.refDate);

    const revenue = sales.reduce((s, x) => s + Number(x.total || 0), 0);
    const cogs = sales.reduce((s, x) => s + getSaleTotalCost(x), 0);
    const grossProfit = revenue - cogs;
    const grossMargin = revenue > 0 ? (grossProfit / revenue) * 100 : 0;

    const totalExp = expenses.reduce((s, x) => s + Number(x.amount || 0), 0);
    const netProfit = grossProfit - totalExp;
    const netMargin = revenue > 0 ? (netProfit / revenue) * 100 : 0;

    const cashSales = sales.filter(x => x.paymentMethod === 'Cash').reduce((s, x) => s + Number(x.total || 0), 0);
    const momoSales = sales.filter(x => x.paymentMethod === 'MoMo').reduce((s, x) => s + Number(x.total || 0), 0);
    const creditSales = sales.filter(x => x.paymentMethod === 'Credit').reduce((s, x) => s + Number(x.total || 0), 0);
    const creditCollected = credPayments.reduce((s, x) => s + Number(x.amount || 0), 0);
    const purchaseSpend = purchases.reduce((s, x) => s + Number(x.totalCost || 0), 0);
    const netCashFlow = cashSales + momoSales + creditCollected - purchaseSpend - totalExp;

    // Inventory Asset Value sitting on shelves right now
    const invRetailVal = state.products.reduce((s, p) => s + p.stock * p.price, 0);
    const invCostVal = state.products.reduce((s, p) => s + p.stock * (p.costPrice != null ? p.costPrice : p.price * 0.8), 0);
    const unrealizedProfit = invRetailVal - invCostVal;

    // Product profitability breakdown
    const prodMap = {};
    sales.forEach(s => {
      if (!prodMap[s.productId]) {
        prodMap[s.productId] = {
          productId: s.productId, name: s.productName, size: s.size,
          qty: 0, rev: 0, cost: 0, profit: 0
        };
      }
      const c = getSaleTotalCost(s);
      prodMap[s.productId].qty += Number(s.qty || 0);
      prodMap[s.productId].rev += Number(s.total || 0);
      prodMap[s.productId].cost += c;
      prodMap[s.productId].profit += Number(s.total || 0) - c;
    });
    let prodRows = Object.values(prodMap).map(r => ({
      ...r,
      margin: r.rev > 0 ? (r.profit / r.rev) * 100 : 0
    }));
    if (state.pnlSort === 'profit-asc') prodRows.sort((a, b) => a.profit - b.profit);
    else if (state.pnlSort === 'margin-desc') prodRows.sort((a, b) => b.margin - a.margin);
    else if (state.pnlSort === 'qty-desc') prodRows.sort((a, b) => b.qty - a.qty);
    else prodRows.sort((a, b) => b.profit - a.profit);

    // Category profit breakdown
    const catMap = {};
    sales.forEach(s => {
      const k = s.subcategory || s.divisionId || 'other';
      if (!catMap[k]) catMap[k] = { rev: 0, profit: 0, units: 0 };
      catMap[k].rev += Number(s.total || 0);
      catMap[k].profit += getSaleGrossProfit(s);
      catMap[k].units += Number(s.qty || 0);
    });
    const catEntries = Object.entries(catMap).sort((a, b) => b[1].profit - a[1].profit).slice(0, 7);
    const maxCatProfit = Math.max(1, ...catEntries.map(e => Math.abs(e[1].profit)));

    return `
      ${renderDemoBanner()}
      <div class="period-bar">
        <div class="segmented">
          ${['daily', 'weekly', 'monthly', 'yearly'].map(p => `
            <button type="button" class="seg-btn ${state.period === p ? 'active' : ''}" data-period="${p}">${p[0].toUpperCase() + p.slice(1)}</button>
          `).join('')}
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;" class="no-print">
          <div class="date-control">
            ${icon('calendar', 14)}
            <input type="date" id="ref-date-input" value="${esc(state.refDate)}"/>
          </div>
          <button class="btn btn-outline btn-sm" id="btn-export-pnl-csv">${icon('download', 14)} Export P&amp;L CSV</button>
          <button class="btn btn-outline btn-sm hide-mobile" id="btn-print-report">${icon('printer', 14)} Print</button>
          <button class="btn btn-amber btn-sm" id="btn-add-expense">${icon('plus', 14)} Add Expense</button>
        </div>
      </div>

      <div style="font-size:12.5px;color:var(--ink-muted);margin:-10px 0 14px;font-weight:600;">
        Profit &amp; Loss period: <strong style="color:var(--ink);">${esc(periodLabel(state.period, state.refDate))}</strong>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">Net Profit / (Loss)</span><span class="kpi-icon ${netProfit >= 0 ? 'green' : 'red'}">${icon(netProfit >= 0 ? 'trendingUp' : 'trendingDown', 17)}</span></div>
          <div class="kpi-val tabular" style="color:${netProfit >= 0 ? 'var(--success)' : 'var(--danger)'};">${netProfit < 0 ? '-' : ''}GH₵ ${fmtGHS(Math.abs(netProfit))}</div>
          <div class="kpi-foot">Net margin: <strong>${netMargin.toFixed(1)}%</strong> (after expenses)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">Gross Profit</span><span class="kpi-icon amber">${icon('scale', 17)}</span></div>
          <div class="kpi-val tabular">GH₵ ${fmtGHS(grossProfit)}</div>
          <div class="kpi-foot">Margin: <strong>${grossMargin.toFixed(1)}%</strong> (Sales − COGS)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">Sales Revenue</span><span class="kpi-icon blue">${icon('circleDollarSign', 17)}</span></div>
          <div class="kpi-val tabular">GH₵ ${fmtGHS(revenue)}</div>
          <div class="kpi-foot">COGS: <strong class="tabular">GH₵ ${fmtGHS(cogs, false)}</strong></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">Net Cash Flow</span><span class="kpi-icon ${netCashFlow >= 0 ? 'green' : 'amber'}">${icon('wallet', 17)}</span></div>
          <div class="kpi-val tabular" style="color:${netCashFlow >= 0 ? 'var(--success)' : 'var(--danger)'};">${netCashFlow < 0 ? '-' : ''}GH₵ ${fmtGHS(Math.abs(netCashFlow))}</div>
          <div class="kpi-foot">Money in minus purchases &amp; expenses</div>
        </div>
      </div>

      <div class="analytics-grid">
        <div class="panel">
          <div class="panel-head">
            <div><h3>Revenue vs Cost + Expenses</h3><p>Hover any bar to inspect exact Revenue, Cost &amp; Net Profit</p></div>
            <div class="legend-row">
              <span class="legend-item"><span class="legend-swatch" style="background:#059669;"></span>Revenue</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#94A3B8;"></span>Cost + Exp</span>
            </div>
          </div>
          <div class="panel-body">
            <div class="chart-wrap">${buildPnLChartSVG(sales, expenses, state.period, state.refDate)}</div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <div><h3>Profit by Category</h3><p>Strongest margin oil groups</p></div>
          </div>
          <div class="panel-body">
            ${catEntries.length ? `
              <div class="breakdown-list">
                ${catEntries.map(([cid, data]) => {
                  const meta = getSubcatMeta(cid);
                  const pct = Math.round((Math.abs(data.profit) / maxCatProfit) * 100);
                  return `
                    <div class="breakdown-row">
                      <div class="breakdown-meta">
                        <span class="breakdown-name"><span class="dot" style="background:${meta.color};"></span>${esc(meta.label)}</span>
                        <span class="tabular"><strong style="color:${data.profit >= 0 ? 'var(--success)' : 'var(--danger)'};">GH₵ ${fmtGHS(data.profit, false)}</strong> <span style="color:var(--ink-muted);">· ${data.units}</span></span>
                      </div>
                      <div class="progress-track"><div class="progress-fill" style="width:${pct}%;background:${data.profit >= 0 ? meta.color : 'var(--danger)'};"></div></div>
                    </div>`;
                }).join('')}
              </div>
            ` : `<div class="empty-state" style="padding:24px;">No sales recorded in this period.</div>`}
          </div>
        </div>
      </div>

      <div class="analytics-grid" style="grid-template-columns:1.1fr 1fr;">
        <div class="panel">
          <div class="panel-head">
            <div><h3>Profit &amp; Loss Statement</h3><p>True profitability (accrual / margin basis)</p></div>
            <span class="badge ${netProfit >= 0 ? 'badge-success' : 'badge-danger'}">${netProfit >= 0 ? 'PROFIT' : 'LOSS'}</span>
          </div>
          <div class="panel-body">
            <div class="pnl-statement">
              <div class="pnl-row"><strong>Sales Revenue (Total)</strong><strong class="tabular">GH₵ ${fmtGHS(revenue)}</strong></div>
              <div class="pnl-row sub"><span>Cash Sales</span><span class="tabular">GH₵ ${fmtGHS(cashSales)}</span></div>
              <div class="pnl-row sub"><span>MoMo Sales</span><span class="tabular">GH₵ ${fmtGHS(momoSales)}</span></div>
              <div class="pnl-row sub"><span>Credit Sales (Receivable)</span><span class="tabular">GH₵ ${fmtGHS(creditSales)}</span></div>
              <div class="pnl-row"><span>Less: Cost of Goods Sold (COGS)</span><span class="tabular pnl-val-neg">− GH₵ ${fmtGHS(cogs)}</span></div>
              <div class="pnl-row subtotal"><span>Gross Profit (${grossMargin.toFixed(1)}% margin)</span><span class="tabular ${grossProfit >= 0 ? 'pnl-val-pos' : 'pnl-val-neg'}">GH₵ ${fmtGHS(grossProfit)}</span></div>
              <div class="pnl-row"><span>Less: Operating Expenses (${expenses.length})</span><span class="tabular pnl-val-neg">− GH₵ ${fmtGHS(totalExp)}</span></div>
              <div class="pnl-row ${netProfit >= 0 ? 'net-profit' : 'net-loss'}">
                <span>Net ${netProfit >= 0 ? 'Profit' : 'Loss'} (${netMargin.toFixed(1)}%)</span>
                <span class="tabular">${netProfit < 0 ? '-' : ''}GH₵ ${fmtGHS(Math.abs(netProfit))}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <div><h3>Cash Flow &amp; Stock Value</h3><p>Why buying boxes doesn't look like a fake loss</p></div>
          </div>
          <div class="panel-body">
            <div class="pnl-statement">
              <div class="pnl-row"><span>Cash &amp; MoMo Sales Collected</span><span class="tabular pnl-val-pos">+ GH₵ ${fmtGHS(cashSales + momoSales)}</span></div>
              <div class="pnl-row"><span>Credit Repayments Received</span><span class="tabular pnl-val-pos">+ GH₵ ${fmtGHS(creditCollected)}</span></div>
              <div class="pnl-row"><span>Box Purchases Paid (${purchases.length})</span><span class="tabular pnl-val-neg">− GH₵ ${fmtGHS(purchaseSpend)}</span></div>
              <div class="pnl-row"><span>Operating Expenses Paid</span><span class="tabular pnl-val-neg">− GH₵ ${fmtGHS(totalExp)}</span></div>
              <div class="pnl-row subtotal"><span>Net Cash Flow</span><span class="tabular ${netCashFlow >= 0 ? 'pnl-val-pos' : 'pnl-val-neg'}">${netCashFlow < 0 ? '-' : ''}GH₵ ${fmtGHS(Math.abs(netCashFlow))}</span></div>
              <div style="margin-top:10px;padding:11px 12px;border-radius:var(--radius-sm);background:var(--bg-subtle);border:1px solid var(--border);font-size:12.5px;display:flex;flex-direction:column;gap:5px;">
                <div style="display:flex;justify-content:space-between;"><span>Stock Remaining (Cost Value)</span><strong class="tabular">GH₵ ${fmtGHS(invCostVal)}</strong></div>
                <div style="display:flex;justify-content:space-between;"><span>Stock Remaining (Retail Value)</span><strong class="tabular">GH₵ ${fmtGHS(invRetailVal)}</strong></div>
                <div style="display:flex;justify-content:space-between;color:var(--success);font-weight:700;"><span>Potential Profit on Shelves</span><strong class="tabular">GH₵ ${fmtGHS(unrealizedProfit)}</strong></div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="panel" style="margin-bottom:18px;">
        <div class="panel-head">
          <div><h3>Profit by Product</h3><p>Compare selling price vs average purchase cost per unit</p></div>
          <select class="select no-print" id="pnl-sort-select" style="width:auto;height:34px;">
            <option value="profit-desc" ${state.pnlSort === 'profit-desc' ? 'selected' : ''}>Highest Profit</option>
            <option value="profit-asc" ${state.pnlSort === 'profit-asc' ? 'selected' : ''}>Lowest Profit / Loss</option>
            <option value="margin-desc" ${state.pnlSort === 'margin-desc' ? 'selected' : ''}>Highest Margin %</option>
            <option value="qty-desc" ${state.pnlSort === 'qty-desc' ? 'selected' : ''}>Most Units Sold</option>
          </select>
        </div>
        <div class="table-scroll">
          <table class="table">
            <thead>
              <tr>
                <th>Product</th>
                <th class="num">Units Sold</th>
                <th class="num">Revenue</th>
                <th class="num">COGS (Cost)</th>
                <th class="num">Profit / (Loss)</th>
                <th class="num">Margin</th>
              </tr>
            </thead>
            <tbody>
              ${prodRows.length ? prodRows.map(r => `
                <tr style="cursor:pointer;" data-open-prod="${r.productId}">
                  <td><strong>${esc(r.name)}</strong><div style="font-size:11px;color:var(--ink-muted);">${esc(r.size)}</div></td>
                  <td class="num tabular"><strong>${r.qty}</strong></td>
                  <td class="num tabular">GH₵ ${fmtGHS(r.rev)}</td>
                  <td class="num tabular" style="color:var(--ink-secondary);">GH₵ ${fmtGHS(r.cost)}</td>
                  <td class="num tabular" style="font-weight:800;color:${r.profit >= 0 ? 'var(--success)' : 'var(--danger)'};">${r.profit < 0 ? '-' : ''}GH₵ ${fmtGHS(Math.abs(r.profit))}</td>
                  <td class="num tabular"><span class="badge ${r.margin >= 15 ? 'badge-success' : r.margin >= 0 ? 'badge-amber' : 'badge-danger'}">${r.margin.toFixed(1)}%</span></td>
                </tr>
              `).join('') : `<tr><td colspan="6" style="text-align:center;color:var(--ink-muted);padding:26px;">No sales in this period yet.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div><h3>Operating Expenses (${expenses.length})</h3><p>Transport, waybill, utilities, rent, staff allowance &amp; shop costs</p></div>
          <button class="btn btn-outline btn-sm no-print" id="btn-add-expense-2">${icon('lock', 13)} + Add Expense</button>
        </div>
        <div class="table-scroll">
          <table class="table" style="min-width:540px;">
            <thead><tr><th>Date</th><th>Category</th><th>Description</th><th class="num">Amount (GH₵)</th><th style="text-align:right;" class="no-print">Action</th></tr></thead>
            <tbody>
              ${expenses.length ? expenses.map(ex => `
                <tr>
                  <td class="tabular" style="white-space:nowrap;">${new Date(ex.timestamp).toLocaleDateString('en-GH', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                  <td><span class="badge badge-neutral">${esc(ex.category)}</span></td>
                  <td>${esc(ex.description)}</td>
                  <td class="num tabular" style="font-weight:700;color:var(--danger);">− GH₵ ${fmtGHS(ex.amount)}</td>
                  <td style="text-align:right;" class="no-print"><button type="button" class="btn btn-soft-danger btn-sm" data-del-expense="${ex.id}">${icon('trash2', 13)}</button></td>
                </tr>
              `).join('') : `<tr><td colspan="5" style="text-align:center;color:var(--ink-muted);padding:24px;">No expenses recorded for this period.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function renderLedgerView() {
    let sales = filterSalesByPeriod(state.sales, state.period, state.refDate);
    if (state.ledgerPaymentFilter !== 'all') {
      sales = sales.filter(s => s.paymentMethod === state.ledgerPaymentFilter);
    }
    const totQty = sales.reduce((s, x) => s + x.qty, 0);
    const totRev = sales.reduce((s, x) => s + x.total, 0);

    return `
      <div class="period-bar">
        <div class="segmented">
          ${['daily', 'weekly', 'monthly', 'yearly'].map(p => `
            <button type="button" class="seg-btn ${state.period === p ? 'active' : ''}" data-period="${p}">${p[0].toUpperCase() + p.slice(1)}</button>
          `).join('')}
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;" class="no-print">
          <div class="date-control">
            ${icon('calendar', 14)}
            <input type="date" id="ref-date-input" value="${esc(state.refDate)}"/>
          </div>
          <select class="select" id="ledger-pay-filter" style="width:auto;height:36px;">
            <option value="all" ${state.ledgerPaymentFilter === 'all' ? 'selected' : ''}>All Payments</option>
            <option value="Cash" ${state.ledgerPaymentFilter === 'Cash' ? 'selected' : ''}>Cash</option>
            <option value="MoMo" ${state.ledgerPaymentFilter === 'MoMo' ? 'selected' : ''}>MoMo</option>
            <option value="Credit" ${state.ledgerPaymentFilter === 'Credit' ? 'selected' : ''}>Credit</option>
          </select>
          <button class="btn btn-outline btn-sm" id="btn-export-csv">${icon('download', 14)} CSV</button>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div>
            <h3>Sales Ledger · ${esc(periodLabel(state.period, state.refDate))}</h3>
            <p><strong class="tabular">${totQty}</strong> units sold · Total <strong class="tabular" style="color:var(--accent-ink);">GH₵ ${fmtGHS(totRev)}</strong></p>
          </div>
          <span class="badge badge-neutral tabular">${sales.length} entries</span>
        </div>
        <div class="table-scroll">
          <table class="table">
            <thead>
              <tr>
                <th>Date &amp; Time</th>
                <th>Product</th>
                <th>Payment</th>
                <th>Seller</th>
                <th class="num">Qty</th>
                <th class="num">Total (GH₵)</th>
                <th style="text-align:right;" class="no-print">Action</th>
              </tr>
            </thead>
            <tbody>
              ${sales.length ? sales.map(s => {
                const dt = new Date(s.timestamp);
                return `
                  <tr>
                    <td class="tabular" style="white-space:nowrap;">
                      <strong>${dt.toLocaleDateString('en-GH', { day: 'numeric', month: 'short' })}</strong>
                      <div style="font-size:11px;color:var(--ink-muted);">${dt.toTimeString().slice(0, 5)}</div>
                    </td>
                    <td>
                      <strong>${esc(s.productName)}</strong>
                      <div style="font-size:11px;color:var(--ink-muted);">${esc(s.size)} ${s.note ? '· ' + esc(s.note) : ''}</div>
                    </td>
                    <td><span class="badge ${paymentBadgeClass(s.paymentMethod)}">${esc(s.paymentMethod)}</span></td>
                    <td style="font-size:12px;">${esc(s.sellerName)}</td>
                    <td class="num tabular"><strong>${s.qty}</strong></td>
                    <td class="num tabular"><strong>GH₵ ${fmtGHS(s.total)}</strong></td>
                    <td style="text-align:right;" class="no-print">
                      <button type="button" class="btn btn-soft-danger btn-sm" data-void-sale="${s.id}" title="Void sale & restore stock (owner or manager)">
                        ${icon('rotateCcw', 13)} Void
                      </button>
                    </td>
                  </tr>`;
              }).join('') : `<tr><td colspan="7" style="text-align:center;color:var(--ink-muted);padding:34px;">No sales recorded in this period. Go to <strong>Sales Counter</strong> to tick purchases!</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function renderSettingsView() {
    const unlocked = isAdminUnlocked();
    return `
      <div class="settings-grid">
        <div class="panel">
          <div class="panel-head">
            <div><h3>Your Account</h3><p>Signed in on this device</p></div>
            <span class="badge ${unlocked ? 'badge-success' : 'badge-neutral'}">${esc(state.user?.role || '')}</span>
          </div>
          <div class="panel-body" style="display:flex;flex-direction:column;gap:12px;">
            <p style="margin:0;font-size:13px;color:var(--ink-secondary);">
              <strong>${esc(state.user?.email || '')}</strong><br/>
              Counter staff can browse products and record sales and payments. Changing prices, editing stock, adding divisions or voiding sales needs an owner or manager.
            </p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn btn-outline" id="btn-change-pass">${icon('keyRound', 15)} Change My Password</button>
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <div><h3>Data &amp; Backups</h3><p>Keep your New Atuabo records safe &amp; portable</p></div>
          </div>
          <div class="panel-body" style="display:flex;flex-direction:column;gap:10px;">
            <button class="btn btn-outline" id="btn-backup-json" style="justify-content:flex-start;">${icon('download', 15)} Download Full Backup (.json)</button>
            <label class="btn btn-outline" style="justify-content:flex-start;cursor:pointer;">
              ${icon('upload', 15)} Restore Backup (.json)
              <input type="file" id="import-json-input" accept="application/json" style="display:none;"/>
            </label>
            <button class="btn btn-soft-danger" id="btn-factory-reset" style="justify-content:flex-start;">${icon('refreshCw', 15)} Reset Entire App to Starter Catalog</button>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <div><h3>Appearance &amp; Phone Install</h3><p>Use comfortably on both laptop and phone</p></div>
          </div>
          <div class="panel-body" style="display:flex;flex-direction:column;gap:12px;">
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <div><strong>Theme Mode</strong><div style="font-size:12px;color:var(--ink-muted);">Switch between Daylight and Workshop Dark</div></div>
              <button class="btn btn-outline btn-sm" id="toggle-theme-settings">${icon(state.theme === 'dark' ? 'sun' : 'moon', 15)} ${state.theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</button>
            </div>
            <div class="auth-note" style="margin:0;">
              ${icon('smartphone', 17)}
              <span><strong>Install on your phone:</strong> Host this folder on Netlify/Vercel/GitHub Pages (free), open the link on iPhone/Android, then tap <strong>Share → Add to Home Screen</strong>.</span>
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <div><h3>Shared Cloud Records</h3><p>The same figures on every phone and laptop</p></div>
          </div>
          <div class="panel-body" style="font-size:13px;color:var(--ink-secondary);display:flex;flex-direction:column;gap:8px;">
            <p style="margin:0;">Sales, stock, credit, purchases and expenses are shared with everyone who signs in. If the internet drops, changes are kept on this device and uploaded when it returns.</p>
            <div style="font-size:11.5px;color:var(--ink-muted);padding-top:6px;border-top:1px solid var(--border);">
              Signed in as: <strong>${esc(state.user?.name || '')}</strong> (${esc(state.user?.email || '')})
            </div>
          </div>
        </div>
      </div>`;
  }

  function renderAppShell() {
    const unlocked = isAdminUnlocked();
    const openCreditCount = state.credits.filter(c => creditSummary(c).status !== 'paid').length;
    const titles = {
      dashboard: ['Overview & Reports', 'Daily, weekly, monthly & yearly accounting'],
      divisions: ['Store Divisions', 'New Atuabo — Oils & Car Spare Parts'],
      counter: ['Daily Sales Counter', 'Tick purchases & check live stock counts'],
      credit: ['Credit (Pay Later)', 'Track people who took items temporarily & balances left'],
      purchases: ['Purchases & Restock', 'Record boxes purchased — auto-adds total units to stock'],
      pnl: ['Profit & Loss Analysis', 'Sales vs purchase costs, margins, expenses & cash flow'],
      ledger: ['Sales History Ledger', 'Every ticked sale (Cash, MoMo & Credit)'],
      settings: ['Settings & Security', 'Owner password, backups & app preferences']
    };
    const [pageTitle, pageSub] = titles[state.activeTab] || titles.dashboard;
    const initials = (state.user?.name || 'SV').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();

    return `
      <div class="app-shell">
        <div class="mobile-drawer-overlay ${mobileMenuOpen ? 'open' : ''}" id="mobile-overlay"></div>
        <aside class="sidebar ${mobileMenuOpen ? 'open' : ''}">
          <div class="sidebar-brand">
            ${brandLogo(36, 'dark')}
            <div>
              <strong>Sackious Ventures</strong>
              <span>Business Manager</span>
            </div>
          </div>

          <button type="button" class="sidebar-branch-pill" id="btn-switch-branch">
            <div>
              <small>Active Branch</small>
              <strong>New Atuabo</strong>
            </div>
            ${icon('arrowUpDown', 15)}
          </button>

          <div class="nav-section-lbl">Workspace</div>
          <button type="button" class="nav-item ${state.activeTab === 'dashboard' ? 'active' : ''}" data-go-tab="dashboard">
            ${icon('layoutDashboard', 17)} <span>Overview &amp; Reports</span>
          </button>
          <button type="button" class="nav-item ${state.activeTab === 'counter' ? 'active' : ''}" data-go-tab="counter">
            ${icon('checkSquare', 17)} <span>Sales Counter</span>
            <span class="nav-count tabular">${state.products.length}</span>
          </button>
          <button type="button" class="nav-item ${state.activeTab === 'credit' ? 'active' : ''}" data-go-tab="credit">
            ${icon('handCoins', 17)} <span>Credit (Pay Later)</span>
            ${openCreditCount > 0 ? `<span class="nav-count tabular" style="background:rgba(220,38,38,0.28);color:#FCA5A5;">${openCreditCount}</span>` : ''}
          </button>
          <button type="button" class="nav-item ${state.activeTab === 'purchases' ? 'active' : ''}" data-go-tab="purchases">
            ${icon('boxes', 17)} <span>Purchases (Boxes)</span>
          </button>
          <button type="button" class="nav-item ${state.activeTab === 'pnl' ? 'active' : ''}" data-go-tab="pnl">
            ${icon('scale', 17)} <span>Profit &amp; Loss</span>
          </button>
          <button type="button" class="nav-item ${state.activeTab === 'divisions' ? 'active' : ''}" data-go-tab="divisions">
            ${icon('layers', 17)} <span>Divisions</span>
            <span class="nav-count tabular">${state.divisions.length}</span>
          </button>
          <button type="button" class="nav-item ${state.activeTab === 'ledger' ? 'active' : ''}" data-go-tab="ledger">
            ${icon('clipboardList', 17)} <span>Sales Ledger</span>
          </button>
          <button type="button" class="nav-item ${state.activeTab === 'settings' ? 'active' : ''}" data-go-tab="settings">
            ${icon('settings', 17)} <span>Settings &amp; Security</span>
          </button>

          <div class="sidebar-footer">
            <button type="button" class="admin-status-bar ${unlocked ? 'unlocked' : ''}" id="sidebar-lock-btn">
              <span style="display:flex;align-items:center;gap:7px;">${icon(unlocked ? 'unlock' : 'lock', 14)} ${esc(state.user?.role || '')}</span>
              
            </button>
            <div class="user-chip">
              <div class="user-avatar">${esc(initials)}</div>
              <div class="user-chip-info">
                <strong>${esc(state.user?.name || 'User')}</strong>
                <span>${esc(state.user?.email || '')}</span>
              </div>
              <button type="button" class="btn btn-ghost btn-icon btn-sm" id="btn-signout" style="color:#94A3B8;" title="Sign out">${icon('logOut', 15)}</button>
            </div>
          </div>
        </aside>

        <div class="main-area">
          <header class="topbar">
            <div class="topbar-left">
              <button type="button" class="btn btn-ghost btn-icon mobile-menu-btn" id="btn-open-menu">${icon('menu', 20)}</button>
              <div class="topbar-title">
                <h1>${pageTitle}</h1>
                <p>${pageSub}</p>
              </div>
            </div>
            <div class="topbar-right">
              <button type="button" class="lock-pill ${unlocked ? 'unlocked' : ''}" id="topbar-lock-btn">
                ${icon(unlocked ? 'unlock' : 'lock', 13)}
                <span class="hide-mobile">${esc(state.user?.role || '')}</span>
              </button>
              <button type="button" class="btn btn-ghost btn-icon" id="toggle-theme-btn" title="Toggle theme">
                ${icon(state.theme === 'dark' ? 'sun' : 'moon', 18)}
              </button>
            </div>
          </header>

          <main class="content">
            ${state.activeTab === 'dashboard' ? renderDashboardView() : ''}
            ${state.activeTab === 'divisions' ? renderDivisionsView() : ''}
            ${state.activeTab === 'counter' ? renderCounterView() : ''}
            ${state.activeTab === 'credit' ? renderCreditView() : ''}
            ${state.activeTab === 'purchases' ? renderPurchasesView() : ''}
            ${state.activeTab === 'pnl' ? renderPnLView() : ''}
            ${state.activeTab === 'ledger' ? renderLedgerView() : ''}
            ${state.activeTab === 'settings' ? renderSettingsView() : ''}
          </main>
        </div>

        <nav class="bottom-nav no-print">
          <button type="button" class="bnav-btn ${state.activeTab === 'dashboard' ? 'active' : ''}" data-go-tab="dashboard">${icon('barChart3', 18)}<span>Reports</span></button>
          <button type="button" class="bnav-btn ${state.activeTab === 'counter' ? 'active' : ''}" data-go-tab="counter">${icon('checkSquare', 18)}<span>Counter</span></button>
          <button type="button" class="bnav-btn ${state.activeTab === 'credit' ? 'active' : ''}" data-go-tab="credit">${icon('handCoins', 18)}<span>Credit</span></button>
          <button type="button" class="bnav-btn ${state.activeTab === 'purchases' ? 'active' : ''}" data-go-tab="purchases">${icon('boxes', 18)}<span>Buy</span></button>
          <button type="button" class="bnav-btn ${state.activeTab === 'pnl' ? 'active' : ''}" data-go-tab="pnl">${icon('scale', 18)}<span>P&amp;L</span></button>
          <button type="button" class="bnav-btn ${state.activeTab === 'settings' ? 'active' : ''}" data-go-tab="settings">${icon('settings', 18)}<span>More</span></button>
        </nav>
      </div>`;
  }

  // --------------------------------------------------------------------------
  // Render & Event Binding
  // --------------------------------------------------------------------------
  function render() {
    applyTheme();
    const root = document.getElementById('root');
    if (!state.user) {
      root.innerHTML = renderAuthScreen();
    } else if (!state.branchId) {
      root.innerHTML = renderBranchScreen();
    } else {
      root.innerHTML = renderAppShell();
    }
    bindEvents();
  }

  function bindEvents() {
    // Auth
    const login = document.getElementById('login-form');
    if (login) login.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = document.getElementById('login-email').value.trim();
      const password = document.getElementById('login-password').value;
      const btn = document.getElementById('login-submit');
      const err = document.getElementById('login-error');
      btn.disabled = true;
      btn.textContent = 'Signing in…';
      err.textContent = '';
      try {
        await Cloud.signIn(email, password);
      } catch (ex) {
        err.textContent = ex.message === 'Invalid login credentials' ? 'Wrong email or password.' : ex.message;
        btn.disabled = false;
        btn.textContent = 'Sign in';
      }
    });

    // Sign out
    document.querySelectorAll('#btn-signout').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!(await Cloud.signOut())) return;
        showSignedOut('');
        toast('Signed out cleanly.', 'amber');
      });
    });

    // Theme toggles
    document.querySelectorAll('#toggle-theme-btn, #toggle-theme-settings').forEach(btn => {
      btn.addEventListener('click', () => {
        state.theme = state.theme === 'dark' ? 'light' : 'dark';
        saveState();
        render();
      });
    });

    // Branch selection
    document.querySelectorAll('[data-open-branch]').forEach(btn => {
      btn.addEventListener('click', () => {
        const bid = btn.dataset.openBranch;
        if (bid === 'new-atuabo') {
          state.branchId = 'new-atuabo';
          state.activeTab = 'counter';
          saveState();
          render();
        } else {
          showModal(`
            <div class="modal-backdrop">
              <div class="modal modal-sm">
                <div class="modal-head"><h3>Blocks Production Branch</h3><button class="btn btn-ghost btn-icon btn-sm" data-close-modal>${icon('x', 18)}</button></div>
                <div class="modal-body">
                  <div style="text-align:center;padding:8px 0 14px;">
                    <span class="branch-icon-box slate" style="margin:0 auto 12px;">${icon('blocks', 28)}</span>
                    <h4 style="margin:0 0 6px;font-size:17px;">Phase 2 · Coming Next</h4>
                    <p style="margin:0;color:var(--ink-muted);font-size:13px;">As requested, we've built <strong>New Atuabo (Oils &amp; Car Spare Parts)</strong> first. When you're ready, we'll expand this branch with cement bags, 5"/6"/9" block counts, daily production logs, and deliveries.</p>
                  </div>
                </div>
                <div class="modal-foot">
                  <button class="btn btn-outline" data-close-modal>Close</button>
                  <button class="btn btn-amber" id="go-atuabo-instead">Open New Atuabo</button>
                </div>
              </div>
            </div>
          `, (mr) => {
            mr.querySelector('#go-atuabo-instead').addEventListener('click', () => {
              closeModal();
              state.branchId = 'new-atuabo';
              state.activeTab = 'counter';
              saveState();
              render();
            });
          });
        }
      });
    });

    // Switch branch
    const swBr = document.getElementById('btn-switch-branch');
    if (swBr) swBr.addEventListener('click', () => { state.branchId = null; mobileMenuOpen = false; saveState(); render(); });

    // Mobile drawer menu
    const openMenu = document.getElementById('btn-open-menu');
    const overlay = document.getElementById('mobile-overlay');
    if (openMenu) openMenu.addEventListener('click', () => { mobileMenuOpen = true; render(); });
    if (overlay) overlay.addEventListener('click', () => { mobileMenuOpen = false; render(); });

    // Navigation tabs
    document.querySelectorAll('[data-go-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.dataset.goTab;
        mobileMenuOpen = false;
        saveState();
        render();
        window.scrollTo({ top: 0, behavior: 'instant' });
      });
    });

    // Period & date controls
    document.querySelectorAll('[data-period]').forEach(btn => {
      btn.addEventListener('click', () => { state.period = btn.dataset.period; saveState(); render(); });
    });
    const refDate = document.getElementById('ref-date-input');
    if (refDate) refDate.addEventListener('change', (e) => { state.refDate = e.target.value; saveState(); render(); });

    // Export / Print
    const expCsv = document.getElementById('btn-export-csv');
    if (expCsv) expCsv.addEventListener('click', exportSalesCSV);
    const prt = document.getElementById('btn-print-report');
    if (prt) prt.addEventListener('click', () => window.print());

    // Low stock KPI jump
    const lowKpi = document.getElementById('kpi-low-stock');
    if (lowKpi) lowKpi.addEventListener('click', () => {
      state.activeTab = 'counter';
      state.activeDivisionId = 'oil';
      state.stockFilter = 'low';
      state.selectedSubcat = 'all';
      render();
    });

    // Divisions
    document.querySelectorAll('[data-open-division]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeDivisionId = btn.dataset.openDivision;
        state.selectedSubcat = 'all';
        state.selectedGroup = 'all';
        state.searchQuery = '';
        state.stockFilter = 'all';
        state.activeTab = 'counter';
        saveState();
        render();
      });
    });
    ['btn-add-division', 'btn-add-division-card'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', openAddDivisionModal);
    });

    // Counter controls
    const divSw = document.getElementById('div-switcher');
    if (divSw) divSw.addEventListener('change', (e) => {
      state.activeDivisionId = e.target.value;
      state.selectedSubcat = 'all';
      state.selectedGroup = 'all';
      saveState();
      render();
    });
    const search = document.getElementById('prod-search');
    if (search) {
      search.addEventListener('input', (e) => {
        state.searchQuery = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const s2 = document.getElementById('prod-search');
        if (s2) { s2.focus(); s2.setSelectionRange(pos, pos); }
      });
    }
    const sz = document.getElementById('size-filter');
    if (sz) sz.addEventListener('change', (e) => { state.selectedSize = e.target.value; render(); });
    const stf = document.getElementById('stock-filter');
    if (stf) stf.addEventListener('change', (e) => { state.stockFilter = e.target.value; render(); });
    const sb = document.getElementById('sort-by');
    if (sb) sb.addEventListener('change', (e) => { state.sortBy = e.target.value; render(); });

    document.querySelectorAll('[data-view]').forEach(btn => {
      btn.addEventListener('click', () => { state.viewMode = btn.dataset.view; saveState(); render(); });
    });
    document.querySelectorAll('[data-subcat]').forEach(btn => {
      btn.addEventListener('click', () => { state.selectedSubcat = btn.dataset.subcat; render(); });
    });
    document.querySelectorAll('[data-group]').forEach(btn => {
      btn.addEventListener('click', () => { state.selectedGroup = btn.dataset.group; render(); });
    });
    const addProd = document.getElementById('btn-add-product');
    if (addProd) addProd.addEventListener('click', () => requireAdmin('Add New Product', () => openProductFormModal(null, state.activeDivisionId)));
    const emptyAdd = document.getElementById('empty-add-prod');
    if (emptyAdd) emptyAdd.addEventListener('click', () => requireAdmin('Add New Product', () => openProductFormModal(null, state.activeDivisionId)));
    const clearF = document.getElementById('empty-clear-filters');
    if (clearF) clearF.addEventListener('click', () => {
      state.searchQuery = ''; state.selectedSubcat = 'all'; state.selectedSize = 'all'; state.stockFilter = 'all'; state.selectedGroup = 'all';
      render();
    });

    // Quick tick & detail drawer
    document.querySelectorAll('[data-quick-tick]').forEach(btn => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); recordSale(btn.dataset.quickTick, 1, 'Cash'); });
    });
    document.querySelectorAll('[data-sale-modal]').forEach(btn => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); openQuickSaleModal(btn.dataset.saleModal); });
    });
    document.querySelectorAll('[data-open-prod]').forEach(el => {
      el.addEventListener('click', () => openProductDrawer(el.dataset.openProd));
    });

    // Ledger
    const lp = document.getElementById('ledger-pay-filter');
    if (lp) lp.addEventListener('change', (e) => { state.ledgerPaymentFilter = e.target.value; render(); });
    document.querySelectorAll('[data-void-sale]').forEach(btn => {
      btn.addEventListener('click', () => voidSale(btn.dataset.voidSale));
    });

    // Credit (Pay Later)
    const credSearch = document.getElementById('credit-search');
    if (credSearch) {
      credSearch.addEventListener('input', (e) => {
        state.creditSearch = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const s2 = document.getElementById('credit-search');
        if (s2) { s2.focus(); s2.setSelectionRange(pos, pos); }
      });
    }
    document.querySelectorAll('[data-cred-filter]').forEach(btn => {
      btn.addEventListener('click', () => { state.creditFilter = btn.dataset.credFilter; render(); });
    });
    document.querySelectorAll('[data-pay-credit]').forEach(btn => {
      btn.addEventListener('click', () => openCreditPaymentModal(btn.dataset.payCredit));
    });
    document.querySelectorAll('[data-del-credit]').forEach(btn => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.delCredit;
        requireAdmin('Delete Credit Account', () => {
          state.credits = state.credits.filter(c => c.id !== cid);
          saveState();
          render();
          toast('Credit record deleted.', 'amber');
        });
      });
    });
    const expCredCsv = document.getElementById('btn-export-credits-csv');
    if (expCredCsv) expCredCsv.addEventListener('click', exportCreditsCSV);

    // Purchases (Restock by Boxes)
    const newPurBtn = document.getElementById('btn-new-purchase');
    if (newPurBtn) newPurBtn.addEventListener('click', () => openPurchaseModal());
    document.querySelectorAll('[data-restock-prod]').forEach(btn => {
      btn.addEventListener('click', () => openPurchaseModal(btn.dataset.restockProd));
    });
    document.querySelectorAll('[data-rev-purchase]').forEach(btn => {
      btn.addEventListener('click', () => reversePurchase(btn.dataset.revPurchase));
    });
    const expPurCsv = document.getElementById('btn-export-purchases-csv');
    if (expPurCsv) expPurCsv.addEventListener('click', exportPurchasesCSV);

    // Profit & Loss & Expenses
    const expPnlCsv = document.getElementById('btn-export-pnl-csv');
    if (expPnlCsv) expPnlCsv.addEventListener('click', exportPnLCSV);
    ['btn-add-expense', 'btn-add-expense-2'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', openAddExpenseModal);
    });
    const pnlSort = document.getElementById('pnl-sort-select');
    if (pnlSort) pnlSort.addEventListener('change', (e) => { state.pnlSort = e.target.value; render(); });
    document.querySelectorAll('[data-del-expense]').forEach(btn => {
      btn.addEventListener('click', () => {
        const eid = btn.dataset.delExpense;
        requireAdmin('Delete Operating Expense', () => {
          state.expenses = state.expenses.filter(x => x.id !== eid);
          saveState();
          render();
          toast('Expense removed.', 'amber');
        });
      });
    });

    // Settings
    const chgPass = document.getElementById('btn-change-pass');
    if (chgPass) chgPass.addEventListener('click', () => {
      showModal(`
        <div class="modal-backdrop">
          <div class="modal modal-sm">
            <div class="modal-head"><h3>Change My Password</h3><button class="btn btn-ghost btn-icon btn-sm" data-close-modal>${icon('x', 18)}</button></div>
            <form id="chg-pass-form">
              <div class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
                <div class="field"><label class="field-label">New Password (min 8 characters)</label><input class="input" type="password" name="p1" minlength="8" autocomplete="new-password" required/></div>
                <div class="field"><label class="field-label">Confirm New Password</label><input class="input" type="password" name="p2" minlength="8" autocomplete="new-password" required/></div>
                <div id="chg-err" style="color:var(--danger);font-size:12px;font-weight:600;"></div>
              </div>
              <div class="modal-foot">
                <button type="button" class="btn btn-outline" data-close-modal>Cancel</button>
                <button type="submit" class="btn btn-amber">Update Password</button>
              </div>
            </form>
          </div>
        </div>
      `, (mr) => {
        mr.querySelector('#chg-pass-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const p1 = String(fd.get('p1'));
          const err = mr.querySelector('#chg-err');
          if (p1 !== String(fd.get('p2'))) { err.textContent = 'Passwords do not match.'; return; }
          try {
            await Cloud.changePassword(p1);
            closeModal();
            toast('Password updated.', 'success');
          } catch (ex) {
            err.textContent = ex.message;
          }
        });
      });
    });

    const bkp = document.getElementById('btn-backup-json');
    if (bkp) bkp.addEventListener('click', exportBackupJSON);

    const imp = document.getElementById('import-json-input');
    if (imp) imp.addEventListener('change', (e) => {
      const f = e.target.files[0];
      if (!f) return;
      if (!isOwner()) { toast('Only the owner can restore a backup.', 'error'); return; }
      if (!window.confirm('Restoring replaces the shared records for EVERYONE. Continue?')) return;
      requireAdmin('Restore Backup Data', () => {
        const reader = new FileReader();
        reader.onload = (ev) => {
          try {
            const parsed = JSON.parse(ev.target.result);
            if (!Array.isArray(parsed.products)) throw new Error('Invalid');
            Cloud.LISTS.forEach(k => { if (Array.isArray(parsed[k])) state[k] = parsed[k].filter(x => !x.isDemo); });
            saveState();
            render();
            toast('Backup restored successfully!', 'success');
          } catch (_) {
            toast('Could not read backup file. Make sure it is a valid SV JSON backup.', 'error');
          }
        };
        reader.readAsText(f);
      });
    });

    const fReset = document.getElementById('btn-factory-reset');
    if (fReset) fReset.addEventListener('click', () => {
      if (!isOwner()) { toast('Only the owner can reset the app.', 'error'); return; }
      if (!window.confirm('This erases sales, credit, purchases and expenses for EVERYONE and restores the starter catalogue. Download a backup first. Continue?')) return;
      const fresh = buildDefaultState();
      Cloud.LISTS.forEach(k => { state[k] = fresh[k]; });
      saveState();
      render();
      toast(`Catalog reset to original ${state.products.length} catalog SKUs.`, 'amber');
    });
  }

  function showSignedOut(message) {
    const prefs = loadState();
    closeModal();
    state = buildDefaultState();
    state.theme = prefs.theme;
    booting = false;
    authError = message || '';
    mobileMenuOpen = false;
    render();
  }

  // Boot app
  render();
  Cloud.init({
    getShared,
    applyShared,
    makeSeed,
    signedIn(profile) {
      booting = false;
      authError = '';
      state.user = userFrom(profile);
      render();
    },
    signedOut: showSignedOut,
    userChanged(profile) { state.user = userFrom(profile); render(); },
    changed() { if (state.user) refreshFromCloud(); }
  });
})();
