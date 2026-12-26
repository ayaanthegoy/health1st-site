// Lead finder agent: Claude searches the web for public LinkedIn profiles and reports the matches.
// Every profile it reports is checked against the URLs the search actually returned.
const MODEL = 'claude-opus-5-5';
export const MAX_PROFILES = 50;
export const COUNTRIES = ['Pakistan', 'United Arab Emirates'];
const CITIES = {
  Pakistan: ['Karachi', 'Lahore', 'Islamabad', 'Rawalpindi', 'Faisalabad', 'Peshawar', 'Multan'],
  'United Arab Emirates': ['Dubai', 'Abu Dhabi', 'Sharjah', 'Ajman', 'Al Ain'],
};
const MAX_ROUNDS = 6; // pause_turn resumes allowed per search

const SYSTEM_PROMPT = `You find public LinkedIn profiles of people who match a description, for a healthcare company's sales team.

How to search:
- Use web_search with queries like: site:linkedin.com/in "cardiologist" "Karachi". Vary the role words and rotate through cities to find more distinct people.
- Only individual profiles (linkedin.com/in/...). Skip company pages, posts, jobs and directories.

Who to include:
- The person's headline or snippet matches the description.
- The result places them in one of the allowed countries: a location line (e.g. "Lahore, Punjab, Pakistan"), a city in that country, or a workplace clearly in that country (e.g. "Jinnah Hospital, Lahore"). Leave out anyone shown in a different country, or with no sign of where they are.
- For the location field, write what the result shows; if it only shows a city or workplace, write the city and country (e.g. "Lahore, Pakistan").

Rules:
- Use only what the search results show. Never guess or construct a URL, name, headline or location.
- Copy each profile URL exactly as it appears in the results.
- Each search returns about 10 results; use every matching person from a search before running the next one, and never repeat a query.
- Stop searching once you have the requested number of profiles or the searches run out.
- Finish by calling report_profiles exactly once with everything you found, even if the list is short or empty.`;

const REPORT_TOOL = {
  name: 'report_profiles',
  description: 'Report the matching LinkedIn profiles found in the search results. Call once, at the end.',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['profiles'],
    properties: {
      profiles: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'headline', 'location', 'country', 'url', 'matched_terms'],
          properties: {
            name: { type: 'string', description: 'Full name as shown in the result' },
            headline: { type: 'string', description: 'LinkedIn headline or job title from the result' },
            location: { type: 'string', description: 'Location as shown in the result, e.g. "Lahore, Punjab, Pakistan"' },
            country: { type: 'string', enum: COUNTRIES },
            url: { type: 'string', description: 'The linkedin.com/in/... URL exactly as it appeared in the results' },
            matched_terms: { type: 'array', items: { type: 'string' }, description: 'Which of the requested roles or keywords this person matches' },
          },
        },
      },
    },
  },
};

/* ---------- Validation ---------- */

