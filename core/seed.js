// Demo data: an annual deduction benchmarking survey, 42 fictional member companies,
// five survey years. Every figure here is invented.
import { SCHEMA } from './db.js';
import { hashPassword } from './crypto.js';

export const DEMO_PASSWORD = 'Benchmark-demo-2026';
export const DEMO_USERS = [
  { email: 'dana@association.example', name: 'Dana Whitfield', role: 'admin' },
  { email: 'omar@association.example', name: 'Omar Haddad', role: 'analyst' },
  { email: 'priya@harborline.example', name: 'Priya Raman', role: 'company_lead', company: 'Harborline Foods' },
  { email: 'sam@harborline.example', name: 'Sam Ortega', role: 'company_contributor', company: 'Harborline Foods' },
];

const INDUSTRIES = ['Food & Beverage', 'Household & Personal Care', 'Health & Wellness', 'Pet Products'];
export const COMPANIES = {
  'Food & Beverage': ['Harborline Foods', 'Meadowgate Beverages', 'Northpine Snacks', 'Silver Orchard Foods', 'Clearwater Pantry', 'Kestrel Kitchen', 'Pinecrest Dairy', 'Redbarn Provisions', 'Saltmarsh Seafood', 'Tallgrass Organics', 'Cedar Hollow Bakery', 'Driftwood Beverage', 'Granite Peak Foods', 'Ironwood Pantry', 'Juniper Lane Snacks', 'Millbrook Farms', 'Quarry Hill Foods', 'Riverbend Bottling', 'Upland Grains', 'Willowmere Foods', 'Amberfield Coffee', 'Birchwood Sauces', 'Coral Bay Snacks'],
  'Household & Personal Care': ['Bluefern Home', 'Stonebridge Personal Care', 'Marigold Household', 'Larkspur Home Care', 'Violet Ridge Beauty', 'Zephyr Cleaning', 'Brightwell Brands', 'Hollis & Rowe', 'Copperleaf Brands'],
  'Health & Wellness': ['Ashgrove Wellness', 'Evenstar Health', 'Oakmere Vitamins', 'Yarrow Supplements', 'Foxglove Naturals', 'Sable Point Brands', 'Thistle & Co.'],
  'Pet Products': ['Wrenfield Pet Co.', 'Pebble Creek Pet', 'Dunmore Pet Supplies'],
};

const METRICS = [
  // key, label, unit, direction, formula, benchmark, section
  ['gross_sales', 'Gross sales', 'currency', 'neutral', null, 0, 'Company profile'],
  ['industry', 'Primary industry', 'choice', 'neutral', null, 0, 'Company profile'],
  ['channel_primary', 'Largest sales channel', 'choice', 'neutral', null, 0, 'Company profile'],
  ['customers_count', 'Active customer accounts', 'count', 'neutral', null, 0, 'Company profile'],
  ['team_model', 'How deduction work is organized', 'choice', 'neutral', null, 0, 'Company profile'],
  ['total_deductions_usd', 'Total deductions', 'currency', 'neutral', null, 0, 'Volume'],
  ['deduction_count', 'Number of deductions', 'count', 'neutral', null, 0, 'Volume'],
  ['trade_pct', 'Trade promotion share of deduction dollars', 'percent', 'neutral', null, 1, 'Volume'],
  ['non_trade_pct', 'Non-trade share of deduction dollars', 'percent', 'neutral', null, 0, 'Volume'],
  ['avg_days_to_resolve', 'Average days to resolve', 'days', 'lower', null, 1, 'Resolution'],
  ['resolved_30d_pct', 'Resolved within 30 days', 'percent', 'higher', null, 1, 'Resolution'],
  ['invalid_pct', 'Deduction dollars found invalid', 'percent', 'neutral', null, 1, 'Resolution'],
  ['recovered_usd', 'Recovered from invalid deductions', 'currency', 'neutral', null, 0, 'Resolution'],
  ['writeoff_usd', 'Written off', 'currency', 'neutral', null, 0, 'Resolution'],
  ['ftes', 'Deduction team FTEs', 'number', 'neutral', null, 0, 'Productivity and cost'],
  ['dept_cost_usd', 'Annual deduction team cost', 'currency', 'neutral', null, 0, 'Productivity and cost'],
  ['automation_level', 'Level of automation', 'choice', 'neutral', null, 0, 'Productivity and cost'],
  ['comments', 'Comments', 'text', 'neutral', null, 0, ''],
  ['deductions_pct_sales', 'Deductions as % of gross sales', 'percent', 'lower', 'total_deductions_usd / gross_sales * 100', 1, 'Volume'],
  ['avg_deduction_usd', 'Average deduction value', 'currency', 'neutral', 'total_deductions_usd / deduction_count', 1, 'Volume'],
  ['recovery_rate_pct', 'Recovery rate on invalid deductions', 'percent', 'higher', 'recovered_usd / (total_deductions_usd * invalid_pct / 100) * 100', 1, 'Resolution'],
  ['writeoff_pct', 'Write-offs as % of deductions', 'percent', 'lower', 'writeoff_usd / total_deductions_usd * 100', 1, 'Resolution'],
  ['deductions_per_fte', 'Deductions handled per FTE', 'ratio', 'higher', 'deduction_count / ftes', 1, 'Productivity and cost'],
  ['cost_per_deduction', 'Cost to process one deduction', 'currency', 'lower', 'dept_cost_usd / deduction_count', 1, 'Productivity and cost'],
];

