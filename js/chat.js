// Health1st — AI chat assistant window. Talks to the Node app's /api/chat (APP_PATH in js/config.js).
(function () {
  'use strict';

  if (document.getElementById('algo-chat')) return;
  var site = window.ALGO_CONFIG || {};

  var ENDPOINT = (site.APP_PATH || '') + '/api/chat';
  var STORE_KEY = 'algochat_site_v2';
  var MAX_CHARS = 1000;
  var MAX_TURNS = 12;
  var GREETING = "Hi, I'm the Health1st assistant for NCMA, our Neuro-Cardio-Metabolic Assessment. Ask me how NCMA works, who it's for, or how to book a demo.";
  var FALLBACK = "Sorry, I can't answer right now. You can book a demo with the form on this page and the team will help you.";
  var CHIPS = [
    ['What is NCMA?', 'What is NCMA (Neuro-Cardio-Metabolic Assessment)?'],
    ['How does it work?', 'How does NCMA work in a consultation?'],
    ["Who is it for?", 'Who is NCMA for?'],
    ['Book a demo', 'How do I book a demo, and what happens on the call?']
  ];
  var ICON_CHAT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/></svg>';
  var ICON_CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  var ICON_SEND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l16-8-6 16-3-7z"/></svg>';

  /* ---------- State (kept for the browser tab's session) ---------- */
  // history: [{ role: 'user' | 'assistant', content: string, local?: true }]
  // "local" entries are notices shown to the visitor but never sent to the server.
  var state = { open: false, history: [] };
  try {
    var saved = JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null');
    if (saved && Array.isArray(saved.history)) {
      state.open = !!saved.open;
      state.history = saved.history.filter(function (m) {
        return m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string';
      });
    }
  } catch (e) { /* storage unavailable: start fresh */ }
  function save() {
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  /* ---------- DOM helpers ---------- */
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  // Turn URLs and email addresses in plain text into links. Text is never parsed as HTML.
  var LINK_RE = /(https?:\/\/[^\s<>"')\]]+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi;
  function appendLinked(parent, text) {
    var last = 0;
    String(text).replace(LINK_RE, function (match, _g, offset) {
      var clean = match.replace(/[.,;:!?]+$/, '');
      if (offset > last) parent.appendChild(document.createTextNode(text.slice(last, offset)));
      var a = el('a', null, clean);
      a.href = /^https?:\/\//i.test(clean) ? clean : 'mailto:' + clean;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      parent.appendChild(a);
      last = offset + clean.length;
      return match;
    });
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }

  /* ---------- Build the widget ---------- */
  var root = el('div');
  root.id = 'algo-chat';

  var launcher = el('button', 'algo-chat-launcher');
  launcher.type = 'button';
  launcher.setAttribute('aria-label', 'Chat with the Health1st NCMA assistant');
  launcher.setAttribute('aria-expanded', 'false');
  launcher.setAttribute('aria-controls', 'algo-chat-panel');
  launcher.innerHTML = ICON_CHAT;

  var panel = el('div', 'algo-chat-panel');
  panel.id = 'algo-chat-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Chat with the Health1st NCMA assistant');
  panel.hidden = true;

  var header = el('div', 'algo-chat-header');
  var titles = el('div', 'algo-chat-titles');
  var title = el('p', 'algo-chat-title');
  title.appendChild(el('span', 'algo-chat-dot'));
  title.appendChild(document.createTextNode('Health1st'));
  titles.appendChild(title);
  titles.appendChild(el('p', 'algo-chat-subtitle', 'NCMA assistant'));
  var closeBtn = el('button', 'algo-chat-close');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close chat');
  closeBtn.innerHTML = ICON_CLOSE;
  header.appendChild(titles);
  header.appendChild(closeBtn);

  var log = el('div', 'algo-chat-log');
  log.setAttribute('role', 'log');
  log.setAttribute('aria-live', 'polite');
  log.setAttribute('data-lenis-prevent', ''); // let the wheel scroll the chat, not the page
  log.tabIndex = 0;

  var chips = el('div', 'algo-chat-chips');
  CHIPS.forEach(function (c) {
    var b = el('button', 'algo-chat-chip', c[0]);
    b.type = 'button';
    b.addEventListener('click', function () { send(c[1]); });
    chips.appendChild(b);
  });

  var form = el('form', 'algo-chat-form');
  var input = el('textarea', 'algo-chat-input');
  input.rows = 1;
  input.maxLength = MAX_CHARS;
  input.placeholder = 'Ask about NCMA…';
  input.setAttribute('aria-label', 'Your message');
  input.setAttribute('data-lenis-prevent', '');
  var sendBtn = el('button', 'algo-chat-send');
  sendBtn.type = 'submit';
  sendBtn.setAttribute('aria-label', 'Send');
  sendBtn.innerHTML = ICON_SEND;
  form.appendChild(input);
  form.appendChild(sendBtn);

  var footer = el('div', 'algo-chat-footer');
  var actions = el('div', 'algo-chat-actions');
  var demoLink = null;
  if (!document.getElementById('demo-form')) { // not needed on the booking page itself
    demoLink = el('a', 'algo-chat-action algo-chat-action-primary', 'Book a demo');
    demoLink.href = 'book.html';
    actions.appendChild(demoLink);
  }
  if (site.CONTACT_EMAIL) {
    var mail = el('a', 'algo-chat-action', 'Email us');
    mail.href = 'mailto:' + site.CONTACT_EMAIL;
    actions.appendChild(mail);
  }
  if (actions.childNodes.length) footer.appendChild(actions);
  footer.appendChild(el('p', 'algo-chat-note', 'AI assistant. Not medical advice. In an emergency, call your local emergency number.'));

  panel.appendChild(header);
  panel.appendChild(log);
  panel.appendChild(chips);
  panel.appendChild(form);
  panel.appendChild(footer);
  root.appendChild(panel);
  root.appendChild(launcher);

  /* ---------- Rendering ---------- */
  function addBubble(role, text) {
    var row = el('div', 'algo-chat-row algo-chat-row-' + (role === 'user' ? 'user' : 'bot'));
    var bubble = el('div', 'algo-chat-bubble');
    appendLinked(bubble, text);
    row.appendChild(bubble);
    log.appendChild(row);
    log.scrollTop = log.scrollHeight;
    return row;
  }
  var typingRow = null;
  function setTyping(on) {
    if (on && !typingRow) {
      typingRow = el('div', 'algo-chat-row algo-chat-row-bot');
      var bubble = el('div', 'algo-chat-bubble algo-chat-typing');
      bubble.setAttribute('aria-label', 'Assistant is typing');
      bubble.appendChild(el('span'));
      bubble.appendChild(el('span'));
      bubble.appendChild(el('span'));
      typingRow.appendChild(bubble);
      log.appendChild(typingRow);
      log.scrollTop = log.scrollHeight;
    } else if (!on && typingRow) {
      typingRow.remove();
      typingRow = null;
    }
  }
  function renderAll() {
    log.textContent = '';
    addBubble('assistant', GREETING);
    state.history.forEach(function (m) { addBubble(m.role, m.content); });
    chips.hidden = state.history.length > 0;
  }

  /* ---------- Sending ---------- */
  var pending = false;
  function setPending(on) {
    pending = on;
    sendBtn.disabled = on;
    setTyping(on);
  }
  function pushAssistant(text, local) {
    var entry = { role: 'assistant', content: text };
    if (local) entry.local = true;
    state.history.push(entry);
    addBubble('assistant', text);
    save();
  }

  function send(text) {
    text = String(text || '').trim().slice(0, MAX_CHARS);
    if (!text || pending) return;

    state.history.push({ role: 'user', content: text });
    addBubble('user', text);
    chips.hidden = true;
    input.value = '';
    autoGrow();
    save();
    setPending(true);

    var payload = state.history
      .filter(function (m) { return !m.local; })
      .slice(-MAX_TURNS)
      .map(function (m) { return { role: m.role, content: m.content }; });

    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: payload })
    })
      .then(function (res) {
        return res.json().then(
          function (data) { return { ok: res.ok, data: data }; },
          function () { return { ok: false, data: null }; }
        );
      })
      .then(function (r) {
        var reply = r.data && typeof r.data.reply === 'string' ? r.data.reply.trim() : '';
        setPending(false);
        if (r.ok && reply) pushAssistant(reply, false);
        else pushAssistant(reply || FALLBACK, true);
      })
      .catch(function () {
        setPending(false);
        pushAssistant(FALLBACK, true);
      })
      .then(function () {
        if (state.open) input.focus();
      });
  }

  function autoGrow() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 120) + 'px';
  }

  /* ---------- Open / close ---------- */
  function setOpen(open, moveFocus) {
    state.open = open;
    panel.hidden = !open;
    root.classList.toggle('algo-chat-open', open);
    launcher.setAttribute('aria-expanded', open ? 'true' : 'false');
    launcher.innerHTML = open ? ICON_CLOSE : ICON_CHAT;
    save();
    if (open) {
      log.scrollTop = log.scrollHeight;
      if (moveFocus) input.focus();
    } else if (moveFocus) {
      launcher.focus();
    }
  }

  launcher.addEventListener('click', function () { setOpen(!state.open, true); });
  closeBtn.addEventListener('click', function () { setOpen(false, true); });
  // Close the chat so the demo form is visible; the link itself does the scrolling.
  if (demoLink) demoLink.addEventListener('click', function () { setOpen(false, false); });
  root.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.open) { e.stopPropagation(); setOpen(false, true); }
  });
  form.addEventListener('submit', function (e) { e.preventDefault(); send(input.value); });
  input.addEventListener('input', autoGrow);
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(input.value); }
  });

  // This script runs before js/main.js, so the page's smooth-scroll and cursor
  // handlers pick up the chat's links and buttons like any others.
  document.body.appendChild(root);
  renderAll();
  setOpen(state.open, false);
})();
