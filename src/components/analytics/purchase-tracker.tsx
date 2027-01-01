'use client';

import { useEffect } from 'react';
import { trackPurchase } from '@/lib/analytics';

/**
 * Reports a completed order to GA4, Meta Pixel and TikTok Pixel once per order,
 * so a page refresh doesn't double-count. `value` is in rupees (not paisa).
 */
export function PurchaseTracker({
  orderNumber,
  value,
  currency = 'NPR',
}: {
  orderNumber: string;
  value: number;
  currency?: string;
}) {
  useEffect(() => trackPurchase(orderNumber, value, currency), [orderNumber, value, currency]);
  return null;
}
