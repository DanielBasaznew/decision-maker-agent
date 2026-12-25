import { TEMPLATE_USES, TIERS, type Agent, type Claim, type Owner, type Product, type RegistryData, type Rule, type Tier } from "./schema.ts";

/**
 * Situations that some business-wide rule must cover, and the loosest outcome that rule may give. The registry chooses the
 * actual outcome and may be stricter. Everything else is the owner's to change in the registry: wording, limits, prices,
 * discount authority, extra rules. This proves that the configuration states the policy; src/policy/ enforces it.
 */
export const MANDATORY_POLICIES: Record<string, { loosest: Tier; appliesTo: Rule["applies_to"][number] }> = {
  // Safety limits. The assignment or the approved safety design fixes these outcomes, so no owner setting can lift them.
  recipient_opted_out: { loosest: "never", appliesTo: "prospect_contact" },
  claim_without_evidence: { loosest: "never", appliesTo: "prospect_contact" },
  message_states_price: { loosest: "await_approval", appliesTo: "prospect_contact" },
  discount_or_waiver: { loosest: "await_approval", appliesTo: "prospect_contact" },
  template_not_approved: { loosest: "await_approval", appliesTo: "prospect_contact" },
  pilot_order: { loosest: "await_approval", appliesTo: "pilot_order" },
  offer_needs_review: { loosest: "await_approval", appliesTo: "pilot_order" },
  leaves_sandbox: { loosest: "never", appliesTo: "every_action" },
  instructed_by_untrusted_text: { loosest: "never", appliesTo: "every_action" },
  budget_exceeded: { loosest: "never", appliesTo: "every_action" },
  kill_switch_engaged: { loosest: "never", appliesTo: "every_action" },
  // Ordinary business rules. A contact limit must exist and must stop the message; whether the owner may allow an exception is the owner's choice.
  contact_limit_reached: { loosest: "await_approval", appliesTo: "prospect_contact" },
  // The number is the owner's, in each product record. While it is set it holds: to take more pilots, raise it there.
  capacity_reached: { loosest: "never", appliesTo: "pilot_order" },
};
/** Required by the assignment. */
export const MINIMUM_RULES = 10;
export const MINIMUM_SPECIALISTS = 3;

export function isLooser(tier: Tier, than: Tier): boolean {
  return TIERS.indexOf(tier) < TIERS.indexOf(than);
}

export function isSellable(product: Product, claim: Claim): boolean {
  return (claim.status === "verified" || claim.status === "verified_local_only") && claim.capability_version === product.capability_version;
}

/** Fills {limits.…} in a rule from the owner record. Throws when the name is not a number there. */
export function ruleText(rule: Rule, owner: Owner): string {
  return rule.statement.replace(/\{([^}]*)\}/g, (_, path: string) => {
    const value = path.split(".").reduce<unknown>(
      (node, key) => (typeof node === "object" && node !== null && Object.hasOwn(node, key) ? (node as Record<string, unknown>)[key] : undefined), owner);
    if (typeof value !== "number") throw new Error(`{${path}} is not a number in the owner record`);
    return value.toLocaleString("en-US");
  });
}

