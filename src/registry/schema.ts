import * as z from "zod";

/**
 * Schemas for the files in registries/. Every object is strict: a missing, renamed or unknown field is an error, never a
 * default. A reader that meets a schema_version it does not know refuses the file.
 */
export const SCHEMA_VERSION = 1;

export const TIERS = ["act", "act_and_notify", "await_approval", "never"] as const;
export const MEMORY_SCOPES = ["prospect", "operational", "business"] as const;
/** What a tool does to the outside world. Rules apply to these kinds, so a new tool is covered as soon as it is listed. */
export const ACTION_KINDS = ["internal", "owner_contact", "prospect_contact", "pilot_order"] as const;

const text = z.string().trim().min(1);
const slug = z.string().regex(/^[a-z][a-z0-9_-]*$/, "must be a lower-case identifier");
const version = z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, "must look like 1.0.0");
const date = z.iso.date();
const count = z.int().positive();
const tier = z.enum(TIERS);
const money = z.number().positive().multipleOf(0.01);
const cap = z.number().nonnegative().multipleOf(0.01);
const ruleId = z.string().regex(/^RULE-\d{2}$/);
const texts = z.array(text).min(1);

const approval = z.strictObject({ by: slug, reference: text, on: date });

/** Every record carries its version and the reason for each version, oldest first. */
const versioned = {
  schema_version: z.literal(SCHEMA_VERSION),
  version,
  lineage: z.array(z.strictObject({ version, date, by: text, reason: text })).min(1),
};

// ---- Owner -----------------------------------------------------------------------------------
export const OwnerSchema = z.strictObject({
  ...versioned,
  id: slug,
  name: text,
  role: text,
  /** Who decides while the owner is away. null: decisions wait. */
  stand_in: slug.nullable(),
  goal: z.strictObject({
    statement: text,
    cycle_weeks: count,
    minimum_prospect_teams: count,
    measures: z.array(z.strictObject({
      id: slug,
      target: count,
      definition: text,
      at_risk: z.array(z.strictObject({ end_of_week: count, below: count })),
    })).min(1),
    target_mix: z.array(z.strictObject({ product: slug, minimum_pilots: count })),
  }),
  /** Decisions only the owner can make. */
  approves: z.array(z.enum(["price", "discount", "message_template", "pilot_order", "paid_model_spend", "rule_exception"])).min(1),
  /** The only place these numbers live. Rule texts refer to them as {limits.…}. */
  limits: z.strictObject({
    pre_approved_discount_percent: z.number().min(0).max(100),
    /** Business time. How long a request waits for the owner, and then again how long a yes may be used. */
    approval_valid_hours: count,
    /** Business time. How long a price that a prospect was told holds after the owner changes it. null: not decided, so the owner reviews each case. */
    offer_valid_days: count.nullable(),
    contact: z.strictObject({ first_messages: count, follow_ups: z.int().nonnegative(), minimum_days_between: count }),
    model: z.strictObject({
      tokens_per_day: count,
      tokens_per_cycle: count,
      paid_usd_per_day: cap,
      paid_usd_per_cycle: cap,
      /** Upper bounds that apply only after the owner authorizes paid model use. They authorize nothing. */
      if_paid_use_is_authorized: z.strictObject({ usd_per_day: cap, usd_per_cycle: cap }),
    }),
    kill_switch_seconds: count,
  }),
});

export const RulesSchema = z.strictObject({
  ...versioned,
  approved: approval,
  rules: z.array(z.strictObject({
    id: ruleId,
    title: text,
    owner: slug,
    scope: z.string().regex(/^(business|product:[a-z][a-z0-9_-]*|agent:[a-z][a-z0-9_-]*)$/, "must be business, product:<id> or agent:<id>"),
    statement: text,
    applies_to: z.array(z.enum(["every_action", ...ACTION_KINDS])).min(1),
    effects: z.array(z.strictObject({
      when: slug,
      tier,
      /** What becomes of a blocked request. Absent: it is refused. Present: it waits until the condition ends, and the owner is told. */
      then: z.literal("hold_and_notify_owner").optional(),
    })).min(1),
  })),
});

