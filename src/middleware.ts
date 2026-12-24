import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function middleware(request: NextRequest) {
  const response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            request.cookies.set(name, value);
            response.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  const allCookies = request.cookies.getAll();
  const hadSessionCookies = allCookies.some(
    (cookie) =>
      (cookie.name.startsWith("sb-") && cookie.name.includes("-auth-token")) ||
      cookie.name === "user_role" ||
      cookie.name === "auth_login_method" ||
      cookie.name === "ms_graph_access" ||
      cookie.name === "ms_graph_refresh"
  );

  // This will refresh session if needed
  let user = null;
  let authExpired = false;
  let transientAuthError = false;
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error) {
      const msg = (error.message || "").toLowerCase();
      const status = (error as { status?: number }).status;
      const isTransient =
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        msg.includes("fetch failed") ||
        msg.includes("network") ||
        msg.includes("timeout") ||
        msg.includes("econnreset");
      if (isTransient) {
        transientAuthError = true;
      } else {
        authExpired = true;
        // Clear stale auth cookies to prevent header bloat and 431 errors
        allCookies.forEach((cookie) => {
          if (cookie.name.startsWith("sb-") && cookie.name.includes("-auth-token")) {
            response.cookies.delete(cookie.name);
          }
        });
      }
    } else {
      user = data.user;
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("Middleware auth check failed:", err);
    transientAuthError = true;
  }

  // Check if the request is for protected routes (exact segment match to prevent matching /peers.ico etc)
  const pathname = request.nextUrl.pathname;
  const isProtectedRoute =
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname === "/faculty" ||
    pathname.startsWith("/faculty/") ||
    pathname === "/faculty-portal" ||
    pathname.startsWith("/faculty-portal/") ||
    pathname === "/peer" ||
    pathname.startsWith("/peer/") ||
    pathname === "/student" ||
    pathname.startsWith("/student/") ||
    pathname === "/superadmin" ||
    pathname.startsWith("/superadmin/") ||
    pathname === "/incharge" ||
    pathname.startsWith("/incharge/");

  // If accessing protected route without authenticated user, redirect to login
  // (do not wipe cookies on transient network failures)
  if (isProtectedRoute && !user && !transientAuthError) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set(
      "redirectTo",
      request.nextUrl.pathname + request.nextUrl.search
    );
    if (hadSessionCookies || authExpired) {
      loginUrl.searchParams.set("session_expired", "true");
    }

    const redirectRes = NextResponse.redirect(loginUrl);
    const staleCookieNames = [
      "user_role",
      "auth_login_method",
      "ms_graph_access",
      "ms_graph_refresh",
      "active_faculty_dept_id",
      "active_peer_tutor_id",
      "active_student_id",
    ];
    for (const name of staleCookieNames) {
      redirectRes.cookies.delete(name);
    }
    allCookies.forEach((cookie) => {
      if (
        (cookie.name.startsWith("sb-") && cookie.name.includes("-auth-token")) ||
        cookie.name.startsWith("sb-ms-connect-auth")
      ) {
        redirectRes.cookies.delete(cookie.name);
      }
    });
    return redirectRes;
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder static files
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
