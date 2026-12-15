import { describe, expect, it } from 'vitest';
import { isLicenceBypassed } from './licence-bypass';

describe('isLicenceBypassed', () => {
  it('bypasses only listed stores, ignoring case and spaces', () => {
    expect(isLicenceBypassed('muunsdeco', ' MuunsDeco , other ')).toBe(true);
    expect(isLicenceBypassed('other', 'muunsdeco,other')).toBe(true);
    expect(isLicenceBypassed('stranger', 'muunsdeco,other')).toBe(false);
  });

  it('bypasses nothing when the list is empty or unset', () => {
    expect(isLicenceBypassed('muunsdeco', '')).toBe(false);
    expect(isLicenceBypassed('muunsdeco', undefined)).toBe(false);
    expect(isLicenceBypassed('muunsdeco', ' , ')).toBe(false);
  });

  it('never matches a missing or blank store name', () => {
    expect(isLicenceBypassed(null, 'muunsdeco')).toBe(false);
    expect(isLicenceBypassed('  ', ' ,muunsdeco')).toBe(false);
  });

  it('does not match partial names', () => {
    expect(isLicenceBypassed('muuns', 'muunsdeco')).toBe(false);
  });
});
