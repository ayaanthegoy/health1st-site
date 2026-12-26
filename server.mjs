// Health1st site server: serves the static site and relays chat messages to Claude.
// Start with `npm start`, then open http://localhost:8765
// On Namecheap, cPanel > Setup Node.js App starts it through app.cjs.
import http from 'node:http';
import path from 'node:path';
import { readFile, mkdir, appendFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { SYSTEM_PROMPT } from './chat/knowledge.mjs';
import { findProfiles, mockProfiles, COUNTRIES, MAX_PROFILES } from './leads/agent.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

// Settings come from .env (see .env.example). Real environment variables win.
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* no .env yet */ }

const PORT = Number(process.env.PORT) || 8765;
const HOST = '127.0.0.1';
const MODEL = 'claude-sonnet-5-5';
const MOCK = process.env.MOCK === '1';
const API_KEY = (process.env.ANTHROPIC_API_KEY || '').trim();
const RATE_LIMIT = Number(process.env.RATE_LIMIT) || 20; // messages per visitor per window
const RATE_WINDOW_MS = 10 * 60 * 1000;
const DAILY_CAP = Number(process.env.DAILY_CAP) || 500; // messages per day, all visitors
const MAX_USER_CHARS = 1000;
const MAX_ASSISTANT_CHARS = 4000;
const MAX_TURNS = 12;
const MAX_BODY_BYTES = 64 * 1024;
const LEADS_RATE_LIMIT = Number(process.env.LEADS_RATE_LIMIT) || 10; // lead searches per visitor per hour
const LEADS_WINDOW_MS = 60 * 60 * 1000;
const LEADS_DAILY_CAP = Number(process.env.LEADS_DAILY_CAP) || 50; // lead searches per day, all visitors
const BOOKING_RATE_LIMIT = 5; // booking requests per visitor per hour (same as api/book.php)
const BOOKING_WINDOW_MS = 60 * 60 * 1000;
const DATA_DIR = path.join(ROOT, 'data');
// The site calls the chat and lead finder under this path (APP_PATH in js/config.js). On Namecheap it is
// the Node.js app's Application URL; depending on the setup the prefix may or may not reach us, so accept both.
const APP_PATH = (process.env.APP_PATH ?? '/app').replace(/\/+$/, '');

const FALLBACK = "Sorry, I can't answer right now. You can book a demo on the Book a demo page and the team will help you.";
const REFUSAL = "I can't help with that. I can answer questions about Health1st's Neuro-Cardio-Metabolic Assessment (NCMA) and how to book a demo.";

const client = API_KEY ? new Anthropic({ apiKey: API_KEY, timeout: 60_000, maxRetries: 1 }) : null;

/* ---------- Static files: only the public site, nothing else ---------- */
const PUBLIC_DIRS = ['css', 'js', 'assets'];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function resolvePublicFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel === '/' || rel === '/index.html') return path.join(ROOT, 'index.html');
  if (rel === '/leads' || rel === '/leads.html') return path.join(ROOT, 'leads.html');
  if (rel === '/book' || rel === '/book.html') return path.join(ROOT, 'book.html');
  if (rel === '/contact' || rel === '/contact.html') return path.join(ROOT, 'contact.html');
  const parts = rel.split('/').filter(Boolean);
  if (parts.length < 2 || !PUBLIC_DIRS.includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.') || p.includes('\\') || p.includes('\0'))) return null;
  const file = path.join(ROOT, ...parts);
  if (!file.startsWith(path.join(ROOT, parts[0]) + path.sep)) return null;
  return MIME[path.extname(file).toLowerCase()] ? file : null;
}

async function serveStatic(req, res, urlPath) {
  const file = resolvePublicFile(urlPath);
  if (!file) return send(res, 404, 'text/plain; charset=utf-8', 'Not found');
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()],
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    send(res, 404, 'text/plain; charset=utf-8', 'Not found');
  }
}

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
}
const sendReply = (res, status, reply, extra = {}) =>
  send(res, status, 'application/json; charset=utf-8', JSON.stringify({ reply, ...extra }));

/* ---------- Chat: validation and limits ---------- */

// Browsers send an Origin header on POST; only accept requests from this site itself.
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

