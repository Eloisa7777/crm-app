
import { NextResponse, type NextRequest } from "next/server";
import { getFirebaseAdminServices } from "@/lib/firebaseAdmin";

// ============================================================
// 1. Public Routes
// ============================================================

const PUBLIC_PATHS = [
  "/login",
  "/api/login",
  "/api/logout",
  "/api/internal/gcp-subject-token",
];

// ============================================================
// 2. Valid CRM Roles
// ============================================================

const VALID_ROLES = [
  "admin",
  "yjpo",
  "yjest",
  "subsup",
  "general",
];

// ============================================================
// 3. Page Permissions
// ============================================================

const PAGE_PERMISSIONS = [
  { paths: ["/projectlist.html"], permission: "quote", fallback: "/login" },
  { paths: ["/upcoming.html"], permission: "upcoming", fallback: "/login" },
  { paths: ["/"], permission: "dashboard", fallback: "/login" },
  { paths: ["/quote"], permission: "quote", fallback: "/login" },
  { paths: ["/projects"], permission: "projects", fallback: "/login" },
  { paths: ["/purchase-orders"], permission: "purchaseOrders", fallback: "/login" },
  { paths: ["/suppliers"], permission: "suppliers", fallback: "/login" },
  { paths: ["/subcontractors"], permission: "subcontractors", fallback: "/login" },
  { paths: ["/bills"], permission: "bills", fallback: "/login" },
  { paths: ["/clients"], permission: "clients", fallback: "/login" },
  { paths: ["/invoices"], permission: "invoices", fallback: "/login" },
  { paths: ["/sub-invoices"], permission: "subInvoices", fallback: "/login" },
  { paths: ["/settings"], permission: "settings", fallback: "/login" },
];

// ============================================================
// 4. Session Configuration
// ============================================================

const SESSION_COOKIE_NAME = "yj_session";

// ============================================================
// 5. Helpers
// ============================================================

function matchesPath(
  pathname: string,
  allowedPaths: string[]
) {
  return allowedPaths.some(
    (path) =>
      pathname === path ||
      (path !== "/" && pathname.startsWith(`${path}/`))
  );
}

function isPublicPath(pathname: string) {
  return matchesPath(pathname, PUBLIC_PATHS);
}

// ------------------------------------------------------------
// Redirect to Login
// ------------------------------------------------------------

function redirectToLogin(request: NextRequest) {
  const response = NextResponse.redirect(
    new URL("/login", request.url)
  );

  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });

  return response;
}

// ------------------------------------------------------------
// API Unauthorized Response
// ------------------------------------------------------------

function unauthorizedApi(
  message: string,
  status = 401
) {
  return NextResponse.json(
    {
      success: false,
      error: message,
    },
    { status }
  );
}

// ------------------------------------------------------------
// Pass Verified Identity to Downstream Request
// ------------------------------------------------------------

function nextWithAuth(
  request: NextRequest,
  uid: string,
  roleId: string
) {
  const requestHeaders = new Headers(request.headers);

  // Always overwrite client-supplied values.
  requestHeaders.set("x-crm-uid", uid);
  requestHeaders.set("x-crm-role-id", roleId);

  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
}

