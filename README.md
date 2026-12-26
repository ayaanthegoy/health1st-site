# Health1st website

A marketing site whose goal is getting visitors to **book a demo**, with an AI chat assistant. The pages are plain HTML, CSS and JS (three.js, GSAP and Lenis load from jsDelivr); a small Node server serves them and relays chat messages to Claude.

## Run it locally

```bash
cd health1st-site
npm install        # first time only
npm start
# open http://localhost:8765
```

Use `npm start`, not `python3 -m http.server`: the chat needs the Node server.

## AI chat assistant

The chat bubble (bottom right) answers questions about Health1st using Claude Sonnet 5.5 and points visitors to the demo form.

- **API key:** open `.env` and paste your Anthropic key after `ANTHROPIC_API_KEY=`, then restart. The key stays on the server and is never sent to the browser. `.env` is ignored by git; don't share it.
- **Test without cost:** set `MOCK=1` in `.env` for canned replies with no API calls.
- **What it knows and how it behaves:** `chat/knowledge.mjs`. `FACTS` is the product information; the rules above it keep it off prices, outcome claims and medical advice. Restart after editing.
- **Limits:** 20 messages per visitor per 10 minutes and 500 per day (override with `RATE_LIMIT` and `DAILY_CAP` in `.env`), 1,000 characters per message.
- **Cost:** each message is billed to your Anthropic account. Set a monthly spend limit in the Anthropic console.

## Lead finder (internal demo)

`http://localhost:8765/leads` finds public LinkedIn profiles in Pakistan and the UAE that match roles you pick (Medical, Clinicians, Cardiologists...) and/or keywords you type, up to 50 per search. It's open to anyone who has the link (no password), isn't linked from the site's menu, and is hidden from search engines.
- **How it works:** Claude (Opus 5.5) runs web searches restricted to linkedin.com and reports the matches (`leads/agent.mjs`). The server keeps only profiles whose link actually appeared in the search results, in the countries you chose. There's no LinkedIn login, so no LinkedIn account is at risk.
- **What you get:** name, headline, location and profile link, as shown in public search listings. Not full profiles, and not every person on LinkedIn is indexed.
- **Filter and export:** type in "Filter these results" to narrow the table; "Export CSV" downloads what's shown.
- **Cost:** each search is billed to your Anthropic account (web searches are $10 per 1,000, plus tokens). Expect roughly $0.10–0.50 per search depending on the limit. Limited to `LEADS_RATE_LIMIT` searches per visitor per hour (default 10) and `LEADS_DAILY_CAP` searches per day in total (default 50), so a public page can't run up a large bill.
- **Test without cost:** with `MOCK=1` it returns made-up example profiles.
- **Personal data:** these are real people. Use the results for genuine professional outreach, keep only what you need, and check the privacy rules where you operate (Pakistan's and the UAE's data protection laws, GDPR if you touch EU data).

## Book a demo

The booking page is `book.html` (`/book`). Every "Book a demo" button on the site, and the one in the chat, opens it. Visitors fill in name, work email, organisation, country, role, a preferred date (from tomorrow) and their timezone (a searchable list), plus an optional note. It's free with no monthly limit: no third-party form service is involved.

- **On Namecheap:** `api/book.php` checks the request, saves it to `data/bookings.csv` and emails it to you through a cPanel email account. If the email fails, the booking is still saved and the error is shown at the top of the bookings list.
- **Bookings list:** `thehealth1st.com/bookings` (password protected) shows every request, newest first, with a filter and a "Download CSV" button.
- **Locally (`npm start`):** the Node server answers the same address, saves to `data/bookings.csv` and prints "Booking saved" in the terminal. It doesn't send email, and `/bookings` only works on Namecheap, because it needs PHP.
- **Spam protection:** a hidden honeypot field, a minimum time on the page, and 5 requests per visitor per hour.
- **Personal data:** `data/` holds visitors' names and emails. It's blocked from the web, so download it only through `/bookings`, and delete old rows you no longer need.

