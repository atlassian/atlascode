import { Uri, workspace } from 'vscode';

// VS Code's `files.encoding` ids that don't map to a WHATWG encoding label by simple rewriting
const SPECIAL_ENCODING_LABELS: Record<string, string> = {
    utf8: 'utf-8',
    utf8bom: 'utf-8',
    utf16le: 'utf-16le',
    utf16be: 'utf-16be',
    cp866: 'ibm866',
    koi8r: 'koi8-r',
    koi8u: 'koi8-u',
    koi8ru: 'koi8-u',
    macroman: 'macintosh',
    shiftjis: 'shift_jis',
    eucjp: 'euc-jp',
    euckr: 'euc-kr',
    big5hkscs: 'big5',
};

/**
 * Converts a VS Code `files.encoding` id (e.g. `windows1252`, `iso88591`) into a label `TextDecoder` understands.
 */
export function toTextDecoderLabel(vscodeEncoding: string | undefined): string {
    const encoding = (vscodeEncoding || 'utf8').toLowerCase();

    if (SPECIAL_ENCODING_LABELS[encoding]) {
        return SPECIAL_ENCODING_LABELS[encoding];
    }

    const windows = encoding.match(/^windows(\d{3,4})$/);
    if (windows) {
        return `windows-${windows[1]}`;
    }

    const iso = encoding.match(/^iso8859(\d{1,2})$/);
    if (iso) {
        return `iso-8859-${iso[1]}`;
    }

    return encoding;
}

/**
 * Decodes bytes with the given VS Code encoding id, falling back to UTF-8 if the encoding isn't supported.
 * A UTF-8 or UTF-16 byte order mark always takes precedence over the configured encoding.
 */
export function decodeBytes(bytes: Uint8Array, vscodeEncoding: string | undefined): string {
    let label = toTextDecoderLabel(vscodeEncoding);

    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
        label = 'utf-8';
    } else if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        label = 'utf-16le';
    } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
        label = 'utf-16be';
    }

    try {
        return new TextDecoder(label).decode(bytes);
    } catch {
        return new TextDecoder('utf-8').decode(bytes);
    }
}

/**
 * Decodes file contents using the `files.encoding` setting that applies to `resource`, the same way
 * VS Code's built-in git extension does when showing a file at a given commit.
 */
export function decodeFileContent(bytes: Uint8Array, resource?: Uri): string {
    const encoding = workspace.getConfiguration('files', resource).get<string>('encoding');
    return decodeBytes(bytes, encoding);
}
