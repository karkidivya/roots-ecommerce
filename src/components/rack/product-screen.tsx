import { formatPrice } from '@/lib/utils';
import type { Product } from '@/lib/db/schema';

/**
 * A small shop display describing the pack being looked at. Sized in em, so the
 * wall-mounted one can scale with the 3D scene through its font size.
 */
export function ProductScreen({ product, className = '' }: { product?: Product; className?: string }) {
  const onSale = product?.compareAtPrice && product.compareAtPrice > product.price;

  return (
    <div
      className={`rounded-[0.9em] bg-gradient-to-br from-[#d9b36c] via-[#8f6c34] to-[#c39a55] p-[2px] shadow-[0_1.2em_2.4em_-0.6em_rgba(0,0,0,0.65)] ${className}`}
    >
      <div className="h-full rounded-[0.8em] bg-black p-[0.45em]">
        <div className="relative flex h-full flex-col overflow-hidden rounded-[0.45em] bg-[radial-gradient(120%_90%_at_20%_0%,#2f3a22_0%,#171c10_55%,#0e120a_100%)] px-[1.25em] py-[1.1em] text-[#f6efdf]">
          {product ? (
            // The key replays the fade whenever the product changes
            <div key={product.id} className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-500">
              <p className="font-serif text-[1.4em] leading-[1.15]">{product.name}</p>
              {product.shortDescription && (
                <p className="mt-[0.35em] text-[0.86em] text-[#f6efdf]/70">{product.shortDescription}</p>
              )}
              <p className="mt-[0.5em] flex flex-wrap items-baseline gap-x-[0.6em]">
                <span className="font-serif text-[1.4em] text-[#ecc67f]">{formatPrice(product.price)}</span>
                {onSale && (
                  <span className="text-[0.82em] text-[#f6efdf]/60 line-through">
                    {formatPrice(product.compareAtPrice!)}
                  </span>
                )}
                <span className="text-[0.82em] text-[#f6efdf]/70">
                  {product.stock > 0 ? `In stock, ${product.stock} available` : 'Sold out'}
                </span>
              </p>
              {product.description && (
                <p className="mt-[0.7em] line-clamp-[8] whitespace-pre-line border-t border-[#ecc67f]/25 pt-[0.7em] text-[0.93em] leading-[1.5] text-[#f6efdf]/90">
                  {product.description}
                </p>
              )}
            </div>
          ) : (
            <div className="my-auto py-[0.4em] text-center">
              <p className="font-serif text-[1.4em] leading-tight">Take your pick</p>
              <p className="mt-[0.5em] text-[0.93em] leading-[1.5] text-[#f6efdf]/75">
                Choose a pack and its story appears here.
              </p>
            </div>
          )}
          {/* Glass reflection */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,rgba(255,255,255,0.09)_0%,rgba(255,255,255,0.03)_28%,transparent_28.5%)]"
          />
        </div>
      </div>
    </div>
  );
}