const DESCRIPTIONS = {
  deductions_pct_sales: 'Total deductions divided by gross sales.',
  avg_deduction_usd: 'Total deduction dollars divided by the number of deductions.',
  recovery_rate_pct: 'Dollars recovered as a share of the dollars found invalid.',
  writeoff_pct: 'Dollars written off as a share of total deductions.',
  deductions_per_fte: 'Number of deductions divided by deduction team FTEs.',
  cost_per_deduction: 'Annual team cost divided by the number of deductions.',
};

function sectionsFor(year) {
  const daysLabel = year <= 2023 ? 'Average days from deduction to resolution' : 'Average days to resolve a deduction';
  const s = [
    ['Company profile', 'About your company for the fiscal year being reported.', [
      ['gross_sales', 'Gross sales for the fiscal year', 'currency', { min: 0 }],
      ['industry', 'Primary industry', 'dropdown', { options: INDUSTRIES }],
      ['channel_primary', 'Largest sales channel', 'dropdown', { options: ['Grocery', 'Mass & Club', 'Drug & Pharmacy', 'E-commerce', 'Foodservice'] }],
      ['customers_count', 'Number of active customer accounts', 'number', { min: 1 }],
      ['team_model', 'How is deduction work organized?', 'dropdown', { options: ['Centralized in-house', 'Decentralized', 'Outsourced', 'Hybrid'] }],
    ]],
    ['Deduction volume', 'All customer deductions taken during the fiscal year.', [
      ['total_deductions_usd', 'Total deductions taken by customers', 'currency', { min: 0 }],
      ['deduction_count', 'Number of deductions received', 'number', { min: 0 }],
      ['trade_pct', 'Share of deduction dollars that were trade promotion', 'percent', { min: 0, max: 100, decimals: 1 }],
      ['non_trade_pct', 'Share that were non-trade (shortages, pricing, compliance, other)', 'percent', { min: 0, max: 100, decimals: 1 }],
    ]],
    ['Resolution', 'How deductions were worked and closed.', [
      ['avg_days_to_resolve', daysLabel, 'number', { min: 0, max: 365, decimals: 1, help: 'From the day the deduction was taken to the day it was cleared.' }],
      ['resolved_30d_pct', 'Deductions resolved within 30 days', 'percent', { min: 0, max: 100, decimals: 1 }],
      ['invalid_pct', 'Deduction dollars found invalid', 'percent', { min: 0, max: 100, decimals: 1 }],
      ['recovered_usd', 'Dollars recovered from invalid deductions', 'currency', { min: 0 }],
      ['writeoff_usd', 'Dollars written off', 'currency', { min: 0 }],
    ]],
    ['Staffing and cost', 'People and spend on deduction work.', [
      ['ftes', 'Full-time equivalent staff working deductions', 'number', { min: 0, max: 500, decimals: 1 }],
      ['dept_cost_usd', 'Annual cost of the deduction team (salaries, benefits, tools)', 'currency', { min: 0 }],
      ...(year >= 2026 ? [['automation_level', 'Level of automation in deduction processing', 'dropdown', { options: ['None', 'Some steps automated', 'Most steps automated'], required: 0 }]] : []),
      ['comments', 'Anything we should know about this year’s figures?', 'text', { required: 0 }],
    ]],
  ];
  return s;
}

const RULES = [
  ['trade_pct + non_trade_pct = 100', 'Trade and non-trade shares must add up to 100%.', 'error'],
  ['writeoff_usd <= total_deductions_usd', 'Write-offs cannot be more than total deductions.', 'error'],
  ['recovered_usd <= total_deductions_usd * invalid_pct / 100', 'Recovered dollars are more than the dollars found invalid. Please check both.', 'warning'],
  ['total_deductions_usd / gross_sales * 100 <= 25', 'Deductions are more than 25% of gross sales, which is unusual. Please check both figures.', 'warning'],
];

