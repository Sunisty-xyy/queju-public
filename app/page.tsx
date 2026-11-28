import { cookies } from 'next/headers';

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const cookieTheme = (await cookies()).get('riichi_theme')?.value;
  const requestedTheme = typeof params.theme === 'string' ? params.theme : '';
  const effectiveTheme = requestedTheme === 'cat' || requestedTheme === 'wa'
    ? requestedTheme
    : cookieTheme === 'cat' ? 'cat' : cookieTheme === 'wa' ? 'wa' : '';
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) value.forEach((entry) => query.append(key, entry));
    else if (value !== undefined) query.set(key, value);
  }
  if (effectiveTheme) query.set('theme', effectiveTheme);
  const suffix = query.size ? `?${query.toString()}` : '';
  const gameQuery = suffix ? `?v=359-layout-final&${suffix.slice(1)}` : '?v=359-layout-final';
  const themeBootstrap = `
    (() => {
      try {
        const profile = JSON.parse(localStorage.getItem('queju-riichi-player-profile-v1') || '{}');
        const requested = new URLSearchParams(location.search).get('theme');
        const theme = requested === 'cat' || requested === 'wa'
          ? requested
          : profile.tableTheme === 'cat_cloud' ? 'cat' : 'wa';
        const background = theme === 'cat'
          ? 'url("/assets/art/backgrounds/loading_legend_cat_v1.webp?v=20261126-theme") center / cover no-repeat #f7f1ff'
          : 'url("/assets/art/backgrounds/loading_legend_v2.webp?v=270") center / cover no-repeat #071b14';
        document.documentElement.dataset.uiTheme = theme;
        document.documentElement.style.setProperty('--boot-page-bg', background);
        document.body.style.background = theme === 'cat' ? '#f7f1ff' : '#071b14';
      } catch {}
    })();
  `;
  return (
    <main style={{
      position: 'fixed',
      inset: 0,
      background: effectiveTheme === 'cat'
        ? 'url("/assets/art/backgrounds/loading_legend_cat_v1.webp?v=20261126-theme") center / cover no-repeat #f7f1ff'
        : effectiveTheme === 'wa'
          ? 'url("/assets/art/backgrounds/loading_legend_v2.webp?v=270") center / cover no-repeat #071b14'
          : 'var(--boot-page-bg, #071b14)',
    }}>
      <script dangerouslySetInnerHTML={{ __html: themeBootstrap }} />
      <iframe
        title="雀牌传说"
        src={`/game.html${gameQuery}`}
        allow="fullscreen; autoplay"
        style={{ width: '100%', height: '100%', border: 0 }}
      />
    </main>
  );
}

