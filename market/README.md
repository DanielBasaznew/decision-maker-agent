# Simulated market

**Status: convention only. No market data exists yet.** It is built in Step 17 from the interim world in [simhours/](../simhours/).

- `market/prospects/<team-id>.json`: at least 30 invented prospect teams, with needs, budgets, objections and hidden facts.
- `market/owner-script.json`: scripted owner decisions and mid-cycle changes.
- `market/cycle.json`: the compressed four-week timeline, random seed and planned service failures.
- All companies and people are invented. Use reserved addresses such as `name@company.example`. No real personal data.
- Hidden facts are test data. They must never reach an agent's context except through a prospect's reply.
