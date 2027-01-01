import type { CartItem } from '@/lib/cart/store';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    gtag?: (...args: any[]) => void;
    fbq?: (...args: any[]) => void;
    ttq?: { track: (event: string, data?: any) => void };
  }
}

const CURRENCY = 'NPR';
const RETRY_MS = 250;
const GIVE_UP_MS = 15_000;

const PROVIDERS = {
  gtag: process.env.NEXT_PUBLIC_GA_ID,
  fbq: process.env.NEXT_PUBLIC_META_PIXEL_ID,
  ttq: process.env.NEXT_PUBLIC_TIKTOK_PIXEL_ID,
};

type Provider = keyof typeof PROVIDERS;

/**
 * Runs `send` once the provider's script is there. The scripts load after the
 * page does, so an event fired straight away would otherwise be lost.
 */
function whenReady<P extends Provider>(name: P, send: (api: NonNullable<Window[P]>) => void) {
  if (typeof window === 'undefined' || !PROVIDERS[name]) return;
  const started = Date.now();
  const attempt = () => {
    const api = window[name];
    if (api) send(api as NonNullable<Window[P]>);
    else if (Date.now() - started < GIVE_UP_MS) setTimeout(attempt, RETRY_MS);
  };
  attempt();
}

export interface TrackedItem {
  id: string;
  name: string;
  variant?: string;
  /** Paisa, as stored. Converted to rupees when sent. */
  price: number;
  quantity: number;
}

export const fromCart = (i: CartItem, quantity = i.quantity): TrackedItem => ({
  id: i.productId,
  name: i.name,
  variant: i.variantName,
  price: i.price,
  quantity,
});

// [Google Analytics, Meta and TikTok] names; the pixels have no "remove" event
const EVENTS = {
  view: ['view_item', 'ViewContent'],
  add: ['add_to_cart', 'AddToCart'],
  remove: ['remove_from_cart', null],
  checkout: ['begin_checkout', 'InitiateCheckout'],
} as const;

export function trackShop(event: keyof typeof EVENTS, items: TrackedItem[]) {
  if (items.length === 0) return;
  const [ga, pixel] = EVENTS[event];
  const value = items.reduce((sum, i) => sum + i.price * i.quantity, 0) / 100;

  whenReady('gtag', (gtag) =>
    gtag('event', ga, {
      currency: CURRENCY,
      value,
      items: items.map((i) => ({
        item_id: i.id,
        item_name: i.name,
        item_variant: i.variant,
        price: i.price / 100,
        quantity: i.quantity,
      })),
    })
  );
  if (!pixel) return;
  whenReady('fbq', (fbq) =>
    fbq('track', pixel, {
      currency: CURRENCY,
      value,
      content_type: 'product',
      content_ids: items.map((i) => i.id),
    })
  );
  whenReady('ttq', (ttq) =>
    ttq.track(pixel, {
      currency: CURRENCY,
      value,
      contents: items.map((i) => ({
        content_id: i.id,
        content_name: i.name,
        content_type: 'product',
        price: i.price / 100,
        quantity: i.quantity,
      })),
    })
  );
}

/** Once per order and provider. Marked as sent only when it really was. */
export function trackPurchase(orderNumber: string, value: number, currency = CURRENCY) {
  const once = (name: Provider, send: () => void) => {
    const key = `purchase-tracked:${orderNumber}:${name}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {
      // Storage blocked: better counted twice than never
    }
    send();
  };
  whenReady('gtag', (gtag) =>
    once('gtag', () => gtag('event', 'purchase', { transaction_id: orderNumber, value, currency }))
  );
  whenReady('fbq', (fbq) => once('fbq', () => fbq('track', 'Purchase', { value, currency })));
  whenReady('ttq', (ttq) => once('ttq', () => ttq.track('CompletePayment', { value, currency })));
}
