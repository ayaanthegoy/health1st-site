// Contact us page: sending the enquiry form.
(function () {
  const cfg = window.ALGO_CONFIG || {};
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  const form = $('#contact-form');
  if (!form) return;
  const status = $('.form-status', form);
  const btn = $('button[type="submit"]', form);
  const body = $('.form-body', form);
  const done = $('.form-done', form);
  const patientHint = $('.patient-hint', form);
  const mailLink = () => cfg.CONTACT_EMAIL
    ? ` Please email <a href="mailto:${cfg.CONTACT_EMAIL}">${cfg.CONTACT_EMAIL}</a>.`
    : '';

  form.elements.reason.addEventListener('change', (e) => {
    patientHint.hidden = e.target.value !== "I'm a patient";
  });

  // Time spent on the form, so the server can ignore bots that submit instantly.
  const loadedAt = Date.now();

  form.addEventListener('input', (e) => e.target.closest('.field')?.classList.remove('invalid'));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    status.textContent = '';
    let firstBad = null;
    $$('input[required], select[required], textarea[required]', form).forEach((f) => {
      const bad = !f.checkValidity() || !f.value.trim();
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
      const res = await fetch(cfg.CONTACT_ENDPOINT || 'api/contact.php', {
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
      status.textContent = err.userMessage || 'Something went wrong sending your message.';
      if (!err.userMessage) status.innerHTML += mailLink();
      btn.disabled = false;
      btn.innerHTML = original;
    }
  });
})();
