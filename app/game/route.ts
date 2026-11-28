import { NextRequest, NextResponse } from 'next/server';

// The client is a static game shell served from public/game.html. Keep the
// human-facing invite URL as /game?room=xxxxxx and redirect while preserving
// every query parameter (room, theme, spectate, match, round, ...).
export function GET(request: NextRequest) {
  const target = new URL(request.url);
  // Use a relative Location so the public domain from the incoming request is
  // preserved. Next's request.nextUrl can carry the internal localhost origin
  // behind the AIOA proxy, which would send invited players to localhost.
  return new NextResponse(null, {
    status: 307,
    headers: {
      location: `/game.html${target.search}`,
      'cache-control': 'no-store',
    },
  });
}
