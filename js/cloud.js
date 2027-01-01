/* ==========================================================================
   Sackious Ventures — Cloud logins & shared data (Supabase)
   The publishable key below is meant to be public. Your data is protected by
   the Row Level Security rules in the database. Never put a secret key here.
   ========================================================================== */
(function () {
  const SUPABASE_URL = 'https://qughecxrogfoznonkexo.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_KSpajtF0sfrA6Q_nPzQCKg__EL0G1_6';
  const CACHE_KEY = 'sv_cloud_cache_v1';
  const POLL_MS = 15000;
  const LISTS = ['divisions', 'products', 'sales', 'credits', 'purchases', 'expenses'];

  let sb = null;
  let hooks = null;
  let profile = null;      // signed-in user's profile
  let base = null;         // last copy known to match the server
  let version = null;      // server's updated_at for that copy
  let running = null;      // sync in progress
  let again = false;
  let generation = 0;      // changes on sign-in / sign-out

  // ---------- helpers ----------
  const clone = v => JSON.parse(JSON.stringify(v));
  // Key-order independent (the database reorders object keys)
  function stable(v) {
    if (v === undefined) return 'u';
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    return '{' + Object.keys(v).filter(k => v[k] !== undefined).sort()
      .map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  }
  const same = (a, b) => stable(a) === stable(b);
  const byId = list => new Map((list || []).map(x => [x.id, x]));

  // ---------- three-way merge: (what we started from, mine, theirs) ----------
  function mergeRecord(kind, b, l, r) {
    if (!b) return Object.assign({}, r, l);
    const out = Object.assign({}, r);
    new Set([...Object.keys(b), ...Object.keys(l)]).forEach(k => {
      if (same(b[k], l[k])) return;               // I didn't change it: keep theirs
      if (l[k] === undefined) delete out[k];
      else out[k] = l[k];
    });
    // Stock: add up both people's changes instead of overwriting
    if (kind === 'products') out.stock = Number(r.stock || 0) + Number(l.stock || 0) - Number(b.stock || 0);
    if (kind === 'credits') {
      out.items = mergeList('items', b.items, l.items, r.items);
      out.payments = mergeList('payments', b.payments, l.payments, r.payments);
    }
    return out;
  }

  function mergeList(kind, b, l, r) {
    const B = byId(b), L = byId(l), R = byId(r);
    const out = [];
    (r || []).forEach(theirs => {
      const mine = L.get(theirs.id), old = B.get(theirs.id);
      if (mine) out.push(mergeRecord(kind, old, mine, theirs));
      else if (!old) out.push(theirs);            // new from someone else
      else if (kind === 'credits') {              // I deleted it, but they added to it: keep
        const added = key => (theirs[key] || []).some(x => !byId(old[key]).has(x.id));
        if (added('items') || added('payments')) out.push(theirs);
      }
    });
    (l || []).forEach((mine, i) => {
      if (R.has(mine.id) || B.has(mine.id)) return; // already handled, or deleted by them
      let at = 0;
      for (let j = i - 1; j >= 0; j--) {
        const idx = out.findIndex(x => x.id === l[j].id);
        if (idx !== -1) { at = idx + 1; break; }
      }
      out.splice(at, 0, mine);
    });
    return out;
  }

  function merge(b, l, r) {
    const out = {};
    LISTS.forEach(k => { out[k] = mergeList(k, b && b[k], l[k], r[k]); });
    // If two people voided the same sale / reversed the same purchase, count it once
    if (b) {
      const twice = (key, qtyKey, sign) => {
        const L = byId(l[key]), R = byId(r[key]);
        (b[key] || []).forEach(x => {
          if (x.isDemo || L.has(x.id) || R.has(x.id)) return;
          const p = out.products.find(p => p.id === x.productId);
          if (p) p.stock += sign * Number(x[qtyKey] || 0);
        });
      };
      twice('sales', 'qty', -1);
      twice('purchases', 'totalUnits', 1);
    }
    return out;
  }

  // ---------- status pill ----------
  let pillTimer = null;
  function status(kind, text) {
    let el = document.getElementById('sv-sync-pill');
    if (!el) {
      el = document.createElement('div');
      el.id = 'sv-sync-pill';
      el.className = 'no-print';
      el.style.cssText = 'position:fixed;left:50%;top:6px;transform:translateX(-50%);z-index:9999;pointer-events:none;'
        + 'padding:4px 12px;border-radius:999px;font:600 11.5px Inter,system-ui,sans-serif;color:#fff;white-space:nowrap;';
      document.body.appendChild(el);
    }
    clearTimeout(pillTimer);
    el.style.display = kind ? 'block' : 'none';
    el.style.background = kind === 'bad' ? '#B91C1C' : kind === 'ok' ? '#047857' : '#334155';
    el.textContent = text || '';
    if (kind === 'ok') pillTimer = setTimeout(() => { el.style.display = 'none'; }, 1800);
  }

  // ---------- local cache (so work is not lost without internet) ----------
  function readCache() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY)); } catch (_) { return null; }
  }
  function writeCache() {
    if (!profile || !base) return;
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ profile, base, version, local: hooks.getShared() }));
    } catch (_) {
      status('bad', 'This device is out of storage space');
    }
  }
  const hasUnsaved = () => !!base && !same(base, hooks.getShared());

  // ---------- server ----------
  function check(res) { if (res.error) throw res.error; return res.data; }

  async function fetchRow() {
    return check(await sb.from('business_data').select('data, updated_at').eq('id', 'main').maybeSingle());
  }

  async function refreshProfile(userId) {
    const p = check(await sb.from('user_profiles')
      .select('id, email, full_name, role, is_active').eq('id', userId).maybeSingle());
    if (!p || !p.is_active) {
      const err = new Error('This account is not activated. Ask the owner to switch it on.');
      err.noAccess = true;
      throw err;
    }
    const roleChanged = profile && profile.role !== p.role;
    profile = p;
    if (roleChanged) hooks.userChanged(profile);
  }

  async function runSync(gen) {
    for (let attempt = 0; attempt < 6; attempt++) {
      again = false;
      const row = await fetchRow();
      if (gen !== generation) return;
      if (!row || !row.data || !Array.isArray(row.data.products)) {
        throw new Error('The shared records could not be read.');
      }
      const mine = clone(hooks.getShared());
      const merged = merge(base, mine, row.data);
      let newVersion = row.updated_at;
      if (!same(merged, row.data)) {
        status('busy', 'Saving…');
        // Only write if nobody else has written since we read
        const saved = check(await sb.from('business_data')
          .update({ data: merged, updated_at: new Date().toISOString(), updated_by: profile.id })
          .eq('id', 'main').eq('updated_at', row.updated_at)
          .select('updated_at'));
        if (gen !== generation) return;
        if (!saved || !saved.length) continue;     // someone else saved first: merge again
        newVersion = saved[0].updated_at;
      }
      // Keep anything typed in while we were talking to the server
      const now = hooks.getShared();
      const next = merge(mine, now, merged);
      const changed = !same(next, now);
      base = merged;
      version = newVersion;
      if (changed) hooks.applyShared(next);
      writeCache();
      if (changed) hooks.changed();
      if (!again && !hasUnsaved()) return;
    }
    throw new Error('Could not save yet. Will try again.');
  }

  function sync() {
    if (!profile || !base) return Promise.resolve();
    if (running) { again = true; return running; }
    const gen = generation;
    running = (async () => {
      const pending = hasUnsaved();
      try {
        await runSync(gen);
        if (gen === generation) status(pending ? 'ok' : null, pending ? 'All changes saved' : '');
      } catch (e) {
        if (gen !== generation) return;
        console.warn('Sync failed', e);
        status('bad', hasUnsaved() ? 'Not saved online yet — kept on this device' : 'Offline — showing last saved records');
      } finally {
        running = null;
      }
    })();
    return running;
  }

  async function poll() {
    if (!profile || !base || document.hidden) return;
    const gen = generation;
    try {
      await refreshProfile(profile.id);
      const row = check(await sb.from('business_data').select('updated_at').eq('id', 'main').maybeSingle());
      if (gen !== generation) return;
      if (hasUnsaved() || !row || row.updated_at !== version) await sync();
      else status(null);
    } catch (e) {
      if (gen !== generation) return;
      if (e.noAccess) { await signOut(true); hooks.signedOut(e.message); }
      else status('bad', 'Offline — will sync when the internet returns');
    }
  }

  // ---------- sign in / out ----------
  async function open(userId) {
    const gen = ++generation;
    const cache = readCache();
    profile = null;
    try {
      await refreshProfile(userId);
    } catch (e) {
      // No internet but we have this user's last copy: carry on offline
      if (!e.noAccess && cache && cache.profile && cache.profile.id === userId) {
        profile = cache.profile;
      } else throw e;
    }

    if (cache && cache.base) {
      base = cache.base;
      version = cache.version;
      hooks.applyShared(cache.local);
    } else {
      let row = await fetchRow();
      if (!row || !row.data || !Array.isArray(row.data.products)) {
        if (profile.role !== 'owner') {
          throw new Error('The business records are not set up yet. The owner needs to sign in first.');
        }
        const data = hooks.makeSeed();
        const values = { id: 'main', data, updated_at: new Date().toISOString(), updated_by: profile.id };
        check(await sb.from('business_data').upsert(values));
        row = await fetchRow();
      }
      base = clone(row.data);
      version = row.updated_at;
      hooks.applyShared(row.data);
    }
    if (gen !== generation) return;
    writeCache();
    hooks.signedIn(profile);
    sync();
  }

  async function signIn(email, password) {
    if (!sb) throw new Error('Could not load the login service. Check your internet and reload.');
    const data = check(await sb.auth.signInWithPassword({ email, password }));
    try {
      await open(data.user.id);
    } catch (e) {
      await signOut(true);
      throw e;
    }
  }

  async function signOut(force) {
    if (!force) {
      await sync();
      if (hasUnsaved() && !window.confirm('Some changes are not saved online yet. They will stay on this device and upload at the next sign-in. Sign out?')) {
        return false;
      }
    }
    const keep = hasUnsaved();
    generation++;
    profile = null;
    if (!keep) { localStorage.removeItem(CACHE_KEY); }
    base = null;
    version = null;
    status(null);
    try { await sb.auth.signOut({ scope: 'local' }); } catch (_) { /* offline */ }
    return true;
  }

  async function changePassword(password) {
    check(await sb.auth.updateUser({ password }));
  }

  // Call after every local change
  let saveTimer = null;
  function changed() {
    if (!profile || !base) return;
    writeCache();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(sync, 400);
  }

  async function init(appHooks) {
    hooks = appHooks;
    if (!window.supabase) {
      hooks.signedOut('Could not load the login service. Check your internet and reload.');
      return;
    }
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

    window.addEventListener('online', poll);
    document.addEventListener('visibilitychange', poll);
    setInterval(poll, POLL_MS);
    // Instant updates from other devices (polling above is the backup)
    sb.channel('business-data')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'business_data' }, () => sync())
      .subscribe();

    try {
      const session = check(await sb.auth.getSession()).session;
      if (session) await open(session.user.id);
      else hooks.signedOut('');
    } catch (e) {
      if (e.noAccess) await signOut(true);
      hooks.signedOut(e.message || 'Could not connect. Check your internet and try again.');
    }
  }

  window.SVCloud = { init, signIn, signOut, changePassword, changed, sync, LISTS, _merge: merge };
})();