const SEGMENTS = [
  ['all', 'All participants', null, { all: true }],
  ['size_small', 'Gross sales under $250M', 'size', { metric: 'gross_sales', lt: 250e6 }],
  ['size_mid', 'Gross sales $250M to $1B', 'size', { metric: 'gross_sales', gte: 250e6, lt: 1e9 }],
  ['size_large', 'Gross sales over $1B', 'size', { metric: 'gross_sales', gte: 1e9 }],
  ...INDUSTRIES.map((x, i) => [`industry_${i + 1}`, x, 'industry', { metric: 'industry', equals: x }]),
];

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Values for one company and year, consistent with every survey rule.
function figures(c, t, r) {
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const sales = Math.round((c.sales * (1 + c.growth) ** t * (1 + 0.03 * gauss())) / 1000) * 1000;
  const pct = Math.max(1.5, 6.2 * Math.exp(0.28 * c.z + 0.06 * gauss()) * (1 - 0.012 * t));
  const total = Math.round((sales * pct) / 100);
  const avgDed = 1800 * (c.sales / 4e8) ** 0.25 * Math.exp(0.2 * gauss());
  const count = Math.max(50, Math.round(total / avgDed));
  const trade = Math.round(Math.min(92, Math.max(45, 68 + 9 * c.z2 + 2 * gauss())) * 10) / 10;
  const invalid = Math.round(Math.min(30, Math.max(4, 13 - 3 * c.e + 1.5 * gauss())) * 10) / 10;
  const recRate = Math.min(0.95, Math.max(0.2, 0.55 + 0.12 * c.e + 0.04 * t + 0.05 * gauss()));
  const perFte = Math.max(900, 4200 * Math.exp(0.22 * c.e) * (1 + 0.035 * t) * (1 + 0.05 * gauss()));
  const ftes = Math.max(1, Math.round((count / perFte) * 10) / 10);
  return {
    gross_sales: sales,
    industry: c.industry,
    channel_primary: c.channel,
    customers_count: Math.max(5, Math.round(c.customers * (1 + 0.02 * t))),
    team_model: c.team,
    total_deductions_usd: total,
    deduction_count: count,
    trade_pct: trade,
    non_trade_pct: Math.round((100 - trade) * 10) / 10,
    avg_days_to_resolve: Math.round(Math.max(8, 46 * Math.exp(-0.25 * c.e) * (1 - 0.045 * t) * (1 + 0.06 * gauss())) * 10) / 10,
    resolved_30d_pct: Math.round(Math.min(97, Math.max(15, 48 + 11 * c.e + 3 * t + 3 * gauss())) * 10) / 10,
    invalid_pct: invalid,
    recovered_usd: Math.round(total * (invalid / 100) * recRate),
    writeoff_usd: Math.round(total * Math.max(0.002, 0.016 - 0.004 * c.e + 0.002 * gauss())),
    ftes,
    dept_cost_usd: Math.round(ftes * 82000 * (1 + 0.03 * t) * (1 + 0.08 * gauss())),
    ...(t >= 4 ? { automation_level: c.e > 0.6 ? 'Most steps automated' : c.e > -0.4 ? 'Some steps automated' : 'None' } : {}),
  };
}