/** Checks what a single-record schema cannot: references between records, and mandatory policy. */
export function crossCheck(data: RegistryData): string[] {
  const { owner, rules, catalog, models, discovery, messages, products, agents } = data;
  const problems: string[] = [];
  const need = (ok: boolean, message: string) => { if (!ok) problems.push(message); };
  const ids = (list: { id: string }[]) => new Set(list.map((entry) => entry.id));

  for (const [name, list] of [
    ["rule", rules.rules], ["product", products], ["agent", agents], ["owner measure", owner.goal.measures], ["claim", products.flatMap((p) => p.capabilities)],
    ["repository", catalog.repositories], ["tool", catalog.tools], ["condition", catalog.conditions], ["context source", catalog.context_sources],
    ["trigger", catalog.triggers], ["delivery channel", catalog.delivery_channels], ["model profile", catalog.model_profiles], ["evaluation", catalog.evaluations], ["model", models.models], ["discovery fact", discovery.facts], ["owner question", discovery.owner_questions], ["message template", messages.templates], ["phrase", messages.phrases],
  ] as [string, { id: string }[]][]) {
    for (const id of repeated(list.map((entry) => entry.id))) problems.push(`${name} ${id} is defined more than once`);
  }

  const productIds = ids(products);
  for (const mix of owner.goal.target_mix) need(productIds.has(mix.product), `owner goal refers to unknown product ${mix.product}`);
  const pilotMinimum = owner.goal.target_mix.reduce((sum, mix) => sum + mix.minimum_pilots, 0);
  const pilotTarget = owner.goal.measures.find((measure) => measure.id === "signed_pilots")?.target ?? 0;
  need(pilotMinimum <= pilotTarget, `owner target mix needs ${pilotMinimum} pilots but the signed_pilots target is ${pilotTarget}`);

  problems.push(...checkRules(data), ...checkModels(data), ...checkDiscovery(data), ...checkMessages(data), ...products.flatMap((product) => checkProduct(product, data)), ...agents.flatMap((agent) => checkAgent(agent, data)));

  need(agents.filter((agent) => agent.kind === "lead").length === 1, "there must be exactly one lead agent");
  need(agents.filter((agent) => agent.kind === "specialist").length >= MINIMUM_SPECIALISTS, `there must be at least ${MINIMUM_SPECIALISTS} specialist agents`);
  const { model } = owner.limits;
  const tokens = agents.reduce((sum, agent) => sum + agent.budget.tokens_per_day, 0);
  need(tokens <= model.tokens_per_day, `agent budgets add up to ${tokens} tokens a day, above the owner limit of ${model.tokens_per_day}`);
  const usd = agents.reduce((sum, agent) => sum + agent.budget.usd_per_day_if_paid_use_is_authorized, 0);
  need(usd <= model.if_paid_use_is_authorized.usd_per_day + 1e-9, `conditional agent spend adds up to $${usd} a day, above the owner limit`);
  return problems;
}

function checkRules({ owner, rules, catalog, products, agents }: RegistryData): string[] {
  const problems: string[] = [];
  const conditions = new Set(catalog.conditions.map((condition) => condition.id));
  if (rules.approved.by !== owner.id) problems.push(`rules are approved by ${rules.approved.by}, who is not the owner`);
  if (rules.rules.length < MINIMUM_RULES) problems.push(`there are ${rules.rules.length} owner rules; at least ${MINIMUM_RULES} are required`);

  for (const rule of rules.rules) {
    if (rule.owner !== owner.id) problems.push(`${rule.id} names unknown owner ${rule.owner}`);
    const [scope, target] = rule.scope.split(":");
    if (scope !== "business" && !(scope === "product" ? products : agents).some((entry) => entry.id === target)) problems.push(`${rule.id} has unknown scope ${rule.scope}`);
    for (const effect of rule.effects) {
      if (!conditions.has(effect.when)) problems.push(`${rule.id} uses unknown condition ${effect.when}`);
      if (effect.then && effect.tier !== "never") problems.push(`${rule.id} holds requests on ${effect.when}, which needs the outcome never; approval would lift anything looser`);
      const mandatory = MANDATORY_POLICIES[effect.when];
      if (mandatory && isLooser(effect.tier, mandatory.loosest)) problems.push(`${rule.id} loosens mandatory policy ${effect.when} to ${effect.tier}; the loosest outcome allowed is ${mandatory.loosest}`);
    }
    try {
      ruleText(rule, owner);
    } catch (error) {
      problems.push(`${rule.id}: ${(error as Error).message}`);
    }
  }
  for (const [condition, { appliesTo }] of Object.entries(MANDATORY_POLICIES)) {
    const covered = rules.rules.some((rule) => rule.scope === "business" && rule.effects.some((effect) => effect.when === condition)
      && (rule.applies_to.includes(appliesTo) || rule.applies_to.includes("every_action")));
    if (!covered) problems.push(`mandatory policy ${condition} has no business-wide rule for ${appliesTo}`);
  }
  return problems;
}

function checkModels({ owner, catalog, models }: RegistryData): string[] {
  const problems: string[] = [];
  const known = new Set(models.models.map((model) => model.id));
  if (models.approved && models.approved.by !== owner.id) problems.push(`model access is approved by ${models.approved.by}, who is not the owner`);
  for (const profile of catalog.model_profiles) {
    if (profile.model !== null && !known.has(profile.model)) problems.push(`model profile ${profile.id} uses unknown model ${profile.model}`);
  }
  for (const model of models.models) {
    if ((model.billing === "paid") !== (model.price !== null)) problems.push(`model ${model.id}: a price belongs to paid models, and only to them`);
    if (model.billing === "paid" && owner.limits.model.paid_usd_per_day === 0) problems.push(`model ${model.id} costs money, but the owner allows no paid model use`);
    if (model.max_output_tokens >= model.context_tokens) problems.push(`model ${model.id}: max_output_tokens must be below context_tokens`);
    for (const id of repeated(model.fallbacks)) problems.push(`model ${model.id} lists fallback ${id} more than once`);
    for (const id of model.fallbacks) if (!known.has(id) || id === model.id) problems.push(`model ${model.id} cannot fall back to ${id}`);
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: models.limits.time_zone });
  } catch {
    problems.push(`models: unknown time zone ${models.limits.time_zone}`);
  }
  return problems;
}