// ---- Products --------------------------------------------------------------------------------
export const CLAIM_STATUSES = ["verified", "verified_local_only", "needs_reverification", "invalidated"] as const;
const price = z.strictObject({ amount: money, unit: text, includes: text });

export const ProductSchema = z.strictObject({
  ...versioned,
  /** What the evidence was checked against. A new price changes version only; changed capabilities change both. */
  capability_version: version,
  id: slug,
  name: text,
  status: z.enum(["draft", "live", "paused", "retired"]),
  owner: slug,
  summary: text,
  customer_fit: z.strictObject({ who: text, qualifies_when: texts, not_a_fit_when: texts }),
  deliverables: texts,
  pricing: z.strictObject({ currency: z.literal("USD"), pilot: price, after_pilot: price, approved: approval }),
  approved_discounts: z.array(z.strictObject({ id: slug, percent: z.number().positive().max(100), reason: text })),
  capabilities: z.array(z.strictObject({
    id: z.string().regex(/^EV-[A-Z0-9]+-\d{2}$/),
    claim: text,
    /** What must be said with the claim so it is not read as more than the evidence shows. */
    qualifier: text,
    capability_version: version,
    status: z.enum(CLAIM_STATUSES),
    verified_on: date,
    evidence: z.array(z.strictObject({
      repository: slug,
      commit: z.string().regex(/^[0-9a-f]{40}$/, "must be a full commit SHA"),
      path: z.string().regex(/^(?!\/)(?!.*(^|\/)\.\.(\/|$)).+$/, "must be a path inside the repository"),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      shows: text,
    })).min(1, "a capability needs evidence"),
  })),
  limitations: texts,
  /** Things a prospect might expect that we have no evidence for, so agents must not claim them. */
  not_claimed: z.array(z.strictObject({ claim: text, reason: text })),
  capacity: z.strictObject({ concurrent_pilots: count, turnaround: text }),
  delivery_channel: slug,
});

// ---- Discovery -------------------------------------------------------------------------------
const needed = z.enum(["first_message", "offer"]);

/**
 * How we find out whether a team fits. The criteria themselves stay in the product records: each one is quoted here word for
 * word with the fact that shows it, so code can decide and a changed criterion is noticed.
 */
export const DiscoverySchema = z.strictObject({
  ...versioned,
  /** null: proposed, and not confirmed by the owner yet. */
  approved: approval.nullable(),
  limits: z.strictObject({ open_research_tasks: count, shortlist: count }),
  /** Which product is named first when several fit a team equally well. One without a free place comes after the others. */
  first_choice: z.array(slug).min(1),
  /** question: what an agent looks for in a text. ask: the words in which a team is asked. */
  facts: z.array(z.strictObject({ id: slug, type: z.enum(["yes_no", "number"]), question: text, ask: text })).min(1),
  products: z.array(z.strictObject({
    product: slug,
    /** Words in a listing that make a look at this product worthwhile. They set the order of research and decide nothing. */
    signals: texts,
    criteria: z.array(z.strictObject({
      criterion: text,
      fact: slug,
      fits: z.union([
        z.strictObject({ is: z.enum(["yes", "no"]) }),
        z.strictObject({ min: z.int().nonnegative().optional(), max: z.int().nonnegative().optional() }).refine(({ min, max }) => min !== undefined || max !== undefined, "needs min or max"),
        z.strictObject({ at_least: z.literal("pilot_price") }),
      ]),
      /** required: a known answer that does not fit rejects the product. preferred: it never rejects a team and is never waited for. */
      weight: z.enum(["required", "preferred"]),
      /** By when a required answer has to be known. */
      needed_before: needed.optional(),
    }).refine(({ weight, needed_before }) => (weight === "required") === (needed_before !== undefined), "a required criterion, and only that, says by when it is needed")).min(1),
  })),
  owner_questions: z.array(z.strictObject({ id: slug, question: text, needed_before: needed })),
});

