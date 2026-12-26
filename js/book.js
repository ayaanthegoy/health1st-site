// Book a demo page: timezone list, date limits and sending the request form.
(function () {
  const cfg = window.ALGO_CONFIG || {};
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  const form = $('#demo-form');
  if (!form) return;
  const status = $('.form-status', form);
  const btn = $('button[type="submit"]', form);
  const body = $('.form-body', form);
  const done = $('.form-done', form);
  const mailLink = () => cfg.CONTACT_EMAIL
    ? ` Please email <a href="mailto:${cfg.CONTACT_EMAIL}?subject=Health1st%20demo%20request">${cfg.CONTACT_EMAIL}</a>.`
    : '';

  /* ---------- Timezone: searchable list of every IANA zone, starting on the visitor's own ---------- */
  const tzInput = $('#tz-search');
  const tzList = $('#tz-list');
  const tzValue = form.elements.timezone;
  let here = 'UTC';
  try { here = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { /* keep UTC */ }
  let zoneIds = [];
  try { zoneIds = Intl.supportedValuesOf('timeZone'); } catch { /* older browsers */ }
  if (!zoneIds.includes('UTC')) zoneIds.unshift('UTC');
  if (!zoneIds.includes(here)) zoneIds.unshift(here);

  // Country names people are likely to type whose zone is named after a different city.
  const COUNTRY_HINTS = {
    'Asia/Karachi': 'pakistan', 'Asia/Dubai': 'uae united arab emirates abu dhabi', 'Asia/Kolkata': 'india delhi mumbai',
    'Asia/Riyadh': 'saudi arabia ksa jeddah', 'Asia/Qatar': 'qatar doha', 'Asia/Kuwait': 'kuwait', 'Asia/Bahrain': 'bahrain',
    'Asia/Muscat': 'oman', 'Asia/Dhaka': 'bangladesh', 'Asia/Kathmandu': 'nepal', 'Asia/Colombo': 'sri lanka',
    'Asia/Kabul': 'afghanistan', 'Asia/Tehran': 'iran', 'Asia/Shanghai': 'china beijing', 'Asia/Tokyo': 'japan',
    'Asia/Singapore': 'singapore', 'Asia/Kuala_Lumpur': 'malaysia', 'Asia/Jakarta': 'indonesia', 'Asia/Manila': 'philippines',
    'Europe/London': 'uk united kingdom england britain', 'Europe/Dublin': 'ireland', 'Europe/Paris': 'france',
    'Europe/Berlin': 'germany', 'Europe/Istanbul': 'turkey turkiye', 'Africa/Cairo': 'egypt', 'Africa/Lagos': 'nigeria',
    'Africa/Nairobi': 'kenya', 'Africa/Johannesburg': 'south africa', 'America/New_York': 'usa us eastern',
    'America/Chicago': 'usa us central', 'America/Denver': 'usa us mountain', 'America/Los_Angeles': 'usa us pacific',
    'America/Toronto': 'canada', 'Australia/Sydney': 'australia', 'Pacific/Auckland': 'new zealand nz',
  };
  const norm = (s) => s.toLowerCase().replace(/[_/]+/g, ' ');
  const now = new Date();
  const zones = zoneIds.map((id) => {
    let offset = '';
    try {
      offset = new Intl.DateTimeFormat('en', { timeZone: id, timeZoneName: 'shortOffset' })
        .formatToParts(now).find((p) => p.type === 'timeZoneName')?.value || '';
    } catch { /* offset is optional */ }
    const label = id.replace(/_/g, ' ') + (offset ? ` (${offset})` : '');
    const city = norm(id.split('/').pop());
    return { id, label, city, hay: `${norm(id)} ${offset.toLowerCase()} ${offset.toLowerCase().replace('gmt', 'utc')} ${COUNTRY_HINTS[id] || ''}` };
  });
  const byId = new Map(zones.map((z) => [z.id, z]));

  let shown = [];
  let active = -1;
  let committed = byId.get(here); // last confirmed choice, restored on Escape

  function choose(zone) {
    committed = zone;
    tzValue.value = zone ? zone.id : '';
    tzInput.value = zone ? zone.label : '';
    tzInput.setCustomValidity(zone ? '' : 'Choose your timezone from the list.');
    tzInput.closest('.field').classList.remove('invalid');
  }

  // Every typed word must appear; cities that start with the text come first.
  function filter(text) {
    const words = norm(text).split(/\s+/).filter(Boolean);
    if (!words.length) return zones;
    const q = words.join(' ');
    return zones
      .filter((z) => words.every((w) => z.hay.includes(w)))
      .sort((a, b) => (b.city.startsWith(q) - a.city.startsWith(q)) || a.label.localeCompare(b.label));
  }

  function setActive(i) {
    const items = $$('[role="option"]', tzList);
    items.forEach((li, n) => li.setAttribute('aria-selected', String(n === i)));
    active = i;
    if (items[i]) {
      tzInput.setAttribute('aria-activedescendant', items[i].id);
      items[i].scrollIntoView({ block: 'nearest' });
    } else {
      tzInput.removeAttribute('aria-activedescendant');
    }
  }

  function render(list) {
    shown = list.slice(0, 200);
    tzList.replaceChildren();
    if (!shown.length) {
      const li = document.createElement('li');
      li.className = 'tz-empty';
      li.textContent = 'No matches. Try a nearby big city.';
      tzList.append(li);
    }
    shown.forEach((z, i) => {
      const li = document.createElement('li');
      li.id = `tz-opt-${i}`;
      li.setAttribute('role', 'option');
      li.textContent = z.label;
      li.addEventListener('mousedown', (e) => { e.preventDefault(); choose(z); close(); });
      tzList.append(li);
    });
    tzList.hidden = false;
    tzInput.setAttribute('aria-expanded', 'true');
    const current = shown.indexOf(committed);
    setActive(tzInput.value === committed?.label && current >= 0 ? current : (shown.length ? 0 : -1));
  }

  function close() {
    tzList.hidden = true;
    tzInput.setAttribute('aria-expanded', 'false');
    tzInput.removeAttribute('aria-activedescendant');
    active = -1;
  }

  tzInput.addEventListener('focus', () => { tzInput.select(); render(zones); });
  tzInput.addEventListener('input', () => {
    tzValue.value = '';
    tzInput.setCustomValidity('Choose your timezone from the list.');
    render(filter(tzInput.value));
  });
  tzInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (tzList.hidden) return render(filter(tzInput.value === committed?.label ? '' : tzInput.value));
      if (!shown.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((active + step + shown.length) % shown.length);
    } else if (e.key === 'Enter' && !tzList.hidden) {
      e.preventDefault(); // pick the option, don't submit the form
      if (shown[active]) { choose(shown[active]); close(); }
    } else if (e.key === 'Escape' && !tzList.hidden) {
      e.preventDefault();
      choose(committed);
      close();
    }
  });
  tzInput.addEventListener('blur', () => {
    // Typed text that clearly means one zone counts as choosing it.
    if (!tzValue.value) {
      const typed = norm(tzInput.value).trim();
      const matches = filter(tzInput.value);
      const exact = zones.find((z) => norm(z.label) === typed || norm(z.id) === typed || z.city === typed);
      if (exact || matches.length === 1) choose(exact || matches[0]);
    }
    close();
  });
  choose(committed);

  /* ---------- Date: from tomorrow, up to a year ahead ---------- */
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const day = new Date();
  day.setDate(day.getDate() + 1);
  form.elements.date.min = ymd(day);
  day.setFullYear(day.getFullYear() + 1);
  form.elements.date.max = ymd(day);

  // Time spent on the form, so the server can ignore bots that submit instantly.
  const loadedAt = Date.now();

  /* ---------- Send ---------- */
  form.addEventListener('input', (e) => e.target.closest('.field')?.classList.remove('invalid'));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    status.textContent = '';
    let firstBad = null;
    $$('input[required], select[required]', form).forEach((f) => {
      const bad = !f.checkValidity();
      f.closest('.field').classList.toggle('invalid', bad);
      if (bad && !firstBad) firstBad = f;
    });
    if (firstBad) {
      status.textContent = 'Please complete the highlighted fields.';
      firstBad.focus();
      return;
    }
    form.elements.elapsed.value = String(Date.now() - loadedAt);
    btn.disabled = true;
    const original = btn.innerHTML;
    btn.textContent = 'Sending…';
    try {
      const res = await fetch(cfg.BOOKING_ENDPOINT || 'api/book.php', {
        method: 'POST',
        // URL-encoded so both the PHP script (Namecheap) and the local Node server can read it.
        body: new URLSearchParams(new FormData(form)),
        headers: { Accept: 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.userMessage = data.error;
        throw err;
      }
      body.hidden = true;
      done.hidden = false;
    } catch (err) {
      status.textContent = err.userMessage || 'Something went wrong sending your request.';
      if (!err.userMessage) status.innerHTML += mailLink();
      btn.disabled = false;
      btn.innerHTML = original;
    }
  });
})();