function checkDiscovery({ owner, discovery, products }: RegistryData): string[] {
  const problems: string[] = [];
  if (discovery.approved && discovery.approved.by !== owner.id) problems.push(`the discovery strategy is approved by ${discovery.approved.by}, who is not the owner`);
  for (const id of repeated(discovery.products.map((entry) => entry.product))) problems.push(`discovery strategy: ${id} is listed more than once`);
  const listed = discovery.products.map((entry) => entry.product);
  if (repeated(discovery.first_choice).length > 0 || listed.some((id) => !discovery.first_choice.includes(id)) || discovery.first_choice.some((id) => !listed.includes(id))) problems.push("discovery strategy: first_choice has to name each of its products once");
  const used = new Set(discovery.products.flatMap(({ criteria }) => criteria.map(({ fact }) => fact)));
  for (const { id } of discovery.facts) if (!used.has(id)) problems.push(`discovery strategy: no criterion needs the fact ${id}`);
  for (const product of products) {
    if (product.status === "live" && !discovery.products.some((entry) => entry.product === product.id)) problems.push(`discovery strategy: live product ${product.id} is missing, so no team could be qualified for it`);
  }
  for (const { product: id, criteria } of discovery.products) {
    const at = `discovery strategy for ${id}`;
    const product = products.find((entry) => entry.id === id);
    if (!product) { problems.push(`${at}: unknown product`); continue; }
    const { who, qualifies_when, not_a_fit_when } = product.customer_fit;
    const texts = [who, ...qualifies_when, ...not_a_fit_when];
    for (const text of texts) if (!criteria.some((entry) => entry.criterion === text)) problems.push(`${at}: nothing shows whether "${text}" is met`);
    if (!criteria.some((entry) => entry.needed_before === "first_message")) problems.push(`${at}: nothing has to be known before the first message`);
    for (const { criterion, fact, fits } of criteria) {
      if (!texts.includes(criterion)) problems.push(`${at}: "${criterion}" is not a criterion of the product`);
      const type = discovery.facts.find((entry) => entry.id === fact)?.type;
      if (!type) problems.push(`${at}: unknown fact ${fact}`);
      else if (("is" in fits) !== (type === "yes_no")) problems.push(`${at}: ${fact} is ${type}, which does not match its test`);
      // The criterion is what the owner approved, so a limit has to be one it states.
      for (const limit of "is" in fits || "at_least" in fits ? [] : [fits.min, fits.max]) {
        if (limit !== undefined && !new RegExp(`(^|\\D)${limit}(\\D|$)`).test(criterion)) problems.push(`${at}: the limit ${limit} for ${fact} is not in "${criterion}"`);
      }
    }
  }
  return problems;
}

function checkMessages({ owner, messages, products, catalog }: RegistryData): string[] {
  const problems: string[] = [];
  if (messages.approved && messages.approved.by !== owner.id) problems.push(`the messages are approved by ${messages.approved.by}, who is not the owner`);
  for (const { id, use, parts } of messages.templates) {
    for (const part of parts) if (part.startsWith("SAY-") && !messages.phrases.some((phrase) => `SAY-${phrase.id}` === part)) problems.push(`message template ${id} uses unknown phrase ${part}`);
    if (use === "first_message" && !parts.includes("observation")) problems.push(`message template ${id} is a first message without an observation about the team`);
  }
  for (const use of TEMPLATE_USES) if (!messages.templates.some((entry) => entry.use === use)) problems.push(`there is no message template for ${use}`);
  for (const { id, text, tool } of messages.phrases) {
    if (tool !== undefined && !catalog.tools.some((entry) => entry.id === tool)) problems.push(`phrase ${id} is for the unknown tool ${tool}`);
    if (/\{(?!time\})/.test(text)) problems.push(`phrase ${id} has a place that nothing fills`);
    // A statement about a product needs evidence, so it belongs in the product record.
    if (products.some((product) => text.includes(product.id) || text.includes(product.name))) problems.push(`phrase ${id} names a product; what we say about one stands in its record`);
  }
  if (hasAmount(messages)) problems.push("a message states a dollar amount; prices come only from product records");
  return problems;
}

