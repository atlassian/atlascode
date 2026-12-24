import { window } from 'vscode';

import {
    fetchIssueSuggestions,
    isAltaIssueSuggestionsEnabled,
    IssueSuggestionsError,
} from '../../atlclients/issueBuilder';
import { IssueSuggestionContextLevel, SimplifiedTodoIssueData } from '../../config/model';
import { Container } from '../../container';
import { IssueSuggestionManager } from './issueSuggestionManager';

jest.mock('vscode', () => {
    const originalModule = jest.requireActual('jest-mock-vscode');
    return {
        ...originalModule.createVSCodeMock(jest),
        Uri: {
            parse: jest.fn().mockImplementation((path) => ({ fsPath: path, scheme: 'file', path })),
        },
        workspace: {
            getWorkspaceFolder: jest.fn().mockReturnValue({ uri: { fsPath: '/test' } }),
            getConfiguration: jest.fn().mockReturnValue({ get: jest.fn().mockReturnValue('site-1') }),
        },
        window: {
            showErrorMessage: jest.fn(),
        },
    };
});

jest.mock('../../container', () => ({
    Container: {
        analyticsApi: {
            fireIssueSuggestionGeneratedEvent: jest.fn(),
            fireIssueSuggestionFailedEvent: jest.fn(),
        },
        siteManager: {
            getSiteForId: jest.fn(),
        },
    },
}));

jest.mock('../../atlclients/issueBuilder', () => ({
    ...jest.requireActual('../../atlclients/issueBuilder'),
    fetchIssueSuggestions: jest.fn(),
    isAltaIssueSuggestionsEnabled: jest.fn(),
}));

jest.mock('src/feedback/JSDSubmitter', () => ({
    AxonFeedbackSubmitter: { send: jest.fn() },
}));