// Known roles only, length caps, last few turns, starting and ending with a visitor message.
function cleanMessages(raw) {
  if (!Array.isArray(raw)) return [];
  let clean = [];
  for (const item of raw) {
    if (!item || typeof item.content !== 'string') continue;
    if (item.role !== 'user' && item.role !== 'assistant') continue;
    const limit = item.role === 'user' ? MAX_USER_CHARS : MAX_ASSISTANT_CHARS;
    const text = Array.from(item.content.trim()).slice(0, limit).join('');
    if (!text) continue;
    const last = clean[clean.length - 1];
    if (last && last.role === item.role) last.content += `\n\n${text}`;
    else clean.push({ role: item.role, content: text });
  }
  clean = clean.slice(-MAX_TURNS);
  while (clean.length && clean[0].role !== 'user') clean.shift();
  if (!clean.length || clean[clean.length - 1].role !== 'user') return [];
  return clean;
}

const visitors = new Map(); // ip -> { start, count }
let day = { date: '', count: 0 };

// Returns '' when allowed, otherwise 'visitor' or 'daily'.
function checkLimits(ip) {
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  if (day.date !== today) day = { date: today, count: 0 };
  if (day.count >= DAILY_CAP) return 'daily';

  let bucket = visitors.get(ip);
  if (!bucket || now - bucket.start >= RATE_WINDOW_MS) bucket = { start: now, count: 0 };
  if (bucket.count >= RATE_LIMIT) return 'visitor';
  bucket.count += 1;
  visitors.set(ip, bucket);
  day.count += 1;

  if (visitors.size > 5000) {
    for (const [key, b] of visitors) if (now - b.start >= RATE_WINDOW_MS) visitors.delete(key);
  }
  return '';
}

// The request body as text, or null if it is too big or the connection fails.
function readBody(req) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      // Too big: stop keeping it (the request is rejected below), and hang up if it keeps coming.
      if (size > MAX_BODY_BYTES) { chunks.length = 0; if (size > 16 * MAX_BODY_BYTES) req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(size > MAX_BODY_BYTES ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}

async function readJson(req) {
  const text = await readBody(req);
  try { return text === null ? null : JSON.parse(text); } catch { return null; }
}

/* ---------- Chat: the reply ---------- */

// Canned replies for testing the chat window without calling the API (MOCK=1).
function mockReply(messages) {
  const last = messages[messages.length - 1].content;
  if (last.includes('[mock:error]')) return { status: 502, reply: FALLBACK };
  if (last.includes('[mock:html]')) return { status: 200, reply: '<img src=x onerror="window.__xss=1"><b>bold</b>' };
  return {
    status: 200,
    reply: `Mock reply, no AI call was made (turns=${messages.length}).\n- Assess\n- Explain\n- Plan\n- Track\nMore at https://example.org/health1st`,
  };
}

async function askClaude(messages) {
  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    // Short chat replies need little reasoning.
    output_config: { effort: 'low' },
    // If a safety classifier declines the request, the API retries it on a fallback model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    messages,
  });
  if (response.stop_reason === 'refusal') return REFUSAL;
  const text = response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();
  if (!text) throw new Error(`empty reply (stop_reason=${response.stop_reason})`);
  return text;
}

async function handleChat(req, res) {
  if (!originAllowed(req)) return sendReply(res, 403, 'This chat can only be used on the website.');

  const body = await readJson(req);
  const messages = cleanMessages(body && body.messages);
  if (!messages.length) return sendReply(res, 400, 'Please type a question and try again.');

  if (!MOCK && !client) {
    console.error('Chat: no ANTHROPIC_API_KEY set in .env');
    return sendReply(res, 503, FALLBACK);
  }

  const limited = checkLimits(req.socket.remoteAddress || 'unknown');
  if (limited === 'visitor') {
    return sendReply(res, 429, "You've sent a lot of messages in a short time. Please wait a few minutes, or book a demo on the Book a demo page.", { limited: true });
  }
  if (limited === 'daily') return sendReply(res, 429, FALLBACK, { limited: true });

  if (MOCK) {
    const mock = mockReply(messages);
    return sendReply(res, mock.status, mock.reply);
  }

  try {
    sendReply(res, 200, await askClaude(messages));
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      console.error('Chat: the API key was rejected. Check ANTHROPIC_API_KEY in .env');
    } else if (error instanceof Anthropic.RateLimitError) {
      console.error('Chat: rate limited by the API (429).');
    } else if (error instanceof Anthropic.APIError) {
      console.error(`Chat: API error ${error.status}: ${error.message}`);
    } else {
      console.error('Chat: request failed:', error && error.message ? error.message : error);
    }
    sendReply(res, 502, FALLBACK);
  }
}

