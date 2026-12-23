# NexusJournal instructions for Codex

Read and follow `.github/copilot-instructions.md` before repository work. Its
ES-module conventions, model-layer invariants, manuscript workflows, validation,
documentation and release rules apply to Codex as well.

Do not reproduce credentials embedded in historical guidance; obtain runtime
configuration through the application's configured environment. Map unavailable
Copilot tools to available Codex equivalents. User instructions, including
read-only and environment limits, take precedence. Instruction-only maintenance
does not require an application deployment.

## NO SURPRISE CHARGES (owner rule)

NO SURPRISE CHARGES. Never add a service, API, package or hosting that costs money, or is free only up to a limit or for a trial. Prefer open-source code we can copy and run on our own server, with a licence that allows commercial use. The only approved paid items are: AI APIs for user chat, each with a spending limit; HitPay's fee per sale; and the existing server and domains. Anything else: STOP, show the owner the cost and a free alternative, and wait for written approval. List every new dependency and its cost in each report.

- AI runs only when a person asks: no scheduled or background AI calls.
- No GitHub Actions workflows or scheduled runs (they bill after a free allowance). Run checks and builds locally.
- `scripts/check-approved.mjs` (part of the tests) fails when a package or outside web address is not on `approved-services.json`. Add an entry only with what it is and its cost, and only after the owner approves anything that can cost money.
