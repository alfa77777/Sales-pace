# Sales Pace

Sales tracking and payroll dashboard for the Englify sales team. Sellers log daily sales; the app shows the team's pace against the monthly plan, the reward milestones, each seller's forecast, and their pay for the month. English and Uzbek.

## What it does

- **Team dashboard** — plan progress, daily pace needed, leaderboard, latest sales, last week's winner, this week's race; admins also get the Action Center and "no sale in 3+ days".
- **Sellers land on their own page** — after login sellers and team leaders open *My sales & pay*, with a switch to the team dashboard.
- **Goal calculator** — from the seller's last 6 working days (leads taken, call time) and the month's RNP conversion (sales ÷ leads taken): leads and call time needed per day for each pay tier and 100% of plan.
- **Weekly report** (admin) — any week's totals with change vs the week before, team standings with trend lines, top sellers, sellers with 2:30+ call time on 6 of 7 days.
- **Hover details** — every chart, bar and trend line shows its exact numbers on hover (tap on phones).
- **Appearance** — Settings → Appearance: main colour (8 presets or any colour), panel style (outline, solid, glass), spacing (comfortable, compact), dark / light; saved per device.
- **Team reward milestones** — 25% of plan by day 10, 55% by day 20, 80% by month end.
- **Team plan from selected sellers** — the team plan can be a typed number or the sum of the ticked sellers' plans; unticked sellers' sales show separately as "+ extra".
- **Seller workspaces** — personal pace, forecast, daily target for each commission tier, and pay card.
- **Payroll** — category-based commission tiers (C · Demo class, Other · G/O/A/B), fixed pay, team-leader bonus, mid-month hire proration.
- **Call time & daily standards** — calendar view and compliance tracking.
- **Weekly rest day** — one rest weekday per seller; daily targets, pace and forecasts count working days only.
- **Multiple teams** — one admin, many teams; each team has its own plan, dashboard and leader bonus, with an "All teams" overview.
- **RNP report** — sellers by class with pace icons, daily / weekly table by product and payment method, leads and conversion, like the ERP RNP page.
- **Admin** — manage sellers, plans, bulk sales entry, and open any seller's workspace; deactivate sellers who leave (history and last-month pay kept) or reactivate them.
- **Team leaders** — a seller marked as leader also sees and manages their own team (sales, leads, call time, RNP, compliance, salaries); plans, pay rules and sellers stay admin-only.
- **Sync from RNP** — a bookmark copies one month of the ERP RNP; paste it in Settings to preview and apply the differences (sellers, teams, sales, leads, calls, call time and the ERP's month totals) in one step.
- **Logins** — per-seller accounts with signed 7-day session tokens.

## Structure

| Path | Purpose |
|---|---|
| `site/` | Static website (HTML/CSS/JS, no build step). Host on Netlify or any static host. |
| `site/index.html` | Entry point. Has a placeholder for the Apps Script `/exec` URL. |
| `site/app.js` | UI and routing |
| `site/pace-lib.js` | Pace, forecast and pay calculations |
| `site/i18n.js` | English / Uzbek strings |
| `site/pace-ui.css` | Base styles (dark and light themes) |
| `site/theme.css` | E3 look on top of the base styles: wide 12-column pages, panels, goal calculator, hover details |
| `site/look.js` | Appearance settings (colour, panel style, spacing), applied before the app draws |
| `site/tips.js` | Hover details for charts, bars and numbers |
| `Code.gs` | Google Apps Script backend. The Google Sheet is the database. |
| `SETUP.md` | Step-by-step setup and troubleshooting |
| `netlify.toml` | Netlify build settings |
| `scripts/netlify-build.js` | Build step: injects the `/exec` URL and refreshes asset versions |

## Deploy (Netlify, automatic)

Every push to `main` deploys the site. The `/exec` URL lives in Netlify, not in git.

1. Paste `Code.gs` into the sheet's Apps Script project.
2. Deploy as a Web App (**Execute as: Me**, **Who has access: Anyone**). Copy the `/exec` URL.
3. In Netlify: **Add new project → Import an existing project → GitHub → Sales-pace**. The build settings come from `netlify.toml`.
4. Add an environment variable: **Site configuration → Environment variables → Add a variable**
   - Key: `SALES_PACE_SCRIPT_URL`
   - Value: your `/exec` URL
5. Trigger a deploy: **Deploys → Trigger deploy → Deploy site**.

The build fails on purpose if `SALES_PACE_SCRIPT_URL` is missing or malformed, so a broken site never goes live.

**Manual deploy (no Git):** replace `PASTE_YOUR_APPS_SCRIPT_WEB_APP_URL_HERE` in `site/index.html` with your URL, then drag the `site/` folder onto Netlify.

After any `Code.gs` edit, redeploy with **Deploy → Manage deployments → ✏️ → New version → Deploy**. Saving alone does not update the live URL.

Full guide: [SETUP.md](SETUP.md).
