import type { Agreement } from "../memory/memory.ts";
import { pricePassages, type Passage } from "../messages/wording.ts";
import type { Registry } from "../registry/load.ts";
import type { Offer } from "../store/offers.ts";
import type { Store } from "../store/store.ts";

export interface Terms {
  version: string;
  price: { currency: string; amount: number };
  /** Set when nobody but the owner can say whether these terms still hold. */
  review: string | null;
  /** The message that stated them, when they are not the current ones. */
  offer: string | null;
}

/**
 * The terms an order has to state. A customer who accepted an offer in time gets the terms of that offer, also when the owner
 * has changed the price since. What has expired or is unclear goes to the owner. undefined: the terms they agreed to are
 * neither the current ones nor on record as offered to them, so there is no price to order at.
 */
export function agreedTerms(store: Store, registry: Registry, prospect: string, { specification: { value } }: Agreement, acceptedAt: string): Terms | undefined {
  const { id, version: agreed } = value.product;
  const current = registry.product(id);
  const offers = store.offers.communicated(prospect, id).filter((offer) => offer.made_at <= acceptedAt);
  const [last] = offers;
  const unclear = last && last.version !== agreed ? `the customer agreed to version ${agreed}, but the last offer they had received states version ${last.version}` : null;
  const terms = (version: string, { currency, pilot }: Offer["pricing"], review: string | null, offer: string | null): Terms => ({ version, price: { currency, amount: pilot.amount }, review, offer });
  if (agreed === current.version) return terms(agreed, current.pricing, unclear ?? (last && hasEnded(last, acceptedAt) ? `the offer had ended on ${last.valid_until} before they accepted, and its terms are still the registered ones; approving the order renews it` : null), null);
  const offer = offers.find(({ version }) => version === agreed);
  if (!offer) return undefined;
  const { valid_until: until } = offer;
  const review = unclear ?? (until === null ? "the offer states older terms, and no validity was set for it" : hasEnded(offer, acceptedAt) ? `the customer accepted after the offer had expired on ${until}` : null);
  return terms(agreed, offer.pricing, review, offer.action);
}

/** An offer can be accepted until the moment it ends. Without a validity nobody can say, so the owner looks at it. */
export const hasEnded = ({ valid_until }: Pick<Offer, "valid_until">, at: string): boolean => valid_until !== null && at > valid_until;

/** The newest offer of each product that this prospect has received, also when it has ended. */
export function lastOffers(store: Store, prospect: string): Offer[] {
  return [...new Map(store.offers.communicated(prospect).reverse().map((offer) => [offer.product, offer])).values()];
}

/** Offers with other terms than today's that this prospect still holds and can still accept. The newest one for each product counts. */
export function heldOffers(store: Store, registry: Registry, prospect: string): Offer[] {
  const now = store.clock().toISOString();
  return lastOffers(store, prospect).filter((offer) => offer.valid_until !== null && offer.valid_until > now).filter(({ product, version }) => registry.products.some(({ id, status, ...record }) => id === product && status === "live" && record.version !== version));
}

/** What may still be said about those offers, as passages with references of their own. */
export function heldPassages(store: Store, registry: Registry, prospect: string): Passage[] {
  return heldOffers(store, registry, prospect).flatMap(({ product, pricing }) => pricePassages({ ...registry.product(product), pricing }, "OFFER"));
}