/* ---------- Lead finder ---------- */

function cleanLeadQuery(body) {
  if (!body || typeof body !== 'object') return null;
  const roles = Array.isArray(body.roles)
    ? body.roles.filter((r) => typeof r === 'string').map((r) => r.trim().slice(0, 60)).filter(Boolean).slice(0, 12)
    : [];
  const keywords = typeof body.keywords === 'string' ? body.keywords.trim() : '';
  if (keywords.length > 200) return null;
  const countries = Array.isArray(body.countries) ? COUNTRIES.filter((c) => body.countries.includes(c)) : [];
  const limit = body.limit;
  if (!countries.length || !Number.isInteger(limit) || limit < 1 || limit > MAX_PROFILES) return null;
  if (!roles.length && !keywords) return null;
  return { roles, keywords, countries, limit };
}

const leadVisitors = new Map(); // ip -> { start, count }
let leadDay = { date: '', count: 0 };

// Returns '' when allowed, otherwise 'visitor' or 'daily'.
function leadLimitHit(ip) {
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  if (leadDay.date !== today) leadDay = { date: today, count: 0 };
  if (leadDay.count >= LEADS_DAILY_CAP) return 'daily';
  let bucket = leadVisitors.get(ip);
  if (!bucket || now - bucket.start >= LEADS_WINDOW_MS) bucket = { start: now, count: 0 };
  if (bucket.count >= LEADS_RATE_LIMIT) return 'visitor';
  bucket.count += 1;
  leadVisitors.set(ip, bucket);
  leadDay.count += 1;
  if (leadVisitors.size > 5000) {
    for (const [key, b] of leadVisitors) if (now - b.start >= LEADS_WINDOW_MS) leadVisitors.delete(key);
  }
  return '';
}

const sendLeads = (res, status, data) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(data));

async function handleLeads(req, res) {
  if (!originAllowed(req)) return sendLeads(res, 403, { error: 'This tool can only be used from the site.' });
  const query = cleanLeadQuery(await readJson(req));
  if (!query) {
    return sendLeads(res, 400, { error: `Pick at least one role or type keywords (up to 200 characters), choose a country, and a limit from 1 to ${MAX_PROFILES}.` });
  }
  if (!MOCK && !client) {
    console.error('Leads: no ANTHROPIC_API_KEY set in .env');
    return sendLeads(res, 503, { error: 'No API key is set on the server.' });
  }
  const limited = leadLimitHit(req.socket.remoteAddress || 'unknown');
  if (limited === 'visitor') {
    return sendLeads(res, 429, { error: `That's ${LEADS_RATE_LIMIT} searches this hour. Please wait and try again.` });
  }
  if (limited === 'daily') return sendLeads(res, 429, { error: "Today's search limit has been reached. Please try again tomorrow." });
  if (MOCK) return sendLeads(res, 200, { ...mockProfiles(query), mock: true });

  // Stop the agent (and its billing) if the browser cancels or goes away.
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableFinished) abort.abort(); });
  try {
    sendLeads(res, 200, await findProfiles(query, client, abort.signal));
  } catch (error) {
    if (abort.signal.aborted) {
      console.log('Leads: search cancelled by the browser');
      return;
    }
    if (error instanceof Anthropic.AuthenticationError) {
      console.error('Leads: the API key was rejected. Check ANTHROPIC_API_KEY in .env');
    } else if (error instanceof Anthropic.RateLimitError) {
      console.error('Leads: rate limited by the API (429).');
    } else if (error instanceof Anthropic.APIError) {
      console.error(`Leads: API error ${error.status}: ${error.message}`);
    } else {
      console.error('Leads: search failed:', error && error.message ? error.message : error);
    }
    sendLeads(res, 502, { error: 'The search failed. Please try again in a minute.' });
  }
}

/* ---------- Book a demo (local twin of api/book.php) ---------- */

const BOOKING_ROLES = [
  'General practitioner', 'Specialist / physician', 'Nurse / allied health', 'Practice or clinic manager',
  'Health system leader', 'Diagnostic laboratory', 'Employer / workplace health', 'Researcher', 'Other',
];
const BOOKING_COLUMNS = ['submitted_at', 'name', 'email', 'organisation', 'country', 'role', 'preferred_date', 'timezone', 'message', 'ip', 'preferred_time'];
const bookingVisitors = new Map(); // ip -> { start, count }

const sendBooking = (res, status, data) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(data));

