// Compilation du pilote (scripts/build-driver.ts) : version du SDK visée et SDK présents.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { hasSdk, sdkMajorOf } from '../scripts/build-driver.ts';

describe('build:driver : SDK .NET', () => {
  test('la version majeure se lit dans le TargetFramework', () => {
    expect(sdkMajorOf('<TargetFramework>net10.0-windows10.0.19041.0</TargetFramework>')).toBe(10);
    expect(sdkMajorOf('<TargetFramework>net8.0</TargetFramework>')).toBe(8);
    expect(sdkMajorOf('<TargetFrameworks>netstandard2.0</TargetFrameworks>')).toBeNull();
  });

  test('le projet du pilote donne une version', () => {
    expect(sdkMajorOf(readFileSync(new URL('../../driver/SessionsDesk.Driver.csproj', import.meta.url), 'utf8'))).toBeGreaterThanOrEqual(8);
  });

  test('un SDK plus ancien ne suffit pas', () => {
    const seul8 = '8.0.201 [C:\\Program Files\\dotnet\\sdk]\r\n';
    expect(hasSdk(seul8, 10)).toBe(false);
    expect(hasSdk(seul8 + '10.0.400 [C:\\Program Files\\dotnet\\sdk]\r\n', 10)).toBe(true);
    expect(hasSdk('', 10)).toBe(false);
    expect(hasSdk('1.0.0 [x]\n100.0.1 [x]', 10)).toBe(false);
  });
});