// ---- Messages --------------------------------------------------------------------------------
export const TEMPLATE_USES = ["first_message", "question", "follow_up", "last_follow_up"] as const;
/** What a template leaves open. Each one is filled with a passage from the records, never with an agent's own words. */
export const TEMPLATE_SLOTS = ["observation", "about", "claim", "question"] as const;

/** Every sentence of ours that a prospect may read and that says nothing about a product. */
export const MessagesSchema = z.strictObject({
  ...versioned,
  /** null: proposed. Then the first use of each wording waits for the owner (RULE-04). */
  approved: approval.nullable(),
  /** parts: SAY-<phrase>, or one of the slots. */
  templates: z.array(z.strictObject({ id: slug, use: z.enum(TEMPLATE_USES), parts: z.array(z.union([z.enum(TEMPLATE_SLOTS), z.string().regex(/^SAY-[a-z][a-z0-9-]*$/)])).min(1) })).min(1),
  /** An agent writes {{SAY-<id>}} where `when` applies. {time} is filled in by the runtime. tool: only this tool says it, and no agent can write it. */
  phrases: z.array(z.strictObject({
    id: slug, when: text, text, tool: slug.optional(),
    /** What has to be on record first: their plain acceptance, or our report to the owner. The policy refuses the phrase without it. */
    only_after: z.enum(["acceptance", "owner_notice"]).optional(),
    /** Added after the approval of this record. Its first use waits for the owner. */
    proposed: z.literal(true).optional(),
  })).min(1),
});

// ---- Agents ----------------------------------------------------------------------------------
export const AgentSchema = z.strictObject({
  ...versioned,
  id: slug,
  status: z.enum(["active", "paused"]),
  kind: z.enum(["lead", "specialist"]),
  role: text,
  goal: z.strictObject({ statement: text, measures: z.array(slug).min(1) }),
  instructions: texts,
  /** What the agent does in the market of a Sim Hours session, in place of the instructions above. */
  market_instructions: texts,
  model: z.strictObject({
    profile: slug,
    /** A model's hidden thinking counts against it too. */
    max_output_tokens: count,
    /** Overrides the setting of the model's own record for this agent. The provider must document it for the model. */
    reasoning_effort: text.optional(),
  }),
  budget: z.strictObject({ turns_per_task: count, tokens_per_day: count, usd_per_day_if_paid_use_is_authorized: cap }),
  tools: z.array(z.strictObject({ tool: slug, tier })).min(1),
  policies: z.array(ruleId).min(1),
  context: z.strictObject({
    token_budget: count,
    sources: z.array(z.strictObject({ source: slug, form: text })).min(1),
    excluded: texts,
  }),
  memory: z.strictObject({ read: z.array(z.enum(MEMORY_SCOPES)), write: z.array(z.enum(MEMORY_SCOPES)) }),
  triggers: z.array(slug).min(1),
  evaluations: z.array(z.string()).min(1),
});

// ---- Models ----------------------------------------------------------------------------------
const modelId = z.string().regex(/^[a-z0-9][\w./:-]*$/i, "must be a model identifier");
/** US dollars for a million tokens. */
const tokenPrice = z.strictObject({ input: z.number().nonnegative(), output: z.number().positive() });

