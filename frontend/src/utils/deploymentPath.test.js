import { describe, test, expect } from 'vitest';
import { deploymentPath, isDeploymentPath } from './deploymentPath';

const PER_LANGUAGE = { en: '/help', es: '/es/help', ca: '/ca/help' };

describe('the address of a page of a deployment', () => {
  test('one address is that address, in any language', () => {
    for (const language of ['en', 'es', 'ca', 'eu', ''])
      expect(deploymentPath('/help', language)).toBe('/help');
  });

  test('one per language is the reader’s, and English for a language without one', () => {
    expect(deploymentPath(PER_LANGUAGE, 'es')).toBe('/es/help');
    expect(deploymentPath(PER_LANGUAGE, 'ca')).toBe('/ca/help');
    expect(deploymentPath(PER_LANGUAGE, 'eu')).toBe('/help');
    expect(deploymentPath(PER_LANGUAGE, undefined)).toBe('/help');
  });

  test('no such page is no address', () => {
    expect(deploymentPath(null, 'es')).toBeNull();
    expect(isDeploymentPath(null, '/help')).toBe(false);
  });

  test('the page is on screen under any of its addresses, as the router matches them', () => {
    for (const path of ['/help', '/es/help', '/ca/help', '/ES/help/'])
      expect(isDeploymentPath(PER_LANGUAGE, path), path).toBe(true);
    expect(isDeploymentPath(PER_LANGUAGE, '/help/more')).toBe(false);
    expect(isDeploymentPath(PER_LANGUAGE, '/es')).toBe(false);
    expect(isDeploymentPath('/help', '/help/')).toBe(true);
    expect(isDeploymentPath('/', '/')).toBe(true);
    expect(isDeploymentPath('/help', '/')).toBe(false);
  });
});
