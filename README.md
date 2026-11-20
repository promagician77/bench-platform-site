# Deduction benchmarking platform: static demo

Deploy this folder to Vercel as it is: no build step (`vercel.json` sets the framework and build command to none, adds security headers and keeps the site out of search engines). Open `index.html` for the overview, or `app.html` for the app.

Everything runs in the browser: the demo database is created in a web worker with sql.js and kept in this browser's IndexedDB. Nothing typed into the demo is sent anywhere. **Reset demo data** in the top bar starts over. All companies and figures are invented.

Demo accounts (password `Benchmark-demo-2026`), one click each on the sign-in page: company lead, contributor, association admin, read-only analyst.

## Measured

Run on 2026-11-20 with Node 22.23.4, headless Chromium (Playwright core 1.65.1) and LibreOffice 24.2.7.2. Raw results are in `results/`.

| Check | Result |
|---|---|
| Automated tests (`tests/`) | 21 passed, 0 failed: unit tests, plus a real server started on a fresh database and checked over HTTP |
| Safeguards deliberately broken (`tools/mutate.mjs`) | 13 of 13 caught. The first run caught 12 of 13; the missed one (minimum group size off by one) led to a new boundary test |
| Browser walk-through of the whole cycle in the static demo (`tools/measure.mjs`) | 13 of 13 steps passed, with no console errors under the same security headers as `vercel.json` |
| Same checks against the Node server (`tools/server_smoke.mjs`) | 6 of 6 passed: form sign-in, cookie flags, dashboard, autosave, PDF |
| Role-by-endpoint access checks | 105 of 105 as specified (21 endpoints x 4 roles and signed out) |
| Cross-company access | A member asking for another company's data gets only its own |
| Answers readable in the database file | 0 of 195 known answers found in the SQLite file and its write-ahead log |
| Encrypted answer copied onto another company's row | Refused with an integrity error |
| Exact company figures another member could work out (4 years, 320 published cells) | 20 with no rules; 20 with a minimum group size of 5 alone (by subtraction); 0 with complementary hiding |
| Statistics against LibreOffice Calc (1,000 random datasets) | 6,000 of 6,000 AVERAGE, MEDIAN and PERCENTILE.INC values match; largest relative difference 4.6e-15 |
| Percentile rank of a member's own value against LibreOffice | 302 identical, 193 differ only in the last digit, 0 other. Excel truncates to 3 decimals (Microsoft documents 0.555); LibreOffice rounds to 3 significant digits. The code follows Microsoft's documented examples, which are unit tests |
| Staff Excel export recalculated in LibreOffice | 220 live formulas, 0 differences from the values the app wrote |
| Calculation workbook (document 07) recalculated in LibreOffice | 10 of 10 checks true |
| Other companies' names in a member's PDF and Excel report | 0 of 41 |
| Member PDF report | 4 pages, Barlow embedded |
| Accessibility (axe-core, WCAG 2.1 A and AA) | 0 violations across 15 screens |
| Narrow screens (390 px) | 0 of 15 screens overflow horizontally |
| Keyboard | Sign-in by keyboard only: works; visible focus outline |
| First visit to the demo, including building and seeding its database in the browser | 1.5 s; a reload takes 299 ms |
| Autosave, from the last keystroke to "saved" | 631 ms, of which 600 ms is the deliberate typing pause |
| Benchmarks request on the server, in process | median 2.47 ms, 95th percentile 7.74 ms (no network) |
| Publishing one year on the server | 145 ms |

## Not measured

- The association's own survey, workbooks and PowerPoint. All demo data is invented, and the import and reconciliation step has not been run on real files.
- Excel itself. Formulas were recalculated in LibreOffice. Percentile rank follows Microsoft's documented examples, but its behaviour when a value falls just above a tied value was not checked in Excel (the platform never needs that case: it only ranks a member's own value).
- Azure. The production setup (App Service, Azure SQL, Key Vault) is designed and costed, not deployed. The demo uses SQLite (in the browser, and in Node for the server version).
- Load: many people filling in the survey at once.
- An outside security review or penetration test.
- Screen readers other than the automated axe-core scan.
- Email invitations and password resets; in the demo, admins see a temporary password.