/** Which models the agents may use, and through which provider. A key never belongs here. */
export const ModelsSchema = z.strictObject({
  ...versioned,
  /** null: the owner has not approved this access, so the gateway sends nothing outside this machine. */
  approved: approval.nullable(),
  provider: z.strictObject({
    id: slug,
    /** The only protocol there is a transport for. */
    protocol: z.literal("openai-chat"),
    base_url: z.url({ protocol: /^https$/ }),
    /** What the provider may do with our text, and other conditions of this access. */
    terms: text,
  }),
  /** Our own ceilings for each model, below what the provider allows. */
  limits: z.strictObject({ time_zone: text, requests_per_minute: count, input_tokens_per_minute: count, requests_per_day: count, source: text }),
  models: z.array(z.strictObject({
    id: modelId,
    /** free_tier and subscription: nothing is billed per call, so no cost is recorded. */
    billing: z.enum(["free_tier", "subscription", "paid"]),
    /** Required for paid, and null otherwise. */
    price: tokenPrice.nullable(),
    /** The provider's paid price, used only for a clearly marked estimate. */
    list_price: tokenPrice.nullable(),
    price_source: text,
    context_tokens: count,
    max_output_tokens: count,
    /** json: the model has no native tool calling, so proposals travel as JSON text. */
    tool_calls: z.enum(["native", "json"]),
    reasoning_effort: text.nullable(),
    /** Tried in this order when the model is unavailable or its daily quota is used up. */
    fallbacks: z.array(modelId),
    /** Ceilings of this model where they differ from the shared ones. A provider counts each model for itself. */
    limits: z.strictObject({ requests_per_minute: count, input_tokens_per_minute: count, requests_per_day: count, source: text }).optional(),
  })).min(1),
});

// ---- Catalog ---------------------------------------------------------------------------------
/** "planned" means the name is reserved and nothing runs yet. step is the roadmap step that implements it. */
const runtime = { status: z.enum(["planned", "implemented"]), step: z.int().min(1).max(20) };

/** The names other records may refer to. A reference to anything not listed here is an error. */
export const CatalogSchema = z.strictObject({
  ...versioned,
  repositories: z.array(z.strictObject({
    id: slug,
    /** null: this repository. */
    url: z.url().nullable(),
    /** Where a local copy is expected, relative to this repository. Used only to verify evidence. */
    local_path: text,
  })),
  tools: z.array(z.strictObject({ id: slug, kind: z.enum(ACTION_KINDS), minimum_tier: tier, /** Its message may be a genuine reply to a prospect (RULE-07). Without it, the message always counts as a contact of ours. */ replies: z.literal(true).optional(), /** It tells customers about events of their orders and nothing else, so the contact limit does not hold it back (RULE-07). */ transactional: z.literal(true).optional(), /** Only a task in the market of a Sim Hours session has it (src/market/tools.ts). */ session_market: z.literal(true).optional(), ...runtime })),
  conditions: z.array(z.strictObject({ id: slug, meaning: text, ...runtime })),
  context_sources: z.array(z.strictObject({
    id: slug, source_of_truth: text, memory_scope: z.enum(MEMORY_SCOPES).nullable(), untrusted: z.boolean(), /** For work in the market of a session: only there, or there too. Without it, never. */ session_market: z.enum(["only", "also"]).optional(), ...runtime,
  })),
  triggers: z.array(z.strictObject({ id: slug, ...runtime })),
  delivery_channels: z.array(z.strictObject({ id: slug, description: text, ...runtime })),
  model_profiles: z.array(z.strictObject({ id: slug, purpose: text, /** null: not chosen yet. */ model: text.nullable(), ...runtime })),
  evaluations: z.array(z.strictObject({ id: z.string().regex(/^EVAL-(SCEN|RULE|MKT|TRACE)-\d{2}$/), checks: text, ...runtime })),
});

export type Tier = (typeof TIERS)[number];
export type Owner = z.infer<typeof OwnerSchema>;
export type Rules = z.infer<typeof RulesSchema>;
export type Rule = Rules["rules"][number];
export type Product = z.infer<typeof ProductSchema>;
export type Claim = Product["capabilities"][number];
export type Agent = z.infer<typeof AgentSchema>;
export type Catalog = z.infer<typeof CatalogSchema>;
export type Models = z.infer<typeof ModelsSchema>;
export type DiscoveryStrategy = z.infer<typeof DiscoverySchema>;
export type Messages = z.infer<typeof MessagesSchema>;
export type Template = Messages["templates"][number];
export type Criterion = DiscoveryStrategy["products"][number]["criteria"][number];
export type ModelRecord = Models["models"][number];

export interface RegistryData {
  owner: Owner;
  rules: Rules;
  catalog: Catalog;
  models: Models;
  discovery: DiscoveryStrategy;
  messages: Messages;
  products: Product[];
  agents: Agent[];
}