## Put it on Namecheap (Stellar Plus)

The site has two parts on Namecheap:

| Part | What | Where it goes |
|---|---|---|
| Website + booking | `index.html`, `book.html`, `leads.html`, `.htaccess`, `assets/`, `css/`, `js/`, `api/` | `public_html` (PHP runs the booking) |
| Chatbot + lead finder | `server.mjs`, `app.cjs`, `package.json`, `package-lock.json`, `chat/`, `leads/` | A Node.js app (cPanel → Setup Node.js App) at `thehealth1st.com/app` |

A longer step-by-step guide for a non-technical person was kept separately and is not included here. In short:

1. **Email:** cPanel → Email Accounts → create `bookings@thehealth1st.com`. Under "Connect Devices", note the **Outgoing Server** (e.g. `server123.web-hosting.com`, port 465).
2. **Booking settings:** copy `api/config.example.php` to `api/config.php` and fill it in with that server, the mailbox and its password, the inbox for requests (`notify_to`) and a password for `/bookings` (`admin_password`, 8+ characters).
3. **Website:** upload the website files into `public_html`. Don't upload `.env`, `node_modules` or `data`.
4. **Chatbot:** cPanel → Setup Node.js App → Create application with:
   - Node.js version 20 or newer
   - Application root `health1st-app`
   - Application URL `thehealth1st.com/app`
   - Application startup file `app.cjs`
   - Environment variable `ANTHROPIC_API_KEY`

   Upload the chatbot files into `health1st-app`, click "Run NPM Install", then "Restart".
5. **Test:** send a booking at `/book` (an email arrives, and it appears on `/bookings`), then ask the chat bubble a question.

`.htaccess` blocks visitors from opening `data/`, `api/config.php`, `api/lib/`, `.env`, `server.mjs`, `chat/` and `leads/`.

**How the chat finds its server:** `APP_PATH` in `js/config.js` (`/app`) must match the Application URL path in cPanel. The local server answers on `/app` too, so the same files work on both. If you choose a different path in cPanel, change `APP_PATH` to match, and set an environment variable `APP_PATH` with the same value on the Node.js app.

## Files

- `index.html`: all page content (copy, sections, FAQ)
- `css/style.css`: colors and fonts (tokens at the top), layout, animations
- `js/scene.js`: the 3D particle world (heart → brain → network → orbital target)
- `js/main.js`: cursor, scroll reveals, scene switching, tabs, risk dial
- `book.html`, `js/book.js`: the Book a demo page and its form
- `api/book.php`, `api/bookings.php`, `api/common.php`: booking handler and bookings list for Namecheap (PHP); `api/config.example.php` is the settings template; `api/lib/PHPMailer/` sends the emails
- `.htaccess`: short addresses and blocked private files on Namecheap
- `data/`: saved bookings (created automatically, never public)
- `js/chat.js`, `css/chat.css`: the chat window
- `server.mjs`: serves the site locally, the `/api/chat` endpoint, and a local version of the booking handler
- `app.cjs`: start file for Namecheap's Node.js app (it loads `server.mjs`)
- `chat/knowledge.mjs`: the assistant's knowledge and rules
- `leads.html`, `js/leads.js`, `css/leads.css`, `leads/agent.mjs`: the lead finder page and its agent
- `assets/`: logo and favicon

## Content notes

- Statistics in "The problem" section cite WHO, the World Stroke Organization and INTERSTROKE (sources are in the footer).
- The risk dial is clearly labelled as an illustrative example.
- The partner's "up to 20% reduction in 5 years" claim was deliberately left out. Only add it if the partner gives you published evidence for it.
- The testimonial quotes are real feedback about the underlying platform. Swap in your own customers' quotes once you have them.
- Confirm your white-label rights with the partner in writing before launch.
