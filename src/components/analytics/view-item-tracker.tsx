'use client';

import { useEffect, useRef } from 'react';
import { trackShop } from '@/lib/analytics';

/** Reports one product view each time a product page is opened. `price` is in paisa. */
export function ViewItemTracker({ id, name, price }: { id: string; name: string; price: number }) {
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (sent.current === id) return;
    sent.current = id;
    trackShop('view', [{ id, name, price, quantity: 1 }]);
  }, [id, name, price]);
  return null;
}
