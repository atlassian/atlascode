import { clientForSite } from '../bitbucket/bbUtils';
import { GitContentProvider } from './gitContentProvider';

const mockGetConfiguration = jest.fn();
const mockShowErrorMessage = jest.fn();

jest.mock('vscode', () => {
    const vscodeMock = {
        EventEmitter: jest.fn().mockImplementation(() => ({ event: jest.fn() })),
        Uri: {
            parse: (value: string) => ({ toString: () => value, path: value }),
            joinPath: (base: any, ...segments: string[]) => ({
                toString: () => [base.toString(), ...segments].join('/'),
            }),
        },
        workspace: { getConfiguration: (...args: any[]) => mockGetConfiguration(...args) },
        window: { showErrorMessage: (...args: any[]) => mockShowErrorMessage(...args) },
    };
    return { __esModule: true, default: vscodeMock, ...vscodeMock };
});

jest.mock('../bitbucket/bbUtils', () => ({ clientForSite: jest.fn() }));
jest.mock('../container', () => ({ Container: { bitbucketContext: { getRepositoryScm: jest.fn() } } }));
jest.mock('../logger', () => ({ Logger: { error: jest.fn() } }));

// 'café' encoded as windows-1252
const CP1252_CAFE = Buffer.from([0x63, 0x61, 0x66, 0xe9]);

describe('GitContentProvider', () => {
    const makeUri = () =>
        ({
            query: JSON.stringify({
                site: {},
                repoUri: 'file:///repo',
                branchName: 'feature',
                path: 'src/file.txt',
                commitHash: 'abc123',
            }),
        }) as any;

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('decodes Bitbucket API content using the files.encoding setting for the file', async () => {
        // No local repo, so the Bitbucket API result is used
        const bbContext = { getRepository: jest.fn().mockReturnValue(undefined) } as any;
        const getFileContent = jest.fn().mockResolvedValue(CP1252_CAFE);
        (clientForSite as jest.Mock).mockResolvedValue({ pullrequests: { getFileContent } });
        const get = jest.fn().mockReturnValue('windows1252');
        mockGetConfiguration.mockReturnValue({ get });

        const provider = new GitContentProvider(bbContext);
        const content = await provider.provideTextDocumentContent(makeUri(), {} as any);

        expect(content).toBe('café');
        expect(getFileContent).toHaveBeenCalledWith({}, 'abc123', 'src/file.txt');
        expect(mockGetConfiguration).toHaveBeenCalledWith(
            'files',
            expect.objectContaining({ toString: expect.any(Function) }),
        );
        expect(mockGetConfiguration.mock.calls[0][1].toString()).toBe('file:///repo/src/file.txt');
        expect(get).toHaveBeenCalledWith('encoding');
    });

    it('decodes Bitbucket API content as UTF-8 by default', async () => {
        const bbContext = { getRepository: jest.fn().mockReturnValue(undefined) } as any;
        const getFileContent = jest.fn().mockResolvedValue(Buffer.from('café', 'utf8'));
        (clientForSite as jest.Mock).mockResolvedValue({ pullrequests: { getFileContent } });
        mockGetConfiguration.mockReturnValue({ get: jest.fn().mockReturnValue(undefined) });

        const provider = new GitContentProvider(bbContext);
        const content = await provider.provideTextDocumentContent(makeUri(), {} as any);

        expect(content).toBe('café');
    });
});
