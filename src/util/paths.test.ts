import { isSameOrInside } from './paths';

describe('isSameOrInside', () => {
    it.each([
        ['/work/app', '/work/app', '/', true],
        ['/work/app/src/a.ts', '/work/app', '/', true],
        ['/work/app-web/a.ts', '/work/app', '/', false],
        ['/a.ts', '/', '/', true],
        ['C:\\work\\app\\a.ts', 'C:\\work\\app', '\\', true],
        ['C:\\work\\app-web\\a.ts', 'C:\\work\\app', '\\', false],
    ])('%s inside %s', (child, parent, separator, expected) => {
        expect(isSameOrInside(child, parent, separator)).toBe(expected);
    });
});