export async function seed(api, db, { password = DEMO_PASSWORD, years = [2022, 2023, 2024, 2025, 2026] } = {}) {
  const now = new Date().toISOString();
  db.exec(SCHEMA);
  for (const [key, label, unit, direction, formula, benchmark, section] of METRICS)
    db.run('INSERT INTO metrics (key, label, unit, direction, formula, benchmark, section, description) VALUES (?,?,?,?,?,?,?,?)', [key, label, unit, direction, formula, benchmark, section, DESCRIPTIONS[key] || '']);
  SEGMENTS.forEach(([key, label, partition, rule], i) => db.run('INSERT INTO segments (key, label, partition, rule, position) VALUES (?,?,?,?,?)', [key, label, partition, JSON.stringify(rule), i + 1]));

  const r = rng(20261120);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const companies = [];
  for (const [industry, names] of Object.entries(COMPANIES))
    for (const name of names) {
      const { id } = db.run('INSERT INTO companies (name, created_at) VALUES (?,?)', [name, now]);
      const big = r() < 0.11;
      companies.push({
        id, name, industry,
        sales: name === 'Harborline Foods' ? 3.1e8 : big ? 1.2e9 + 1.5e9 * r() : Math.exp(Math.log(2.6e8) + 0.75 * gauss()),
        growth: 0.04 + 0.03 * gauss(), z: gauss(), z2: gauss(), e: name === 'Harborline Foods' ? -0.35 : gauss(),
        customers: 60 + Math.round(900 * r()), channel: ['Grocery', 'Mass & Club', 'Drug & Pharmacy', 'E-commerce', 'Foodservice'][Math.floor(r() * 5)],
        team: ['Centralized in-house', 'Decentralized', 'Outsourced', 'Hybrid'][Math.floor(r() * 4)],
        joined: name === 'Harborline Foods' ? 0 : r() < 0.15 ? 1 + Math.floor(r() * 2) : 0,
      });
    }

  const hash = await hashPassword(password);
  const ids = {};
  for (const u of DEMO_USERS) {
    const c = u.company ? companies.find((x) => x.name === u.company).id : null;
    ids[u.email] = db.run('INSERT INTO users (email, name, role, company_id, password_hash, created_at) VALUES (?,?,?,?,?,?)', [u.email, u.name, u.role, c, hash, now]).id;
  }
  for (const c of companies) {
    if (c.name === 'Harborline Foods') continue;
    const slug = c.name.toLowerCase().replace(/[^a-z]+/g, '');
    db.run('INSERT INTO users (email, name, role, company_id, password_hash, created_at) VALUES (?,?,?,?,NULL,?)', [`finance@${slug}.example`, `${c.name} survey lead`, 'company_lead', c.id, now]);
  }
  const admin = { id: ids['dana@association.example'], role: 'admin', active: 1 };

  db.run("INSERT INTO settings (key, value) VALUES ('disclosure', ?)", [JSON.stringify({ minN: 5, outerMinN: 10, complementary: true })]);
  const current = years[years.length - 1];
  for (const [t, year] of years.entries()) {
    const { id: sid } = db.run('INSERT INTO surveys (year, title, status, created_at) VALUES (?,?,?,?)', [year, `${year} Deduction Benchmarking Survey`, year === current ? 'open' : 'closed', now]);
    sectionsFor(year).forEach(([title, intro, qs], si) => {
      const { id: secId } = db.run('INSERT INTO sections (survey_id, title, intro, position) VALUES (?,?,?,?)', [sid, title, intro, si + 1]);
      qs.forEach(([key, label, type, o], qi) =>
        db.run('INSERT INTO questions (survey_id, section_id, metric_key, label, help, type, required, min, max, decimals, options, position) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', [sid, secId, key, label, o.help || '', type, o.required === 0 ? 0 : 1, o.min ?? null, o.max ?? null, o.decimals || 0, o.options ? JSON.stringify(o.options) : null, qi + 1]));
    });
    RULES.forEach(([expr, message, severity], i) => db.run('INSERT INTO rules (survey_id, expr, message, severity, position) VALUES (?,?,?,?,?)', [sid, expr, message, severity, i + 1]));

    for (const c of companies) {
      if (t < c.joined) continue;
      const harbor = c.name === 'Harborline Foods';
      const lead = db.get("SELECT id FROM users WHERE company_id = ? AND role = 'company_lead' ORDER BY id LIMIT 1", [c.id]);
      const who = { id: lead.id, role: 'company_lead', active: 1 };
      if (year === current) {
        if (harbor) {
          const f = figures(c, t, r);
          const keep = ['gross_sales', 'industry', 'channel_primary', 'customers_count', 'team_model', 'total_deductions_usd', 'deduction_count', 'trade_pct', 'non_trade_pct', 'avg_days_to_resolve'];
          await api.writeValues(year, c.id, Object.fromEntries(keep.map((k) => [k, f[k]])), who);
          continue;
        }
        if (r() < 0.22 || c.name === 'Dunmore Pet Supplies') continue; // not started yet
      } else if (!harbor && r() < 0.1) continue; // skipped that year
      if (c.name === 'Dunmore Pet Supplies' && (year === 2023 || year === current)) continue; // leaves a two-company group in 2023
      const f = figures(c, t, r);
      if (year === current && r() < 0.15) {
        delete f.ftes;
        delete f.dept_cost_usd;
        await api.writeValues(year, c.id, f, who);
        continue; // still in progress
      }
      await api.writeValues(year, c.id, f, who);
      db.run("UPDATE responses SET status = 'submitted', submitted_at = ?, submitted_by = ?, progress = 1 WHERE survey_id = ? AND company_id = ?", [`${year}-0${3 + Math.floor(r() * 3)}-1${Math.floor(r() * 9)}T15:00:00.000Z`, lead.id, sid, c.id]);
    }
    if (year !== current) await api.publish(year, admin);
  }
  db.run('DELETE FROM audit_log');
  db.run('INSERT INTO audit_log (at, user_id, action, target, detail) VALUES (?,?,?,?,?)', [now, admin.id, 'demo.seed', 'database', 'Demo data created']);
  return { companies: companies.length };
}
