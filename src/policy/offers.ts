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
  if (agreed === current.version) return terms(agreed, current.pricing, unclear, null);
  const offer = offers.find(({ version }) => version === agreed);
  if (!offer) return undefined;
  const { valid_until: until } = offer;
  const review = unclear ?? (until === null ? "the offer states older terms, and no validity was set for it" : acceptedAt > until ? `the customer accepted after the offer had expired on ${until}` : null);
  return terms(agreed, offer.pricing, review, offer.action);
}

/** Offers with other terms than today's that this prospect still holds. The newest one for each product counts. */
export function heldOffers(store: Store, registry: Registry, prospect: string): Offer[] {
  const now = store.clock().toISOString();
  const newest = new Map(store.offers.communicated(prospect).reverse().map((offer) => [offer.product, offer]));
  return [...newest.values()].filter(({ product, version, valid_until }) => valid_until !== null && valid_until >= now && registry.products.some(({ id, status, ...record }) => id === product && status === "live" && record.version !== version));
}

/** What may still be said about those offers, as passages with references of their own. */
export function heldPassages(store: Store, registry: Registry, prospect: string): Passage[] {
  return heldOffers(store, registry, prospect).flatMap(({ product, pricing }) => pricePassages({ ...registry.product(product), pricing }, "OFFER"));
}
