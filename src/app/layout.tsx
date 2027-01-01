import type { Metadata } from 'next';
import { Inter, Fraunces } from 'next/font/google';
import './globals.css';
import { Toaster } from 'sonner';
import { Analytics } from '@/components/analytics/analytics';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const fraunces = Fraunces({
  subsets: ['latin'],
  variable: '--font-serif',
  display: 'swap',
  weight: ['400', '500', '600', '700'],
});

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || 'Nepal Shop';

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: {
    default: `${APP_NAME} — Buy Sattu (Satu) Online in Nepal | AKSHYATA`,
    template: `%s · ${APP_NAME}`,
  },
  description:
    'Buy AKSHYATA sattu (satu, सातु) online in Nepal — chana, jau & multigrain sattu, slow-roasted and stone-ground. Heritage grains, millet flours and wild honey, farmer-direct. Home delivery in Biratnagar & across Nepal. Cash on delivery.',
  keywords: [
    'sattu',
    'buy sattu online',
    'sattu Nepal',
    'sattu Biratnagar',
    'chana sattu',
    'jau sattu',
    'multigrain sattu',
    'AKSHYATA',
    'Grain Roots',
  ],
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '16x16 32x32 48x48' },
      // Google Search wants multiples of 48px
      { url: '/brand/favicon-48.png', sizes: '48x48', type: 'image/png' },
      { url: '/brand/favicon-96.png', sizes: '96x96', type: 'image/png' },
      { url: '/brand/favicon-144.png', sizes: '144x144', type: 'image/png' },
    ],
    apple: '/brand/apple-touch-icon.png',
  },
  openGraph: {
    images: [{ url: '/brand/og.png', width: 1200, height: 630, alt: APP_NAME }],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${fraunces.variable}`}>
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'OnlineStore',
              name: APP_NAME,
              alternateName: 'AKSHYATA by Grain Roots Food',
              url: APP_URL,
              logo: new URL('/brand/logo.png', APP_URL).toString(),
              description:
                'Buy AKSHYATA sattu, heritage grains and millet flours online in Nepal. Home delivery in Biratnagar and nationwide, cash on delivery.',
              telephone: '+977-9868074388',
              email: 'foodgrainroots@gmail.com',
              address: {
                '@type': 'PostalAddress',
                addressLocality: 'Biratnagar',
                addressRegion: 'Koshi',
                addressCountry: 'NP',
              },
              areaServed: ['Biratnagar', 'Koshi Province', 'Nepal'],
              sameAs: [
                'https://www.instagram.com/grainrootsfood/',
                'https://www.facebook.com/grainrootsfood',
                'https://www.tiktok.com/@grainrootsfood',
              ],
            }),
          }}
        />
      </head>
      <body className="font-sans">
        {children}
        <Toaster richColors position="top-center" />
        <Analytics />
      </body>
    </html>
  );
}
