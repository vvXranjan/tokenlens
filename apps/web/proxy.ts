import { type NextRequest, NextResponse } from "next/server";
import { checkBasicAuth, isDemoReadOnly } from "./src/lib/auth";

/**
 * Password-protects the dashboard. The OpenAI-compatible API under
 * /api/v1 is excluded: callers authenticate there with their provider key.
 * /about is public. Server actions re-check auth themselves (see
 * src/lib/require-auth.ts).
 */
export function proxy(request: NextRequest) {
  // The About page is public so the project can be linked from anywhere.
  if (request.nextUrl.pathname === "/about") return NextResponse.next();
  const auth = checkBasicAuth(
    request.headers.get("authorization"),
    process.env.DASHBOARD_PASSWORD,
    process.env.NODE_ENV,
    isDemoReadOnly(),
  );
  if (auth.ok) return NextResponse.next();
  if (auth.reason === "not_configured") {
    return new NextResponse("Set DASHBOARD_PASSWORD to use the TokenLens dashboard.", { status: 503 });
  }
  return new NextResponse("Authentication required.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="TokenLens", charset="UTF-8"' },
  });
}

export const config = {
  matcher: ["/((?!api/v1/|_next/static|_next/image|favicon.ico).*)"],
};
