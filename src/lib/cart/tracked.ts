import { fromCart, trackShop } from '@/lib/analytics';
import { useCartStore, type CartItem } from './store';

/**
 * Cart changes that are also reported to analytics. The amount reported is what
 * actually changed, so hitting the stock limit is not counted as an add.
 * The 3D rack deliberately uses the store directly and is not tracked.
 */
function change(productId: string, variantId: string | undefined, action: () => void) {
  const find = () =>
    useCartStore.getState().items.find((i) => i.productId === productId && i.variantId === variantId);
  const before = find();
  action();
  const after = find();
  const delta = (after?.quantity ?? 0) - (before?.quantity ?? 0);
  const item = after ?? before;
  if (item && delta !== 0) {
    trackShop(delta > 0 ? 'add' : 'remove', [fromCart(item, Math.abs(delta))]);
  }
}

export const addItem = (item: CartItem) =>
  change(item.productId, item.variantId, () => useCartStore.getState().addItem(item));

export const updateQuantity = (productId: string, quantity: number, variantId?: string) =>
  change(productId, variantId, () =>
    useCartStore.getState().updateQuantity(productId, quantity, variantId)
  );

export const removeItem = (productId: string, variantId?: string) =>
  change(productId, variantId, () => useCartStore.getState().removeItem(productId, variantId));