// ============================================================
// 6. Main Proxy
// ============================================================

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // ----------------------------------------------------------
  // 6.1 Public Routes
  // ----------------------------------------------------------

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const isApi = pathname.startsWith("/api/");

  // ----------------------------------------------------------
  // 6.2 Read Session Cookie
  // ----------------------------------------------------------

  const sessionCookie =
    request.cookies.get(SESSION_COOKIE_NAME)?.value;

  if (!sessionCookie) {
    if (isApi) {
      return unauthorizedApi(
        "AUTHENTICATION_REQUIRED",
        401
      );
    }

    return redirectToLogin(request);
  }

  try {
    // --------------------------------------------------------
    // 6.3 Initialize Firebase Admin
    // --------------------------------------------------------

    const { adminAuth, adminDb } =
      await getFirebaseAdminServices();

    // --------------------------------------------------------
    // 6.4 Verify Firebase Session
    // --------------------------------------------------------

    const decodedToken =
      await adminAuth.verifySessionCookie(
        sessionCookie,
        true
      );

    const uid = decodedToken.uid;

    if (!uid) {
      if (isApi) {
        return unauthorizedApi("INVALID_SESSION", 401);
      }

      return redirectToLogin(request);
    }

    // --------------------------------------------------------
    // 6.5 Read User
    // --------------------------------------------------------

    const userSnapshot = await adminDb
      .collection("users")
      .doc(uid)
      .get();

    if (!userSnapshot.exists) {
      if (isApi) {
        return unauthorizedApi("USER_NOT_FOUND", 403);
      }

      return redirectToLogin(request);
    }

    const userData = userSnapshot.data() || {};

    // --------------------------------------------------------
    // 6.6 Check User Active
    // --------------------------------------------------------

    if (userData.Active !== true) {
      if (isApi) {
        return unauthorizedApi("USER_INACTIVE", 403);
      }

      return redirectToLogin(request);
    }

    // --------------------------------------------------------
    // 6.7 Validate Role ID
    // --------------------------------------------------------

    const roleId = userData.roleId;

    if (
      typeof roleId !== "string" ||
      !VALID_ROLES.includes(roleId)
    ) {
      if (isApi) {
        return unauthorizedApi("INVALID_ROLE", 403);
      }

      return redirectToLogin(request);
    }

    // --------------------------------------------------------
    // 6.8 Read Role
    // --------------------------------------------------------

    const roleSnapshot = await adminDb
      .collection("roles")
      .doc(roleId)
      .get();

    if (!roleSnapshot.exists) {
      if (isApi) {
        return unauthorizedApi("ROLE_NOT_FOUND", 403);
      }

      return redirectToLogin(request);
    }

    const roleData = roleSnapshot.data() || {};

    // --------------------------------------------------------
    // 6.9 Validate Role
    // --------------------------------------------------------

    if (
      typeof roleData.rolename !== "string" ||
      roleData.rolename.toLowerCase() !==
        roleId.toLowerCase()
    ) {
      if (isApi) {
        return unauthorizedApi("INVALID_ROLE", 403);
      }

      return redirectToLogin(request);
    }

    // --------------------------------------------------------
    // 6.10 Check Role Active Status
    // --------------------------------------------------------

    if (roleData.active === false) {
      if (isApi) {
        return unauthorizedApi("ROLE_DISABLED", 403);
      }

      return redirectToLogin(request);
    }

    const permissions = roleData.permissions || {};

    // --------------------------------------------------------
    // 6.11 API Routes
    //
    // Proxy verifies authentication and role.
    // API handlers must still check their own permissions.
    // --------------------------------------------------------

    if (isApi) {
      return nextWithAuth(request, uid, roleId);
    }

    // --------------------------------------------------------
    // 6.12 Admin Access
    // --------------------------------------------------------

    if (roleId === "admin") {
      return nextWithAuth(request, uid, roleId);
    }

    // --------------------------------------------------------
    // 6.13 Find Page Permission
    // --------------------------------------------------------

    const pageRule = PAGE_PERMISSIONS.find(
      (rule) => matchesPath(pathname, rule.paths)
    );

    // Unknown routes remain accessible to authenticated users.
    if (!pageRule) {
      return nextWithAuth(request, uid, roleId);
    }

    // --------------------------------------------------------
    // 6.14 Check Permission
    // --------------------------------------------------------

    const hasPermission =
      permissions[pageRule.permission] === true;

    if (!hasPermission) {
      console.warn("[Proxy] Permission denied:", {
        uid,
        roleId,
        pathname,
        permission: pageRule.permission,
      });

      return NextResponse.redirect(
        new URL(pageRule.fallback, request.url)
      );
    }

    // --------------------------------------------------------
    // 6.15 Access Granted
    // --------------------------------------------------------

    return nextWithAuth(request, uid, roleId);

  } catch (error) {
    console.error("[Proxy] Authentication/RBAC failed:", {
      message:
        error instanceof Error
          ? error.message
          : String(error),
    });

    if (isApi) {
      return unauthorizedApi("INVALID_SESSION", 401);
    }

    return redirectToLogin(request);
  }
}

// ============================================================
// 7. Proxy Matcher
// ============================================================

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|logo.png).*)",
  ],
};
