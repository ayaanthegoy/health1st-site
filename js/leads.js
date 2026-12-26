// Lead finder page — talks to the Node app's /api/leads/search (APP_PATH in js/config.js).
(function () {
  'use strict';

  var ENDPOINT = ((window.ALGO_CONFIG || {}).APP_PATH || '') + '/api/leads/search';
  var MAX = 50;

  var $ = function (id) { return document.getElementById(id); };
  var form = $('leads-form');
  var keywords = $('leads-keywords');
  var limitInput = $('leads-limit');
  var submit = $('leads-submit');
  var cancel = $('leads-cancel');
  var statusEl = $('leads-status');
  var results = $('leads-results');
  var countEl = $('leads-count');
  var filterInput = $('leads-filter');
  var body = $('leads-body');
  var empty = $('leads-empty');

  var profiles = [];
  var controller = null;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function checked(id) {
    return Array.prototype.map.call(document.querySelectorAll('#' + id + ' input:checked'), function (i) { return i.value; });
  }
  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = 'leads-status' + (kind ? ' ' + kind : '');
  }
  function setBusy(busy) {
    submit.disabled = busy;
    cancel.hidden = !busy;
  }

  /* ---------- Results ---------- */
  function haystack(p) {
    return [p.name, p.headline, p.location, p.country, (p.matched_terms || []).join(' ')].join(' ').toLowerCase();
  }
  function visible() {
    var words = filterInput.value.toLowerCase().split(/\s+/).filter(Boolean);
    return profiles.filter(function (p) {
      var h = haystack(p);
      return words.every(function (w) { return h.indexOf(w) !== -1; });
    });
  }
  function render() {
    var rows = visible();
    body.textContent = '';
    rows.forEach(function (p) {
      var tr = el('tr');
      tr.appendChild(el('td', 'name', p.name));
      tr.appendChild(el('td', 'headline', p.headline));
      tr.appendChild(el('td', 'loc', p.location || p.country));
      var tags = el('td');
      var wrap = el('div', 'leads-tags');
      (p.matched_terms || []).forEach(function (t) { wrap.appendChild(el('span', null, t)); });
      tags.appendChild(wrap);
      tr.appendChild(tags);
      var open = el('td', 'open');
      var a = el('a', 'leads-open', 'Open profile ↗');
      a.href = p.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      open.appendChild(a);
      tr.appendChild(open);
      body.appendChild(tr);
    });
    var n = profiles.length;
    countEl.textContent = rows.length === n
      ? n + (n === 1 ? ' profile' : ' profiles')
      : rows.length + ' of ' + n + ' profiles';
    empty.hidden = !(n && !rows.length);
    results.hidden = false;
  }
  filterInput.addEventListener('input', render);

  /* ---------- CSV export ---------- */
  function csvCell(value) {
    var s = String(value == null ? '' : value);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheets running it as a formula
    return '"' + s.replace(/"/g, '""') + '"';
  }
  $('leads-export').addEventListener('click', function () {
    var rows = visible();
    if (!rows.length) return;
    var lines = [['Name', 'Headline', 'Location', 'Country', 'Matches', 'Profile URL'].map(csvCell).join(',')];
    rows.forEach(function (p) {
      lines.push([p.name, p.headline, p.location, p.country, (p.matched_terms || []).join('; '), p.url].map(csvCell).join(','));
    });
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'linkedin-leads-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });

  /* ---------- Search ---------- */
  cancel.addEventListener('click', function () { if (controller) controller.abort(); });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var roles = checked('leads-roles');
    var countries = checked('leads-countries');
    var words = keywords.value.trim();
    var limit = Number(limitInput.value);

    if (!roles.length && !words) { setStatus('Pick at least one role or type some keywords.', 'error'); return; }
    if (!countries.length) { setStatus('Pick at least one country.', 'error'); return; }
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX) { setStatus('Max profiles must be a whole number from 1 to ' + MAX + '.', 'error'); limitInput.focus(); return; }

    controller = new AbortController();
    setBusy(true);
    setStatus('Searching LinkedIn… this usually takes one to two minutes.', 'busy');

    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roles: roles, keywords: words, countries: countries, limit: limit }),
      signal: controller.signal
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) { return { ok: res.ok, status: res.status, data: data }; });
      })
      .then(function (r) {
        if (!r.ok) {
          setStatus(r.data.error || 'The search failed. Please try again.', 'error');
          return;
        }
        profiles = Array.isArray(r.data.profiles) ? r.data.profiles : [];
        filterInput.value = '';
        render();
        var note = r.data.mock ? ' (test mode: these are example profiles, not real people)' : '';
        setStatus(profiles.length
          ? 'Found ' + profiles.length + ' of up to ' + limit + ' profiles' + (r.data.searches ? ' from ' + r.data.searches + ' searches' : '') + '.' + note
          : 'No matching profiles found. Try other roles or broader keywords.' + note);
      })
      .catch(function (err) {
        setStatus(err && err.name === 'AbortError' ? 'Search cancelled.' : 'Could not reach the server. Is it running?', 'error');
      })
      .then(function () {
        controller = null;
        setBusy(false);
      });
  });
})();
