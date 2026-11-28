import type { ReactNode } from 'react';

export const metadata = {
  title: '雀牌传说',
  description: '雀牌传说 · 四人立直麻将，服务端权威联机对局',
  manifest: '/manifest.webmanifest',
  openGraph: {
    title: '雀牌传说',
    description: '雀牌传说 · 四人立直麻将，服务端权威联机对局',
    images: [{
      url: '/assets/art/app_icon-512.png',
      width: 512,
      height: 512,
      alt: '雀牌传说',
    }],
  },
  icons: {
    icon: [
      { url: '/favicon.ico?v=265', sizes: 'any' },
      { url: '/assets/art/app_icon-192.png?v=265', type: 'image/png', sizes: '192x192' },
    ],
    apple: [{ url: '/assets/art/apple-touch-icon.png?v=265', sizes: '180x180' }],
  },
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body style={{ margin: 0, background: '#071b14' }}>{children}</body>
    </html>
  );
}
