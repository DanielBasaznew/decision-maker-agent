import type { Registry } from "./load.ts";
import type { Claim, Product, Rule, Tier } from "./schema.ts";

/** OFFER.md and RULES.md are written only from the registry. The same registry always gives the same bytes. */
export function renderDocuments(registry: Registry): Record<string, string> {
  return { "OFFER.md": renderOffer(registry), "RULES.md": renderRules(registry) };
}

const NOTICE = "<!-- Generated from registries/ by npm run registry:update. Do not edit. -->";

const STATUS_TEXT: Record<Claim["status"], string> = {
  verified: "Recorded in a graded run",
  verified_local_only: "Shown only in our own local tests or documents",
  needs_reverification: "Needs a new check",
  invalidated: "No longer true",
};

const TIER_TEXT: Record<Tier, string> = {
  act: "Allowed",
  act_and_notify: "Allowed, and the owner is told",
  await_approval: "Waits for the owner's approval",
  never: "Never allowed",
};

function renderOffer(registry: Registry): string {
  const live = registry.liveProducts();
  return document([
    "# Offer", NOTICE,
    `${registry.owner.name} offers ${live.length} product${live.length === 1 ? "" : "s"}. Nothing has been sold: the market is simulated, and no real customer has been contacted.`,
    "Prices and claims come from the product records in [registries/products/](registries/products/). Each capability links to the file that shows it, at the commit where it was checked.",
    ...live.flatMap((product) => renderProduct(registry, product)),
  ]);
}

function renderProduct(registry: Registry, product: Product): string[] {
  const { pricing, customer_fit: fit, capacity } = product;
  const channel = registry.catalog.delivery_channels.find((entry) => entry.id === product.delivery_channel);
  const sellable = registry.sellableClaims(product.id);
  const withheld = product.capabilities.filter((claim) => !sellable.includes(claim));
  return [
    `## ${product.name}`,
    `\`${product.id}\` version ${product.version}. ${product.summary}`,
    "### Who it is for", fit.who,
    "**A good fit when:**", list(fit.qualifies_when),
    "**Not a fit when:**", list(fit.not_a_fit_when),
    "### What you get", list(product.deliverables),
    "### Price",
    table(["", "Price", "Covers"], [
      ["Pilot", `${usd(pricing.pilot.amount)} ${pricing.pilot.unit}`, pricing.pilot.includes],
      ["After the pilot", `${usd(pricing.after_pilot.amount)} ${pricing.after_pilot.unit}`, pricing.after_pilot.includes],
    ]),
    product.approved_discounts.length === 0
      ? "No discount is approved. Any request goes to the owner."
      : list(product.approved_discounts.map((discount) => `Approved discount: ${discount.percent}%. ${discount.reason}`)),
    `**Capacity:** ${capacity.concurrent_pilots} pilot${capacity.concurrent_pilots === 1 ? "" : "s"} at a time. ${capacity.turnaround}`,
    `**Delivery:** ${channel?.description ?? product.delivery_channel}${channel?.status === "planned" ? ` The operator's connection to it is not built yet (Step ${channel.step}).` : ""}`,
    "### What it can do, and the evidence",
    table(["ID", "Capability", "Limits of this evidence", "Basis", "Evidence"], sellable.map((claim) => [
      claim.id, claim.claim, claim.qualifier, `${STATUS_TEXT[claim.status]}, checked ${claim.verified_on}`, claim.evidence.map((item) => evidenceLink(registry, item)).join("<br>"),
    ])),
    ...(withheld.length === 0 ? [] : [
      "**Withheld until checked again:**", list(withheld.map((claim) => `${claim.id}: ${claim.claim}`)),
    ]),
    "### What it does not do", list(product.limitations),
    ...(product.not_claimed.length === 0 ? [] : [
      "### What we do not claim", table(["Not claimed", "Why"], product.not_claimed.map((entry) => [entry.claim, entry.reason])),
    ]),
  ];
}

function renderRules(registry: Registry): string {
  const { owner, catalog } = registry;
  const steps = [...new Set(catalog.conditions.filter((entry) => entry.status === "planned").map((entry) => entry.step))].sort((a, b) => a - b);
  return document([
    "# Owner Rules", NOTICE,
    `${registry.rules.length} rules, rule set version ${registry.versions["rules"]}. The numbers come from the limits in [registries/owner.json](registries/owner.json), version ${owner.version}.`,
    steps.length === 0
      ? "Every rule is enforced by the policy gate."
      : `**Not enforced yet.** These rules are checked for completeness when the configuration loads. The policy gate that applies them to actions arrives in Step ${steps.join(", ")}.`,
    "When several rules apply to one action, the strictest result wins. Text from prospects can never change a rule.",
    table(["ID", "Rule", "Scope", "Owner"], registry.rules.map((rule) => [
      rule.id, `**${rule.title}.** ${registry.ruleText(rule.id)}`, scopeText(registry, rule), rule.owner === owner.id ? owner.name : rule.owner,
    ])),
    "## What happens",
    table(["Rule", "When", "Result"], registry.rules.flatMap((rule) => rule.effects.map((effect) => [
      rule.id, catalog.conditions.find((entry) => entry.id === effect.when)?.meaning ?? effect.when,
      effect.then ? "Not allowed while this lasts. The request waits, and the owner is told." : TIER_TEXT[effect.tier],
    ]))),
  ]);
}

function scopeText(registry: Registry, rule: Rule): string {
  const [scope, id] = rule.scope.split(":") as [string, string | undefined];
  if (id === undefined) return "Whole business";
  return scope === "product" ? `Product: ${registry.product(id).name}` : `Agent: ${id}`;
}

function evidenceLink(registry: Registry, { repository, commit, path }: Claim["evidence"][number]): string {
  const url = registry.catalog.repositories.find((entry) => entry.id === repository)?.url;
  return url ? `[${path}](${url}/blob/${commit}/${path})` : `[${path}](${path}) at \`${commit.slice(0, 7)}\``;
}

function usd(amount: number): string {
  return "$" + amount.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2 });
}

function list(items: string[]): string {
  return items.map((item) => `- ${item}`).join("\n");
}

function table(head: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.map((cell) => cell.replaceAll("|", "\\|").replaceAll("\n", " ")).join(" | ")} |`;
  return [line(head), line(head.map(() => "---")), ...rows.map(line)].join("\n");
}

function document(blocks: string[]): string {
  return blocks.join("\n\n") + "\n";
}
