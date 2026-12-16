import type { Metadata, Viewport } from 'next';
import './globals.css';
import MarketingPixels from '@/components/MarketingPixels';

export const metadata: Metadata = {
  title: 'Aline Abaya Couture — Chic Abaya Made in UAE 🇦🇪',
  description: 'Vente de chic abaya made in UAE 🇦🇪 | Soyez les bienvenues | Livraison disponible 58 wilayas | 📞 0793496976',
  keywords: ['abaya', 'abaya made in UAE', 'couture', 'Algérie', '58 wilayas', 'Aline Abaya Couture'],
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0B0B0B',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="fr"><body>{children}<MarketingPixels /></body></html>;
}
