'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight, MessageCircle, Minus, Plus, Volume2, VolumeX } from 'lucide-react';
import { useCartStore } from '@/lib/cart/store';
import { formatPrice } from '@/lib/utils';
import { whatsappLink } from '@/components/shop/whatsapp-widget';
import { ProductCard } from '@/components/shop/product-card';
import type { Product } from '@/lib/db/schema';
import { packTextureFor } from './pack-textures';
import { RackSounds } from './rack-sounds';
import { ProductScreen } from './product-screen';
import type { RackEngine, RackRow } from './rack-engine';

export interface RackCategory {
  name: string;
  products: Product[];
}

const MAX_ROWS = 3;
const HOVER_REST_MS = 140;

function chunk<T>(list: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

const shortName = (name: string) => name.replace(/^AKSHYATA\s+/i, '');

export function RackShop({ categories }: { categories: RackCategory[] }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<RackEngine | null>(null);
  const [stacked, setStacked] = useState<boolean | null>(null);
  const [page, setPage] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const soundsRef = useRef<RackSounds | null>(null);
  const [muted, setMuted] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  const readyAtPress = useRef(false);
  const hoverTimer = useRef<number | undefined>(undefined);
  const screenRef = useRef<HTMLDivElement>(null);
  const [announcement, setAnnouncement] = useState('');

  const cartItems = useCartStore((s) => s.items);
  const updateQuantity = useCartStore((s) => s.updateQuantity);
  const openCart = useCartStore((s) => s.openCart);

  const products = useMemo(() => categories.flatMap((c) => c.products), [categories]);
  const productsRef = useRef(products);
  productsRef.current = products;

  // Phones get a narrower rack with the basket underneath
  useEffect(() => {
    const mq = window.matchMedia('(max-aspect-ratio: 1/1), (max-width: 767px)');
    const apply = () => {
      setStacked(mq.matches);
      setPage(0);
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  useEffect(() => {
    const sounds = new RackSounds();
    soundsRef.current = sounds;
    setMuted(sounds.muted);
    sounds.onReadyChange = setSoundReady;
    // Works straight away for visitors who clicked through from another page.
    // Otherwise the first gesture does it; touch only counts on release.
    const gestures = ['pointerdown', 'pointerup', 'click', 'keydown'] as const;
    const unlock = () => {
      if (!sounds.ready) sounds.unlock();
    };
    unlock();
    gestures.forEach((g) => window.addEventListener(g, unlock));
    return () => {
      gestures.forEach((g) => window.removeEventListener(g, unlock));
      sounds.dispose();
    };
  }, []);

  const goToPage = (next: number) => {
    setPage(next);
    setActiveId(null);
  };

  const toggleSound = () => {
    const sounds = soundsRef.current;
    if (!sounds) return;
    if (!sounds.muted && !readyAtPress.current) {
      // The button said "Turn on sound": this press just did that
      sounds.unlock();
      sounds.hover();
      return;
    }
    sounds.setMuted(!sounds.muted);
    setMuted(sounds.muted);
    if (!sounds.muted) {
      sounds.unlock();
      sounds.hover();
    }
  };

  const capacity = stacked ? 3 : 4;
  const pages = useMemo(() => {
    const rows: RackRow[] = categories.flatMap((c) =>
      chunk(c.products, capacity).map((items) => ({
        label: c.name,
        items: items.map((p) => ({
          id: p.id,
          name: shortName(p.name),
          priceLabel: formatPrice(p.price),
          stock: p.stock,
          packTexture: packTextureFor(p.images?.[0]),
          photo: p.images?.[0],
        })),
      }))
    );
    return chunk(rows, MAX_ROWS);
  }, [categories, capacity]);

  const syncCart = () => {
    const qty = new Map<string, number>();
    for (const i of useCartStore.getState().items) {
      qty.set(i.productId, (qty.get(i.productId) ?? 0) + i.quantity);
    }
    engineRef.current?.setCart(qty);
  };

  // The mouse must settle on a pack before the details change: every movement
  // restarts the timer, so packs that are only crossed don't flash past.
  const showDetails = (id: string | null, chosen: boolean) => {
    window.clearTimeout(hoverTimer.current);
    if (!id) return;
    if (chosen) setActiveId(id);
    else hoverTimer.current = window.setTimeout(() => setActiveId(id), HOVER_REST_MS);
  };

  const addOne = (id: string) => {
    const p = productsRef.current.find((x) => x.id === id);
    if (!p) return false;
    const inCart = useCartStore
      .getState()
      .items.filter((i) => i.productId === id)
      .reduce((n, i) => n + i.quantity, 0);
    if (p.stock <= 0) {
      toast.error(`${p.name} is sold out`);
      return false;
    }
    if (inCart >= p.stock) {
      toast.error(`That's all the ${shortName(p.name)} we have in stock`);
      return false;
    }
    useCartStore.getState().addItem({
      productId: p.id,
      name: p.name,
      slug: p.slug,
      image: p.images?.[0] || '/placeholder.svg',
      price: p.price,
      quantity: 1,
      maxStock: p.stock,
    });
    setAnnouncement(`${p.name} added. ${inCart + 1} in basket.`);
    return true;
  };

  useEffect(() => {
    const host = hostRef.current;
    const rows = pages[page];
    if (!host || !rows || stacked === null) return;
    let cancelled = false;
    let unsubscribe = () => {};

    (async () => {
      try {
        // three.js is only downloaded on this page. Wait for the web fonts too,
        // because the shelf tags are drawn to a canvas once.
        const [{ RackEngine }] = await Promise.all([import('./rack-engine'), document.fonts.ready]);
        if (cancelled) return;
        engineRef.current = new RackEngine(host, rows, capacity, stacked, {
          onPick: addOne,
          onActive: showDetails,
          onBasket: openCart,
        }, soundsRef.current ?? new RackSounds());
        engineRef.current.mountScreen(screenRef.current);
        syncCart();
        unsubscribe = useCartStore.subscribe(syncCart);
        setStatus('ready');
      } catch (err) {
        console.error('3D rack unavailable', err);
        if (!cancelled) setStatus('failed');
      }
    })();

    return () => {
      cancelled = true;
      unsubscribe();
      engineRef.current?.dispose();
      engineRef.current = null;
      window.clearTimeout(hoverTimer.current);
    };
    // addOne and syncCart only read refs and the store, so they never go stale
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, page, capacity, stacked, openCart]);

  if (status === 'failed') {
    return (
      <div className="container mx-auto px-6 pb-16 pt-8">
        <h1 className="mb-3 text-3xl">Shop the rack</h1>
        <p className="mb-8 text-sm text-muted-foreground">
          Your browser can&apos;t show the 3D rack, so here is everything on it.
        </p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-10">
          {products.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>
      </div>
    );
  }

  // The stored cart only exists in the browser, so wait for the rack to mount
  const items = status === 'ready' ? cartItems : [];
  const count = items.reduce((n, i) => n + i.quantity, 0);
  const subtotal = items.reduce((n, i) => n + i.quantity * i.price, 0);
  const active = products.find((p) => p.id === activeId);
  const activeQty = items.find((i) => i.productId === activeId)?.quantity ?? 0;
  const wa =
    active && active.stock > 0
      ? whatsappLink(
          `Hi! I'd like to order: ${active.name} — ${process.env.NEXT_PUBLIC_APP_URL ?? ''}/products/${active.slug}`
        )
      : null;
  const visible = pages[page]?.flatMap((r) => r.items) ?? [];

  return (
    <section aria-label="3D product rack">
      <div className="relative overflow-hidden bg-[#3b4030] text-[#f6efdf]">
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10">
          <h1 className="sr-only">Shop the rack</h1>
          <div className="flex items-center justify-between px-4 pt-3 sm:px-6">
            <button
              type="button"
              // Noted before the press itself unlocks audio
              onPointerDown={() => (readyAtPress.current = soundReady)}
              onKeyDown={() => (readyAtPress.current = soundReady)}
              onClick={toggleSound}
              aria-pressed={!muted && soundReady}
              aria-label="Sound effects"
              title={muted || !soundReady ? 'Turn sound on' : 'Turn sound off'}
              className="pointer-events-auto flex h-9 items-center gap-2 rounded-full border border-[#f6efdf]/30 bg-black/25 px-3.5 text-xs hover:bg-black/40"
            >
              {muted || !soundReady ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              {muted ? 'Sound off' : soundReady ? 'Sound on' : 'Turn on sound'}
            </button>
            <Link
              href="/products"
              className="pointer-events-auto py-2 text-xs opacity-80 underline-offset-4 hover:underline hover:opacity-100"
            >
              View as a list
            </Link>
          </div>
        </div>
        <div
          ref={hostRef}
          className={`w-full select-none overflow-hidden transition-opacity duration-700 ${
            stacked ? 'h-[calc(100svh-13rem)] min-h-[420px]' : 'h-[calc(100svh-9.25rem)] min-h-[480px]'
          } ${
            status === 'ready' ? 'opacity-100' : 'opacity-0'
          }`}
        />
        {/* Vignette: draws the eye to the lit shelves */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{ background: 'radial-gradient(ellipse 75% 85% at 48% 50%, transparent 45%, rgba(12,14,6,0.5) 100%)' }}
        />
        {/* Positioned by the engine so it stays fixed to the wall. The mouse passes through. */}
        <div
          ref={screenRef}
          className={`pointer-events-none absolute left-0 top-0 ${stacked === false && status === 'ready' ? '' : 'hidden'}`}
          style={{ visibility: 'hidden' }}
        >
          <ProductScreen product={active} className="h-full" />
        </div>
        {status === 'loading' && (
          <p className="absolute inset-0 grid place-items-center text-sm opacity-80">
            Stocking the shelves…
          </p>
        )}
        {pages.length > 1 && (
          <div className="absolute inset-x-0 bottom-4 flex items-center justify-center gap-3 text-xs">
            <button
              type="button"
              aria-label="Previous rack"
              disabled={page === 0}
              onClick={() => goToPage(page - 1)}
              className="grid h-9 w-9 place-items-center rounded-full bg-card text-foreground disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            Rack {page + 1} of {pages.length}
            <button
              type="button"
              aria-label="Next rack"
              disabled={page === pages.length - 1}
              onClick={() => goToPage(page + 1)}
              className="grid h-9 w-9 place-items-center rounded-full bg-card text-foreground disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {/* Keyboard and screen-reader route to the same shelves */}
      <ul className="sr-only">
        {visible.map((i) => (
          <li key={i.id}>
            <button
              type="button"
              disabled={i.stock <= 0}
              onFocus={() => {
                showDetails(i.id, true);
                engineRef.current?.highlight(i.id);
              }}
              onBlur={() => engineRef.current?.highlight(null)}
              onClick={() => engineRef.current?.pick(i.id)}
            >
              Add {i.name}, {i.priceLabel}
              {i.stock <= 0 ? ', sold out' : ''}
            </button>
          </li>
        ))}
      </ul>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {/* No wall screen on phones: the details are simply further down the page */}
      {stacked && active && (
        <div className="px-4 pb-8 pt-4 sm:px-6">
          <h2 className="pr-14 text-2xl leading-tight">{active.name}</h2>
          {active.shortDescription && (
            <p className="mt-1.5 pr-14 text-sm text-muted-foreground">{active.shortDescription}</p>
          )}
          <p className="mt-3 flex flex-wrap items-baseline gap-x-3">
            <span className="font-serif text-xl">{formatPrice(active.price)}</span>
            <span className="text-xs text-foreground/70">
              {active.stock > 0 ? `In stock, ${active.stock} available` : 'Sold out'}
            </span>
          </p>
          {active.description && (
            <p className="mt-4 max-w-prose whitespace-pre-line border-t pt-4 text-[15px] leading-relaxed text-muted-foreground">
              {active.description}
            </p>
          )}
          <p className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <Link href={`/products/${active.slug}`} className="py-2 underline underline-offset-4">
              View details
            </Link>
            {wa && (
              <a
                href={wa}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 py-2 text-[#128C7E]"
              >
                <MessageCircle className="h-4 w-4" />
                Order via WhatsApp
              </a>
            )}
          </p>
        </div>
      )}

      {/* Always in reach. The right padding clears the floating chat buttons. */}
      <div className="sticky bottom-0 z-30 border-t bg-card">
        <div className="flex min-h-[72px] items-center gap-4 py-2.5 pl-4 pr-16 sm:pl-6 sm:pr-40">
          {active ? (
            <>
              <div className="hidden min-w-0 md:block">
                <p className="truncate font-serif text-[15px]">{active.name}</p>
                <p className="whitespace-nowrap text-xs text-muted-foreground">
                  <Link href={`/products/${active.slug}`} className="underline underline-offset-4 hover:text-foreground">
                    View details
                  </Link>
                  {wa && (
                    <a
                      href={wa}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-4 inline-flex items-center gap-1 text-[#128C7E] underline-offset-4 hover:underline"
                    >
                      <MessageCircle className="h-3 w-3" />
                      Order via WhatsApp
                    </a>
                  )}
                </p>
              </div>
              <div className="flex shrink-0 items-center rounded-sm border">
                <button
                  type="button"
                  aria-label={`Remove one ${active.name}`}
                  disabled={activeQty === 0}
                  onClick={() => updateQuantity(active.id, activeQty - 1)}
                  className="grid h-11 w-10 place-items-center hover:bg-muted disabled:opacity-40"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="w-7 text-center text-sm tabular-nums">{activeQty}</span>
                <button
                  type="button"
                  aria-label={`Add one ${active.name}`}
                  disabled={activeQty >= active.stock}
                  onClick={() => engineRef.current?.pick(active.id)}
                  className="grid h-11 w-10 place-items-center hover:bg-muted disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Drag a pack into the basket, or tap it.</p>
          )}

          <div className="ml-auto flex items-center gap-5">
            <button
              type="button"
              onClick={openCart}
              className="hidden whitespace-nowrap text-sm underline-offset-4 hover:underline sm:block"
            >
              {count === 0
                ? 'Basket is empty'
                : `${count} ${count === 1 ? 'item' : 'items'} · ${formatPrice(subtotal)}`}
            </button>
            {count > 0 && (
              <Link
                href="/checkout"
                className="whitespace-nowrap rounded-sm bg-primary px-4 py-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 sm:px-5"
              >
                Checkout<span className="sm:hidden"> · {formatPrice(subtotal)}</span>
              </Link>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