jest.mock('src/logger', () => ({
    Logger: { error: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}));

describe('IssueSuggestionManager.generate', () => {
    const todoData: SimplifiedTodoIssueData = {
        summary: ': retry the upload when the network drops',
        context: '// TODO: retry the upload when the network drops',
        position: { line: 4, character: 7 },
        uri: '/test/src/upload.ts',
    };
    const manager = new IssueSuggestionManager({
        isAvailable: true,
        isEnabled: true,
        level: IssueSuggestionContextLevel.CodeContext,
    });
    const suggestedIssues = [
        { issueType: 'Task', fieldValues: { summary: 'AI summary', description: 'AI description' } },
    ];

    beforeEach(() => {
        jest.clearAllMocks();
        (Container.siteManager.getSiteForId as jest.Mock).mockReturnValue({ id: 'site-1', host: 'test.atlassian.net' });
        (isAltaIssueSuggestionsEnabled as jest.Mock).mockReturnValue(false);
    });

    it('fires issueSuggestion generated with no attributes for a convo-ai answer with the Alta gate off', async () => {
        (fetchIssueSuggestions as jest.Mock).mockResolvedValue({ suggestedIssues });

        const result = await manager.generate(todoData);

        expect(result).toEqual({ summary: 'AI summary', description: 'AI description', error: '' });
        expect(Container.analyticsApi.fireIssueSuggestionGeneratedEvent).toHaveBeenCalledWith(undefined);
    });

    it('fires issueSuggestion generated with backend alta for an Alta answer', async () => {
        (fetchIssueSuggestions as jest.Mock).mockResolvedValue({ suggestedIssues, backend: 'alta' });

        await manager.generate(todoData);

        expect(Container.analyticsApi.fireIssueSuggestionGeneratedEvent).toHaveBeenCalledWith({ backend: 'alta' });
    });

    it('fires issueSuggestion failed with only the error, and shows the toast, with the Alta gate off', async () => {
        (fetchIssueSuggestions as jest.Mock).mockRejectedValue(new Error('[500] Internal Server Error'));

        const result = await manager.generate(todoData);

        expect(Container.analyticsApi.fireIssueSuggestionFailedEvent).toHaveBeenCalledWith(
            { error: '[500] Internal Server Error' },
            undefined,
        );
        expect(window.showErrorMessage).toHaveBeenCalledWith(
            'Error fetching issue suggestions: [500] Internal Server Error',
        );
        // The fallback text stays.
        expect(result).toEqual({
            summary: ': retry the upload when the network drops',
            description: 'File: src/upload.ts\nLine: 4',
        });
    });

    it("shows Alta's error and reports backend alta when the Alta call fails", async () => {
        (fetchIssueSuggestions as jest.Mock).mockRejectedValue(
            new IssueSuggestionsError('[403] Forbidden - Atlassian Intelligence can’t provide you…'),
        );

        const result = await manager.generate(todoData);

        expect(Container.analyticsApi.fireIssueSuggestionFailedEvent).toHaveBeenCalledWith(
            { error: '[403] Forbidden - Atlassian Intelligence can’t provide you…' },
            { backend: 'alta' },
        );
        expect(window.showErrorMessage).toHaveBeenCalledWith(
            'Error fetching issue suggestions: [403] Forbidden - Atlassian Intelligence can’t provide you…',
        );
        expect(result.description).toBe('File: src/upload.ts\nLine: 4');
    });

    it.each([
        ['on', { backend: 'alta' }],
        ['off', undefined],
    ])(
        'reports a missing site without calling either service, with backend only when the Alta gate is %s',
        async (gate, backendAttributes) => {
            (isAltaIssueSuggestionsEnabled as jest.Mock).mockReturnValue(gate === 'on');
            (Container.siteManager.getSiteForId as jest.Mock).mockReturnValue(undefined);

            const result = await manager.generate(todoData);

            expect(fetchIssueSuggestions).not.toHaveBeenCalled();
            expect(Container.analyticsApi.fireIssueSuggestionFailedEvent).toHaveBeenCalledWith(
                { error: 'No site selected for issue suggestions' },
                backendAttributes,
            );
            expect(window.showErrorMessage).toHaveBeenCalledWith(
                'Error fetching issue suggestions: No site selected for issue suggestions',
            );
            expect(result.description).toBe('File: src/upload.ts\nLine: 4');
        },
    );

    it.each([
        [true, false],
        [false, true],
    ])(
        "passes the caller's reading of the gate (%s) to the request, without reading the gate again (now %s)",
        async (useAlta, gateNow) => {
            (isAltaIssueSuggestionsEnabled as jest.Mock).mockReturnValue(gateNow);
            (fetchIssueSuggestions as jest.Mock).mockResolvedValue({ suggestedIssues });

            await manager.generate(todoData, useAlta);

            expect(isAltaIssueSuggestionsEnabled).not.toHaveBeenCalled();
            expect(fetchIssueSuggestions).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'site-1' }),
                todoData.summary,
                todoData.context,
                useAlta,
            );
        },
    );

    it('reads the gate itself when the caller gives no reading', async () => {
        (isAltaIssueSuggestionsEnabled as jest.Mock).mockReturnValue(true);
        (fetchIssueSuggestions as jest.Mock).mockResolvedValue({ suggestedIssues, backend: 'alta' });

        await manager.generate(todoData);

        expect(fetchIssueSuggestions).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'site-1' }),
            todoData.summary,
            todoData.context,
            true,
        );
    });

    it("reports a missing site with backend alta when the caller read the gate as on, though it's off now", async () => {
        (isAltaIssueSuggestionsEnabled as jest.Mock).mockReturnValue(false);
        (Container.siteManager.getSiteForId as jest.Mock).mockReturnValue(undefined);

        await manager.generate(todoData, true);

        expect(Container.analyticsApi.fireIssueSuggestionFailedEvent).toHaveBeenCalledWith(
            { error: 'No site selected for issue suggestions' },
            { backend: 'alta' },
        );
    });
});
