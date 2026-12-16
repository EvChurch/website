import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { getAuth0Client } from '@/auth/auth0-client'
import { getAuth0SessionFromHeaders } from '@/auth/auth0-session'
import { readAuth0Config } from '@/auth/auth0-config'
import { safeAdminReturnTo } from '@/auth/safe-admin-return'
import { safeMemberReturnTo } from '@/auth/safe-member-return'
import { KIDS_ENROLMENT_LAUNCHER_HREF } from '@/lib/launcher/constants'
import { findMissingPathRedirect } from '@/lib/missing-paths'
import { reminderAttendanceHref } from '@/lib/members/attendance-links'
import {
  encodePublicPathHeader,
  isEligiblePublicPath,
  isEligibleRedirectPath,
  matchesPathPrefix,
  normalizePublicPath,
  PUBLIC_PATH_HEADER,
} from '@/lib/public-paths'

const LEGACY_KIDS_ENROLMENT_PATHS = new Set([
  '/kids/enrolment',
  '/kids/enrollment',
])

export async function proxy(request: NextRequest) {
  const isAdminAuthRoute = matchesPathPrefix(request.nextUrl.pathname, '/auth')
  const isAdminRoute = matchesPathPrefix(request.nextUrl.pathname, '/admin')
  const isAdminApiRoute = matchesPathPrefix(request.nextUrl.pathname, '/api')
  const isCourseRoute = matchesPathPrefix(request.nextUrl.pathname, '/members/courses')
  const normalizedPath = normalizePublicPath(request.nextUrl.pathname)
  const isEligiblePath = normalizedPath !== null && isEligibleRedirectPath(normalizedPath)

  if (
    !isAdminAuthRoute &&
    !isAdminRoute &&
    !isAdminApiRoute &&
    !isCourseRoute
  ) {
    if (matchesPathPrefix(request.nextUrl.pathname, '/shared/leader-resources')) {
      const requestHeaders = new Headers(request.headers)
      requestHeaders.delete(PUBLIC_PATH_HEADER)
      requestHeaders.set('x-ev-shared-resource', '1')
      const sharedResponse = NextResponse.next({ request: { headers: requestHeaders } })
      sharedResponse.headers.set('Cache-Control', 'private, no-store, max-age=0')
      sharedResponse.headers.set('Referrer-Policy', 'no-referrer')
      sharedResponse.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet')
      return sharedResponse
    }
    if (!isEligiblePath) {
      const requestHeaders = new Headers(request.headers)
      requestHeaders.delete(PUBLIC_PATH_HEADER)
      return NextResponse.next({ request: { headers: requestHeaders } })
    }
    if (normalizedPath === '/page/368') {
      const destination = reminderAttendanceHref(request.nextUrl.searchParams)
      return destination
        ? NextResponse.redirect(new URL(destination, request.url))
        : new NextResponse('That attendance link is invalid.', { status: 400 })
    }
    if (
      normalizedPath === '/reimbursement' ||
      (normalizedPath === '/' && request.nextUrl.searchParams.get('launcher') === 'reimbursement')
    ) {
      return NextResponse.redirect(new URL('/members/reimbursements', request.url))
    }
    if (LEGACY_KIDS_ENROLMENT_PATHS.has(normalizedPath)) {
      return NextResponse.redirect(
        new URL(KIDS_ENROLMENT_LAUNCHER_HREF, request.url),
      )
    }
    let destination: string | null = null
    try {
      destination = await findMissingPathRedirect(normalizedPath)
    } catch {
      console.error({
        category: 'missing-path-redirect-lookup-failed',
        path: normalizedPath,
      })
    }
    if (destination) return NextResponse.redirect(new URL(destination, request.url))

    const requestHeaders = new Headers(request.headers)
    requestHeaders.delete(PUBLIC_PATH_HEADER)
    if (!isEligiblePublicPath(normalizedPath)) {
      return NextResponse.next({ request: { headers: requestHeaders } })
    }
    const encodedPath = encodePublicPathHeader(normalizedPath)
    if (encodedPath) requestHeaders.set(PUBLIC_PATH_HEADER, encodedPath)
    return NextResponse.next({ request: { headers: requestHeaders } })
  }

  let response: NextResponse
  try {
    response = await getAuth0Client().middleware(request)
  } catch {
    if (isAdminRoute || isAdminAuthRoute || isCourseRoute) {
      return new NextResponse('Authentication is temporarily unavailable.', {
        status: 503,
        headers: { 'Cache-Control': 'private, no-store, max-age=0' },
      })
    }
    return NextResponse.next()
  }

  if (!isAdminRoute && !isCourseRoute) return response

  const identity = await getAuth0SessionFromHeaders(request.headers)
  if (identity) return response

  const config = readAuth0Config()
  const login = new URL('/auth/login', config.appBaseUrl)
  login.searchParams.set(
    'returnTo',
    (isCourseRoute ? safeMemberReturnTo : safeAdminReturnTo)(
      `${request.nextUrl.pathname}${request.nextUrl.search}`,
    ),
  )
  const loginResponse = NextResponse.redirect(login)
  loginResponse.headers.set('Cache-Control', 'private, no-store, max-age=0')
  return loginResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|robots.txt|sitemap.xml|manifest.webmanifest).*)',
  ],
}
