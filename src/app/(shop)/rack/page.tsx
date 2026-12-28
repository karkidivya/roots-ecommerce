import type { Metadata } from 'next';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { categories as categoriesTable, products as productsTable } from '@/lib/db/schema';
import { RackShop, type RackCategory } from '@/components/rack/rack-shop';

export const revalidate = 60;

export const metadata: Metadata = {
  title: 'Shop the Rack',
  description:
    'Browse our sattu, grains and flours on a 3D rack and drop what you want into your basket.',
  alternates: { canonical: '/rack' },
};

export default async function RackPage() {
  const rows = await db
    .select({ product: productsTable, category: categoriesTable.name })
    .from(productsTable)
    .leftJoin(categoriesTable, eq(productsTable.categoryId, categoriesTable.id))
    .where(eq(productsTable.isActive, true))
    .orderBy(
      asc(categoriesTable.sortOrder),
      asc(categoriesTable.name),
      // Same "featured" order as /products
      sql`CASE WHEN ${productsTable.sortOrder} = 0 THEN 999999 ELSE ${productsTable.sortOrder} END ASC`,
      desc(productsTable.createdAt)
    );

  const byName = new Map<string, RackCategory>();
  for (const { product, category } of rows) {
    const name = category ?? 'More from us';
    if (!byName.has(name)) byName.set(name, { name, products: [] });
    byName.get(name)!.products.push(product);
  }

  return <RackShop categories={[...byName.values()]} />;
}
