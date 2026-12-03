import { NextResponse } from 'next/server';
import { serverClient } from '../../../lib/supabase/server';

export async function GET(request: Request) {
  const origin = process.env.APP_ORIGIN;
  if (!origin) return new Response(null, { status: 503 });

  const destination = new URL('/?view=home', origin);
  const params = new URL(request.url).searchParams;
  const code = params.get('code');
  if (code) {
    try {
      const client = await serverClient();
      const { error } = await client.auth.exchangeCodeForSession(code);
      if (!error) return NextResponse.redirect(destination, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch {
      // Return a generic error without exposing provider details.
    }
  }
  if (!code && !params.has('error') && !params.has('error_code')) {
    return NextResponse.redirect(destination, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  destination.searchParams.set('auth_error', '1');
  return NextResponse.redirect(destination, { headers: { 'Cache-Control': 'private, no-store' } });
}

