import { expansionCastTo } from 'testsutil';
import { Position, Range, TextDocument } from 'vscode';

import { issueForKey } from '../../jira/issueForKey';
import { IssueHoverProvider } from './issueHoverProvider';

jest.mock('../../analytics', () => ({}));
jest.mock('../../container', () => ({}));
jest.mock('../../jira/issueForKey', () => ({ issueForKey: jest.fn() }));

function documentFor(line: string): TextDocument {
    return expansionCastTo<TextDocument>({
        getWordRangeAtPosition(position, regex = /\w+/g) {
            for (const match of line.matchAll(regex)) {
                const end = match.index + match[0].length;
                if (match.index <= position.character && position.character < end) {
                    return new Range(0, match.index, 0, end);
                }
            }
            return undefined;
        },
        getText: (range) => line.slice(range?.start.character, range?.end.character),
    });
}

describe('Jira hover issue keys', () => {
    const provider = new IssueHoverProvider();

    beforeEach(() => {
        jest.mocked(issueForKey).mockReset();
    });

    it.each([
        { key: 'SDR_6-44', offset: 0 },
        { key: 'SDR_6-44', offset: 3 },
        { key: 'SDR_6-44', offset: 7 },
        { key: 'MY_PROJECT-7', offset: 4 },
        { key: 'MY_TEAM_PROJECT-123', offset: 9 },
        { key: 'feature_ABC-123', offset: 8 },
        { key: 'my_Team_6-44', offset: 3 },
        { key: 'ABC-123', offset: 2 },
        { key: 'abc-123', offset: 2 },
        { key: '123-456', offset: 2 },
    ])('looks up the full key in ($key) at offset $offset', async ({ key, offset }) => {
        const document = documentFor(`// (${key}).`);
        // Stop at the lookup so the test does not depend on hover rendering.
        jest.mocked(issueForKey).mockRejectedValueOnce(new Error('No issue'));

        await expect(provider.provideHover(document, new Position(0, 4 + offset))).rejects.toBeDefined();
        expect(issueForKey).toHaveBeenCalledTimes(1);
        expect(issueForKey).toHaveBeenCalledWith(key);
    });

    it.each([
        { text: 'ABC_123', offset: 0 },
        { text: 'ABC_123', offset: 4 },
        { text: '_-123', offset: 0 },
        { text: '_ABC-123', offset: 0 },
    ])('skips lookup in $text at offset $offset', async ({ text, offset }) => {
        await expect(provider.provideHover(documentFor(text), new Position(0, offset))).resolves.toBeNull();
        expect(issueForKey).not.toHaveBeenCalled();
    });
});
