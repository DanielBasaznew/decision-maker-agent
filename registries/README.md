# Business registries

These JSON files are the source of truth for the owner, the products and the agents. Code reads them only through [`loadRegistry()`](../src/registry/load.ts), which refuses the whole configuration if anything is wrong. [OFFER.md](../OFFER.md) and [RULES.md](../RULES.md) are generated from them.

| File | Holds |
| --- | --- |
| `owner.json` | Goal, targets, what only the owner may approve, and every numeric limit |
| `rules.json` | The numbered rules, their scope and their outcomes. Numbers appear as `{limits.…}` and come from `owner.json`. |
| `products/<id>.json` | Offer, price, capabilities with evidence, limitations, capacity and delivery channel |
| `agents/<id>.json` | Role, instructions, tools, budgets, context recipe and memory access |
| `catalog.json` | The names other records may use: tools, conditions, context sources, triggers, channels, evaluations. `planned` means nothing runs yet, and `step` says when it is built. |
| `models.json` | The model provider, our request limits, each model with its price and fallbacks, and the owner's approval of this access. Never a key. |
| `discovery_strategy.json` | How to find out whether a team fits: the facts to ask for, and which fact shows each criterion of a product. A criterion is quoted word for word, so changing one in a product record needs a change here too. |
| `messages.json` | The templates of messages nobody asked for, the phrases agents may use as `{{SAY-…}}`, and the owner's approval. Without it each new wording waits for the owner. |
| `versions.json` | The SHA-256 of every released version. Written by `npm run registry:update`, never by hand. |

## Make a change

1. Edit the record. Raise its `version` and add a `lineage` entry with the date and the reason.
2. Run `npm run registry:update`. It validates everything, records the version and rewrites the two documents.
3. Run `npm run registry:check`, review the diff and commit all of it together.

A price change raises `version` only. If the capabilities change, raise `capability_version` too. Claims checked for the old one are then withheld until they are verified again.

To try something without touching the approved records, copy this folder and set `DMA_REGISTRY_DIR` to the copy.

## What the owner can change, and what is fixed

| | Where | Examples |
| --- | --- | --- |
| Ordinary business rules | These records, no code | Prices, contact limits and what happens when they are reached, discount authority, capacity, budgets, rule wording, new rules, stricter outcomes |
| Safety limits | [validate.ts](../src/registry/validate.ts), so no record can lift them | Never contact someone who opted out, never claim without evidence, never leave the sandbox. Prices, extra discounts, new templates and pilot orders at least wait for the owner. |

The code holds only the loosest outcome allowed for each safety limit. The outcome in force always comes from `rules.json`.

## What is refused

- A missing, renamed or unknown field, an unknown schema version, or a repeated JSON key. Nothing falls back to a default.
- Duplicate identities, two versions of one record, and references to names that do not exist.
- A capability without evidence, a price that is not positive or not approved by the owner, and a discount above the owner's limit.
- A mandatory policy that is missing, loosened or limited to one product. The list is in [validate.ts](../src/registry/validate.ts).
- Changed content under an old version number.

## Evidence

`npm run registry:evidence` reads each cited file from Git at its commit and compares the hash. It needs the Week 2 repository at the path in `catalog.json`, so it is separate from `npm run check`. If a file no longer matches, set the claim's `status` to `needs_reverification`.

**Limits.** Valid configuration does not prove that a rule is enforced when an agent acts. That is the job of [the policy gate](../src/policy/README.md), which refuses to start if it cannot recognise a condition of a rule. A hash proves that the cited file is unchanged, not that it supports the claim: a person has to read it.