// Trimmed text with control characters removed; single-line fields also lose line breaks.
function cleanText(value, max, multiline = false) {
  let text = typeof value === 'string' ? value : '';
  text = multiline ? text.replace(/\r\n?/g, '\n').replace(/[\x00-\x09\x0B-\x1F\x7F]/g, '') : text.replace(/[\x00-\x1F\x7F]+/g, ' ');
  return Array.from(text.trim()).slice(0, max).join('');
}

// Today's date (YYYY-MM-DD) in the visitor's timezone; UTC if the zone is unknown.
function todayIn(timeZone) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date()); } catch { return new Date().toISOString().slice(0, 10); }
}

// Returns { booking } when valid, or { error } with a message for the visitor.
function cleanBooking(form) {
  const b = {
    name: cleanText(form.get('name'), 120),
    email: cleanText(form.get('email'), 200),
    organisation: cleanText(form.get('organisation'), 160),
    country: cleanText(form.get('country'), 80),
    role: cleanText(form.get('role'), 60),
    preferred_date: cleanText(form.get('date'), 10),
    preferred_time: cleanText(form.get('time'), 5),
    timezone: cleanText(form.get('timezone'), 64),
    message: cleanText(form.get('message'), 2000, true),
  };
  if (!b.name || !b.country) return { error: 'Please fill in your name and country.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(b.email)) return { error: 'Please enter a valid email address.' };
  if (!BOOKING_ROLES.includes(b.role)) return { error: 'Please choose your role.' };
  if (!/^[A-Za-z]+(?:[\/_+-][A-Za-z0-9]+)*$/.test(b.timezone)) return { error: 'Please choose your timezone.' };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.preferred_date) ? new Date(`${b.preferred_date}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== b.preferred_date) {
    return { error: 'Please choose a preferred date.' };
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.preferred_time)) return { error: 'Please choose a preferred time.' };
  const today = todayIn(b.timezone);
  const maxDate = new Date(`${today}T00:00:00Z`);
  maxDate.setUTCDate(maxDate.getUTCDate() + 400);
  if (b.preferred_date <= today || date > maxDate) return { error: 'Please choose a date from tomorrow onwards, within the next year.' };
  return { booking: b };
}

// One CSV row. Cells that Excel would treat as a formula get a leading apostrophe.
function csvRow(values) {
  return values.map((v) => {
    let cell = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
    return /[",\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
  }).join(',') + '\n';
}

async function saveCsv(name, columns, row) {
  await mkdir(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, name);
  const exists = await stat(file).then(() => true, () => false);
  await appendFile(file, (exists ? '' : csvRow(columns)) + csvRow(columns.map((c) => row[c])));
}

// Counts one form submission for ip; false once it has had BOOKING_RATE_LIMIT within the hour.
function formLimitOk(visitors, ip, now) {
  let bucket = visitors.get(ip);
  if (!bucket || now - bucket.start >= BOOKING_WINDOW_MS) bucket = { start: now, count: 0 };
  if (bucket.count >= BOOKING_RATE_LIMIT) return false;
  bucket.count += 1;
  visitors.set(ip, bucket);
  return true;
}

async function handleBooking(req, res) {
  if (!originAllowed(req)) return sendBooking(res, 403, { ok: false, error: 'Please use the form on the website.' });
  const text = await readBody(req);
  if (text === null) return sendBooking(res, 400, { ok: false, error: 'That request was too large.' });
  const form = new URLSearchParams(text);

  // Bots: a filled hidden field or an instant submit gets a quiet "ok" and is not saved.
  const elapsed = Number(form.get('elapsed'));
  if (form.get('_gotcha') || !Number.isFinite(elapsed) || elapsed < 3000) {
    console.log('Booking: ignored a likely bot submission');
    return sendBooking(res, 200, { ok: true });
  }

  const { booking, error } = cleanBooking(form);
  if (error) return sendBooking(res, 400, { ok: false, error });

  const ip = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  if (!formLimitOk(bookingVisitors, ip, now)) {
    return sendBooking(res, 429, { ok: false, error: "You've sent several requests already. Please wait an hour, or email us." });
  }

  await saveCsv('bookings.csv', BOOKING_COLUMNS, { ...booking, submitted_at: new Date(now).toISOString(), ip });
  console.log(`Booking saved: ${booking.name}${booking.organisation ? ` (${booking.organisation})` : ''} for ${booking.preferred_date} ${booking.preferred_time}, ${booking.timezone}. Local test: no email sent; see data/bookings.csv`);
  sendBooking(res, 200, { ok: true });
}

/* ---------- Contact us (local twin of api/contact.php) ---------- */

const ENQUIRY_REASONS = ['Partnership or distribution', "I'm a patient", 'Press or media', 'Something else'];
const ENQUIRY_COLUMNS = ['submitted_at', 'name', 'email', 'organisation', 'reason', 'message', 'ip'];
const enquiryVisitors = new Map(); // ip -> { start, count }

async function handleContact(req, res) {
  if (!originAllowed(req)) return sendBooking(res, 403, { ok: false, error: 'Please use the form on the website.' });
  const text = await readBody(req);
  if (text === null) return sendBooking(res, 400, { ok: false, error: 'That message was too large.' });
  const form = new URLSearchParams(text);

  const elapsed = Number(form.get('elapsed'));
  if (form.get('_gotcha') || !Number.isFinite(elapsed) || elapsed < 3000) {
    console.log('Contact: ignored a likely bot submission');
    return sendBooking(res, 200, { ok: true });
  }

  const e = {
    name: cleanText(form.get('name'), 120),
    email: cleanText(form.get('email'), 200),
    organisation: cleanText(form.get('organisation'), 160),
    reason: cleanText(form.get('reason'), 60),
    message: cleanText(form.get('message'), 4000, true),
  };
  if (!e.name) return sendBooking(res, 400, { ok: false, error: 'Please fill in your name.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.email)) return sendBooking(res, 400, { ok: false, error: 'Please enter a valid email address.' });
  if (!ENQUIRY_REASONS.includes(e.reason)) return sendBooking(res, 400, { ok: false, error: 'Please choose what your message is about.' });
  if (!e.message) return sendBooking(res, 400, { ok: false, error: 'Please write your message.' });

  const ip = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  if (!formLimitOk(enquiryVisitors, ip, now)) {
    return sendBooking(res, 429, { ok: false, error: "You've sent several messages already. Please wait an hour, or email us." });
  }

  await saveCsv('enquiries.csv', ENQUIRY_COLUMNS, { ...e, submitted_at: new Date(now).toISOString(), ip });
  console.log(`Enquiry saved: ${e.name} (${e.reason}). Local test: no email sent; see data/enquiries.csv`);
  sendBooking(res, 200, { ok: true });
}

/* ---------- Server ---------- */
const server = http.createServer((req, res) => {
  let urlPath = (req.url || '/').split('?')[0];
  if (APP_PATH && urlPath.startsWith(APP_PATH + '/')) urlPath = urlPath.slice(APP_PATH.length);
  if (urlPath === '/api/chat') {
    if (req.method !== 'POST') return send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed');
    handleChat(req, res).catch((error) => {
      console.error('Chat: unexpected error:', error);
      if (!res.headersSent) sendReply(res, 500, FALLBACK);
    });
    return;
  }
  if (urlPath === '/api/book.php') {
    if (req.method !== 'POST') return send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed');
    handleBooking(req, res).catch((error) => {
      console.error('Booking: unexpected error:', error);
      if (!res.headersSent) sendBooking(res, 500, { ok: false, error: 'Something went wrong saving your request.' });
    });
    return;
  }
  if (urlPath === '/api/contact.php') {
    if (req.method !== 'POST') return send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed');
    handleContact(req, res).catch((error) => {
      console.error('Contact: unexpected error:', error);
      if (!res.headersSent) sendBooking(res, 500, { ok: false, error: 'Something went wrong sending your message.' });
    });
    return;
  }
  if (urlPath === '/api/leads/search') {
    if (req.method !== 'POST') return send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed');
    handleLeads(req, res).catch((error) => {
      console.error('Leads: unexpected error:', error);
      if (!res.headersSent) sendLeads(res, 500, { error: 'Something went wrong.' });
    });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed');
  serveStatic(req, res, urlPath);
});

server.listen(PORT, HOST, () => {
  const mode = MOCK ? 'MOCK replies (no API calls)' : client ? `live, model ${MODEL}` : 'NO API KEY: add it to .env';
  console.log(`Health1st site running at http://localhost:${PORT}  |  chat: ${mode}`);
  console.log(`Book a demo: http://localhost:${PORT}/book  (requests are saved to data/bookings.csv)`);
  console.log(`Contact us: http://localhost:${PORT}/contact  (messages are saved to data/enquiries.csv)`);
  console.log(`Lead finder: http://localhost:${PORT}/leads`);
});