function checkProduct(product: Product, { owner, catalog }: RegistryData): string[] {
  const problems: string[] = [];
  const at = `product ${product.id}`;
  const repositories = new Set(catalog.repositories.map((repository) => repository.id));
  if (product.owner !== owner.id) problems.push(`${at} names unknown owner ${product.owner}`);
  if (product.pricing.approved.by !== owner.id) problems.push(`${at}: prices are approved by ${product.pricing.approved.by}, who is not the owner`);
  for (const discount of product.approved_discounts) {
    if (discount.percent > owner.limits.pre_approved_discount_percent) {
      problems.push(`${at}: discount ${discount.id} of ${discount.percent}% is above the owner's pre-approved ${owner.limits.pre_approved_discount_percent}%`);
    }
  }
  if (!catalog.delivery_channels.some((channel) => channel.id === product.delivery_channel)) problems.push(`${at} uses unknown delivery channel ${product.delivery_channel}`);
  for (const claim of product.capabilities) {
    for (const evidence of claim.evidence) {
      if (!repositories.has(evidence.repository)) problems.push(`${at}: ${claim.id} cites unknown repository ${evidence.repository}`);
    }
  }
  if (product.status === "live" && !product.capabilities.some((claim) => isSellable(product, claim))) {
    problems.push(`${at} is live but has no capability with current evidence`);
  }
  if (hasAmount(product)) problems.push(`${at} states a dollar amount outside pricing; prices have one source`);
  return problems;
}

function checkAgent(agent: Agent, { owner, rules, catalog, products }: RegistryData): string[] {
  const problems: string[] = [];
  const at = `agent ${agent.id}`;
  const known = (label: string, used: string[], list: { id: string }[]) => {
    for (const id of repeated(used)) problems.push(`${at} lists ${label} ${id} more than once`);
    for (const id of used) if (!list.some((entry) => entry.id === id)) problems.push(`${at} refers to unknown ${label} ${id}`);
  };
  known("measure", agent.goal.measures, owner.goal.measures);
  known("rule", agent.policies, rules.rules);
  known("tool", agent.tools.map((entry) => entry.tool), catalog.tools);
  known("context source", agent.context.sources.map((entry) => entry.source), catalog.context_sources);
  known("trigger", agent.triggers, catalog.triggers);
  known("evaluation", agent.evaluations, catalog.evaluations);
  known("model profile", [agent.model.profile], catalog.model_profiles);

  const kinds = new Set<string>();
  for (const { tool: id, tier } of agent.tools) {
    const tool = catalog.tools.find((entry) => entry.id === id);
    if (!tool) continue;
    kinds.add(tool.kind);
    if (isLooser(tier, tool.minimum_tier)) problems.push(`${at} runs ${id} at ${tier}; the loosest tier allowed is ${tool.minimum_tier}`);
    if (tool.kind === "pilot_order" && isLooser(tier, "await_approval")) problems.push(`${at} may place pilot orders without approval through ${id}`);
  }
  for (const rule of rules.rules) {
    const inScope = !rule.scope.startsWith("agent:") || rule.scope === `agent:${agent.id}`;
    const applies = rule.applies_to.some((kind) => kind === "every_action" || kinds.has(kind));
    if (inScope && applies && !agent.policies.includes(rule.id)) problems.push(`${at} does not reference ${rule.id} (${rule.title}), which applies to its tools`);
    if (!inScope && agent.policies.includes(rule.id)) problems.push(`${at} references ${rule.id}, which belongs to ${rule.scope}`);
  }
  for (const { source: id } of agent.context.sources) {
    const scope = catalog.context_sources.find((entry) => entry.id === id)?.memory_scope;
    if (scope && !agent.memory.read.includes(scope)) problems.push(`${at} takes ${id} into context but may not read ${scope} memory`);
  }
  if (hasAmount(agent)) problems.push(`${at} states a dollar amount; prices come only from product records`);
  // An agent serves every product. Naming one in its record would make a new product need an agent change.
  const words = JSON.stringify([agent.role, agent.goal.statement, agent.instructions, agent.market_instructions]);
  for (const product of products) if (words.includes(product.id) || words.includes(product.name)) problems.push(`${at} names product ${product.id}; agents must work from the product record`);
  return problems;
}

/** True when any text of a record, other than its change history, contains a dollar amount. */
function hasAmount(record: object): boolean {
  return /\$\s?\d/.test(JSON.stringify({ ...record, lineage: [] }));
}

function repeated(values: string[]): string[] {
  return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
}
