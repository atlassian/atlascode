import { workspace } from 'vscode';

import { decodeBytes, decodeFileContent, toTextDecoderLabel } from './encoding';

// 'café' encoded as windows-1252 / latin-1
const CP1252_CAFE = new Uint8Array([0x63, 0x61, 0x66, 0xe9]);
const UTF8_CAFE = new Uint8Array([0x63, 0x61, 0x66, 0xc3, 0xa9]);

describe('encoding', () => {
    describe('toTextDecoderLabel', () => {
        it.each([
            [undefined, 'utf-8'],
            ['utf8', 'utf-8'],
            ['utf8bom', 'utf-8'],
            ['utf16le', 'utf-16le'],
            ['windows1252', 'windows-1252'],
            ['Windows1250', 'windows-1250'],
            ['iso88591', 'iso-8859-1'],
            ['iso885915', 'iso-8859-15'],
            ['shiftjis', 'shift_jis'],
            ['gbk', 'gbk'],
        ])('maps %s to %s', (input, expected) => {
            expect(toTextDecoderLabel(input)).toBe(expected);
        });
    });

    describe('decodeBytes', () => {
        it('decodes using the configured encoding', () => {
            expect(decodeBytes(CP1252_CAFE, 'windows1252')).toBe('café');
        });

        it('defaults to UTF-8', () => {
            expect(decodeBytes(UTF8_CAFE, undefined)).toBe('café');
        });

        it('prefers a UTF-8 BOM over the configured encoding', () => {
            const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...UTF8_CAFE]);
            expect(decodeBytes(withBom, 'windows1252')).toBe('café');
        });

        it('falls back to UTF-8 for unsupported encodings', () => {
            expect(decodeBytes(UTF8_CAFE, 'notarealencoding')).toBe('café');
        });
    });

    describe('decodeFileContent', () => {
        it('reads files.encoding for the given resource', () => {
            const get = jest.fn().mockReturnValue('windows1252');
            const getConfiguration = jest.spyOn(workspace, 'getConfiguration').mockReturnValue({ get } as any);
            const resource = { fsPath: '/repo/file.txt' } as any;

            expect(decodeFileContent(CP1252_CAFE, resource)).toBe('café');
            expect(getConfiguration).toHaveBeenCalledWith('files', resource);
            expect(get).toHaveBeenCalledWith('encoding');
        });
    });
});
