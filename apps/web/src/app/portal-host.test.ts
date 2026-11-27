/** Purpose: Verify Mod Portal host detection and empty-route resolution. Input: representative hostnames and account roles. Output: Vitest assertions. */
import { describe, expect, it } from 'vitest';
import { isModPortalHost, resolveRootRoute } from './portal-host';

describe('portal host routing', describePortalHostRouting);

/** Register host-detection and empty-route unit tests. @returns No value. */
function describePortalHostRouting(): void {
  it(
    'recognizes mod.* subdomains regardless of case or surrounding whitespace',
    detectsModHosts,
  );
  it(
    'rejects non-mod hosts, nested mod labels and incomplete prefixes',
    rejectsNonModHosts,
  );
  it(
    'routes unauthenticated visitors to mod-portal on mod.* hosts and login elsewhere',
    routesUnauthenticatedVisitors,
  );
  it(
    'preserves authenticated default routes for mod and standard accounts on any host',
    preservesAuthenticatedRoutes,
  );
}

/** Match valid production, staging and local mod subdomains. @returns No value. */
function detectsModHosts(): void {
  expect(isModPortalHost('mod.pumo.uk')).toBe(true);
  expect(isModPortalHost('mod.staging.pumo.uk')).toBe(true);
  expect(isModPortalHost('mod.localhost')).toBe(true);
  expect(isModPortalHost('MOD.PUMO.UK')).toBe(true);
  expect(isModPortalHost('  Mod.Dev.Pumo.Uk  ')).toBe(true);
}

/** Reject main domains, lookalike prefixes, nested mod segments and malformed values. @returns No value. */
function rejectsNonModHosts(): void {
  expect(isModPortalHost('pumo.uk')).toBe(false);
  expect(isModPortalHost('www.pumo.uk')).toBe(false);
  expect(isModPortalHost('modpumo.uk')).toBe(false);
  expect(isModPortalHost('app.mod.pumo.uk')).toBe(false);
  expect(isModPortalHost('localhost')).toBe(false);
  expect(isModPortalHost('127.0.0.1')).toBe(false);
  expect(isModPortalHost('')).toBe(false);
  expect(isModPortalHost('   ')).toBe(false);
  expect(isModPortalHost('mod.')).toBe(false);
  expect(isModPortalHost('mod.   ')).toBe(false);
}

/** Direct signed-out empty-path traffic based on hostname. @returns No value. */
function routesUnauthenticatedVisitors(): void {
  expect(resolveRootRoute(null, 'mod.pumo.uk')).toBe('/mod-portal');
  expect(resolveRootRoute(undefined, 'mod.staging.pumo.uk')).toBe(
    '/mod-portal',
  );
  expect(resolveRootRoute(null, 'pumo.uk')).toBe('/login');
  expect(resolveRootRoute(undefined, 'localhost')).toBe('/login');
  expect(resolveRootRoute(null, '127.0.0.1')).toBe('/login');
}

/** Keep existing post-login empty-path destinations unchanged across hosts. @returns No value. */
function preservesAuthenticatedRoutes(): void {
  expect(resolveRootRoute('mod', 'mod.pumo.uk')).toBe('/mod/users');
  expect(resolveRootRoute('mod', 'pumo.uk')).toBe('/mod/users');
  expect(resolveRootRoute('user', 'mod.pumo.uk')).toBe('/overview');
  expect(resolveRootRoute('user', 'pumo.uk')).toBe('/overview');
}