// "https://pk.linkedin.com/in/Dr-Ali-123/?trk=x" -> "dr-ali-123"
function profileSlug(url) {
  const m = /^(?:https?:\/\/)?(?:[a-z]{2,3}\.|www\.)?linkedin\.com\/in\/([^/?#\s]+)/i.exec(String(url).trim());
  if (!m) return '';
  try { return decodeURIComponent(m[1]).toLowerCase(); } catch { return m[1].toLowerCase(); }
}

// Profile slugs that appear anywhere in what the search tool returned (not in Claude's own text or queries).
function collectSearchedSlugs(blocks, into) {
  const walk = (value) => {
    if (typeof value === 'string') {
      for (const m of value.matchAll(/linkedin\.com\/in\/[^/?#\s"'<>)\]]+/gi)) {
        const slug = profileSlug(m[0]);
        if (slug) into.add(slug);
      }
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  for (const block of blocks) {
    if (['text', 'thinking', 'redacted_thinking', 'tool_use', 'server_tool_use'].includes(block.type)) continue;
    walk(block);
  }
}

const clip = (s, n) => Array.from(String(s ?? '').replace(/\s+/g, ' ').trim()).slice(0, n).join('');

function cleanProfiles(raw, searchedSlugs, countries, limit) {
  const seen = new Set();
  const out = [];
  for (const p of Array.isArray(raw) ? raw : []) {
    const slug = profileSlug(p && p.url);
    if (!slug || seen.has(slug) || !searchedSlugs.has(slug)) continue;
    if (!countries.includes(p.country)) continue;
    const name = clip(p.name, 120);
    if (!name) continue;
    seen.add(slug);
    out.push({
      name,
      headline: clip(p.headline, 300),
      location: clip(p.location, 120),
      country: p.country,
      url: `https://www.linkedin.com/in/${encodeURIComponent(slug)}`,
      matched_terms: (Array.isArray(p.matched_terms) ? p.matched_terms : []).map((t) => clip(t, 60)).filter(Boolean).slice(0, 8),
    });
    if (out.length >= limit) break;
  }
  return out;
}

/* ---------- The agent ---------- */

function buildRequest({ roles, keywords, countries, limit }) {
  const lines = [
    `Find up to ${limit} LinkedIn profiles.`,
    roles.length ? `Roles: ${roles.join(', ')}` : '',
    keywords ? `Keywords to match: ${keywords}` : '',
    `Allowed countries: ${countries.join(' and ')}`,
    `Cities to rotate through: ${countries.map((c) => CITIES[c].join(', ')).join('; ')}`,
  ];
  return lines.filter(Boolean).join('\n');
}

export async function findProfiles(query, client, signal) {
  const limit = Math.min(Math.max(1, query.limit | 0), MAX_PROFILES);
  const countries = query.countries;
  const messages = [{ role: 'user', content: buildRequest({ ...query, limit }) }];
  const searchedSlugs = new Set();
  let searches = 0;

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      output_config: { effort: 'medium' },
      // If a safety classifier declines the request, the API retries it on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM_PROMPT,
      tools: [
        // The basic search tool puts results straight into Claude's context. The dynamic-filtering
        // version (web_search_20260209) spent its searches on filter code and returned nothing here.
        { type: 'web_search_20250305', name: 'web_search', allowed_domains: ['linkedin.com'], max_uses: Math.min(20, 3 + Math.ceil(limit / 3)) },
        REPORT_TOOL,
      ],
      tool_choice: { type: 'auto' },
      messages,
    }, { timeout: 180_000, signal });

    collectSearchedSlugs(response.content, searchedSlugs);
    searches += response.content.filter((b) => b.type === 'server_tool_use' && b.name === 'web_search').length;

    const report = response.content.find((b) => b.type === 'tool_use' && b.name === 'report_profiles');
    if (report) {
      return { profiles: cleanProfiles(report.input && report.input.profiles, searchedSlugs, countries, limit), searches };
    }
    if (response.stop_reason === 'refusal') throw new Error('the request was declined');
    if (response.stop_reason === 'max_tokens') throw new Error('the reply ran out of room');

    messages.push({ role: 'assistant', content: response.content });
    // pause_turn: resend as-is and the server resumes. Ended without reporting: ask once more.
    if (response.stop_reason !== 'pause_turn') {
      messages.push({ role: 'user', content: 'Now call report_profiles with the profiles you found.' });
    }
  }
  throw new Error('the search did not finish');
}

// Fake results for testing the page without API calls (MOCK=1).
export function mockProfiles({ countries, limit }) {
  const base = [
    ['Dr Example Khan', 'Consultant Cardiologist at Example Hospital', 'Karachi, Sindh, Pakistan', 'Pakistan'],
    ['Example Fatima', 'Clinical Nurse Specialist', 'Lahore, Punjab, Pakistan', 'Pakistan'],
    ['Dr Example Raza', 'Neurologist | Stroke care', 'Islamabad, Pakistan', 'Pakistan'],
    ['Dr Example Al Mansoori', 'Family Medicine Physician', 'Dubai, United Arab Emirates', 'United Arab Emirates'],
    ['Example Thomas', 'Hospital Operations Director', 'Abu Dhabi, United Arab Emirates', 'United Arab Emirates'],
    ['Dr Example Nair', 'Endocrinologist, diabetes and metabolism', 'Sharjah, United Arab Emirates', 'United Arab Emirates'],
  ];
  const profiles = base
    .filter(([, , , country]) => countries.includes(country))
    .slice(0, limit)
    .map(([name, headline, location, country], i) => ({
      name, headline, location, country,
      url: `https://www.linkedin.com/in/example-profile-${i + 1}`,
      matched_terms: ['example'],
    }));
  return { profiles, searches: 0 };
}
