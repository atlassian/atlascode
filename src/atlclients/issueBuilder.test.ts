import { Logger } from 'src/logger';

import { Container } from '../container';
import { Features } from '../util/features';
import { BasicAuthInfo } from './authInfo';
import {
    ACCEPTABLE_USE_MESSAGE,
    clearCachedCloudIds,
    fetchIssueSuggestions,
    IssueSuggestionsError,
} from './issueBuilder';

jest.mock('../container', () => ({
    Container: {
        credentialManager: {
            findApiTokenForSite: jest.fn(),
        },
        featureFlagClient: {
            checkGate: jest.fn(),
        },
    },
}));
jest.mock('src/logger', () => ({
    Logger: {
        error: jest.fn(),
        warn: jest.fn(),
    },
}));
jest.mock('./issueBuilder', () => {
    const actual = jest.requireActual('./issueBuilder');
    return {
        ...actual,
        getAxiosInstance: jest.fn(),
    };
});

const CONVO_AI_URL =
    'https://test.atlassian.net/gateway/api/assist/api/ai/v2/ai-feature/jira/issue/source-type/code/suggestions';
const CLOUD_ID = 'a436116f-02ce-4520-8fbb-7301462a1674';
const ALTA_URL =
    `https://test.atlassian.net/gateway/api/alta-pmr/sc4/ariOwnerId/jira/ariCloudId/${CLOUD_ID}` +
    '/api/public/v1/workflows/jira.issue-create-from-code';

/** Today's convo-ai request body for prompt `prompt` and context `context`. */
const expectedRequestBody = {
    ai_feature_input: {
        source: 'IDE',
        locale: 'en-US',
        context: {
            primary_context: [{ value: 'prompt' }],
            supporting_context: [{ value: 'context' }],
        },
        suggested_issues_config: {
            max_issues: 1,
            suggested_issue_field_types: [
                {
                    issue_type: 'Task',
                    fields: [
                        { field_name: 'Summary', field_type: 'Short-Text' },
                        { field_name: 'Description', field_type: 'Paragraph' },
                    ],
                },
            ],
        },
    },
};

const expectedHeaders = {
    'Content-Type': 'application/json',
    'X-Product': 'jira',
    Authorization: 'Basic ' + Buffer.from('user:pass').toString('base64'),
};

/**
 * The workflow's answer for its worked example: the JSON body of a successful POST is the workflow output, which is
 * convo-ai's response body (alta-contrib `teams/jira-sow/workflows/jira-issue-create-from-code/README.md`).
 */
const altaAnswer = {
    ai_feature_output: {
        suggested_issues: [
            {
                issue_type: 'Task',
                field_values: {
                    Summary: 'Retry file upload in saveAttachment when the network drops',
                    Description:
                        'saveAttachment calls uploadFile once and throws if the response is not ok. Add retry logic so a short network drop does not fail the upload:\n- Retry uploadFile a few times with backoff\n- Retry only on network errors or 5xx responses\n- Keep the existing error after the last attempt',
                },
            },
        ],
    },
};

const convoAiAnswer = {
    ai_feature_output: {
        suggested_issues: [
            {
                issue_type: 'Task',
                field_values: {
                    Summary: 'Convo-ai summary',
                    Description: 'Convo-ai description',
                },
            },
        ],
    },
};

/** An axios error for an HTTP response, as axios rejects with it. */
const httpError = (status: number, statusText: string, data: unknown) =>
    Object.assign(new Error(`Request failed with status code ${status}`), {
        response: { status, statusText, data },
    });

/** Alta's error body (alta `public-v1-workflows-api.ts`, `PublicWorkflowErrorResponse`). */
const altaErrorBody = (code: string, message: string, retryable = false) => ({
    error: { code, message, retryable, correlationId: 'corr-1' },
});

describe('fetchIssueSuggestions', () => {
    const site = {
        host: 'test.atlassian.net',
        id: CLOUD_ID,
        name: 'Test Site',
        avatarUrl: '',
        baseLinkUrl: '',
        baseApiUrl: '',
        isCloud: true,
        userId: 'user-id',
        credentialId: 'cred-id',
        product: { name: 'Jira', key: 'jira' },
    };
    const basicAuthInfo: BasicAuthInfo = {
        username: 'user',
        password: 'pass',
        user: { email: 'test@domain.com', id: 'id', displayName: 'Test User', avatarUrl: '' },
        state: 0,
    };
    const mockAxiosInstance = {
        post: jest.fn(),
        get: jest.fn(),
    };
    let getAxiosInstanceSpy: jest.SpyInstance;

    const setAltaGate = (on: boolean) =>
        (Container.featureFlagClient.checkGate as jest.Mock).mockImplementation(
            (gate: Features) => gate === Features.EnableAiSuggestionsAlta && on,
        );

    beforeEach(() => {
        jest.clearAllMocks();
        // clearAllMocks keeps queued and set implementations; start each test with none.
        mockAxiosInstance.post.mockReset();
        mockAxiosInstance.get.mockReset();
        (Container.credentialManager.findApiTokenForSite as jest.Mock).mockResolvedValue(basicAuthInfo);
        getAxiosInstanceSpy = jest
            .spyOn(require('../jira/jira-client/providers'), 'getAxiosInstance')
            .mockReturnValue(mockAxiosInstance);
        setAltaGate(false);
        clearCachedCloudIds();
    });

    describe('with the Alta gate off', () => {
        it('returns suggested issues on success', async () => {
            const mockResponse = {
                data: {
                    ai_feature_output: {
                        suggested_issues: [
                            {
                                issue_type: 'Task',
                                field_values: {
                                    Summary: 'Test summary',
                                    Description: 'Test description',
                                },
                            },
                        ],
                    },
                },
            };
            mockAxiosInstance.post.mockResolvedValue(mockResponse);
            const result = await fetchIssueSuggestions(site as any, 'prompt', 'context');
            expect(result.suggestedIssues).toHaveLength(1);
            expect(result.suggestedIssues[0].issueType).toBe('Task');
            expect(result.suggestedIssues[0].fieldValues.summary).toBe('Test summary');
            expect(result.suggestedIssues[0].fieldValues.description).toBe('Test description');
            expect(mockAxiosInstance.post).toHaveBeenCalled();
        });

        it('sends only the convo-ai request, unchanged, and reports no backend', async () => {
            mockAxiosInstance.post.mockResolvedValue({ data: convoAiAnswer });

            const result = await fetchIssueSuggestions(site as any, 'prompt', 'context');

            expect(Container.featureFlagClient.checkGate).toHaveBeenCalledWith('atlascode-enable-ai-suggestions-alta');
            expect(mockAxiosInstance.post).toHaveBeenCalledTimes(1);
            expect(mockAxiosInstance.post).toHaveBeenCalledWith(CONVO_AI_URL, expectedRequestBody, {
                headers: expectedHeaders,
            });
            expect(result).toEqual({
                suggestedIssues: [
                    {
                        issueType: 'Task',
                        fieldValues: { summary: 'Convo-ai summary', description: 'Convo-ai description' },
                    },
                ],
            });
            expect(result).not.toHaveProperty('backend');
            expect(Logger.warn).not.toHaveBeenCalled();
        });

        it('throws error if no valid auth info', async () => {
            (Container.credentialManager.findApiTokenForSite as jest.Mock).mockResolvedValue(undefined);
            await expect(fetchIssueSuggestions(site as any, 'prompt', 'context')).rejects.toThrow(
                'No valid auth info found for site',
            );
            expect(Logger.error).toHaveBeenCalled();
        });

        it('throws error if no suggested issues found', async () => {
            const mockResponse = {
                data: {
                    ai_feature_output: {
                        suggested_issues: [],
                    },
                },
            };
            mockAxiosInstance.post.mockResolvedValue(mockResponse);
            await expect(fetchIssueSuggestions(site as any, 'prompt', 'context')).rejects.toThrow(
                'No suggested issues found',
            );
            expect(Logger.error).toHaveBeenCalled();
        });

        it('logs and throws error on request failure', async () => {
            mockAxiosInstance.post.mockRejectedValue(new Error('Network error'));
            await expect(fetchIssueSuggestions(site as any, 'prompt', 'context')).rejects.toThrow('Network error');
            expect(Logger.error).toHaveBeenCalled();
        });

        it('builds the toast text from convo-ai errorMessage', async () => {
            mockAxiosInstance.post.mockRejectedValue(
                httpError(400, 'Bad Request', { errorMessage: ACCEPTABLE_USE_MESSAGE }),
            );
            await expect(fetchIssueSuggestions(site as any, 'prompt', 'context')).rejects.toThrow(
                `[400] Bad Request - ${ACCEPTABLE_USE_MESSAGE}`,
            );
        });
    });

    describe('with the Alta gate on', () => {
        beforeEach(() => setAltaGate(true));

        it('posts today\'s body inside "input" to the Alta workflow, with the same auth and a 40 s timeout', async () => {
            mockAxiosInstance.post.mockResolvedValue({ data: altaAnswer });

            const result = await fetchIssueSuggestions(site as any, 'prompt', 'context');

            expect(mockAxiosInstance.post).toHaveBeenCalledTimes(1);
            expect(mockAxiosInstance.post).toHaveBeenCalledWith(
                ALTA_URL,
                { input: expectedRequestBody },
                // Longer than convo-ai's 30 s, so Alta's own 504 at its 25 s deadline reaches the toast.
                { headers: { ...expectedHeaders, Accept: 'application/json' }, timeout: 40000 },
            );
            expect(getAxiosInstanceSpy).toHaveBeenCalled();
            // The site's ID is its cloud ID, so the site isn't asked for it.
            expect(mockAxiosInstance.get).not.toHaveBeenCalled();
            expect(result).toEqual({
                suggestedIssues: [
                    {
                        issueType: 'Task',
                        fieldValues: {
                            summary: altaAnswer.ai_feature_output.suggested_issues[0].field_values.Summary,
                            description: altaAnswer.ai_feature_output.suggested_issues[0].field_values.Description,
                        },
                    },
                ],
                backend: 'alta',
            });
        });

        it('sends an empty supporting context for the TODO-only level, as convo-ai does', async () => {
            mockAxiosInstance.post.mockResolvedValue({ data: altaAnswer });

            await fetchIssueSuggestions(site as any, 'prompt');

            expect(mockAxiosInstance.post.mock.calls[0][1].input.ai_feature_input.context.supporting_context).toEqual([
                { value: '' },
            ]);
        });

        it("reads the cloud ID from the site's tenant_info when the site was stored with its host as its ID", async () => {
            // Sites added with an API token before May 2025 have `id` set to the host.
            mockAxiosInstance.get.mockResolvedValue({ data: { cloudId: CLOUD_ID } });
            mockAxiosInstance.post.mockResolvedValue({ data: altaAnswer });

            const result = await fetchIssueSuggestions({ ...site, id: 'test.atlassian.net' } as any, 'prompt');

            // With its own short timeout, so a stalled lookup can't hold the request past the Alta call's budget.
            expect(mockAxiosInstance.get).toHaveBeenCalledWith('https://test.atlassian.net/_edge/tenant_info', {
                timeout: 10000,
            });
            expect(mockAxiosInstance.post.mock.calls[0][0]).toBe(ALTA_URL);
            expect(result.backend).toBe('alta');
        });

        it("asks a host's tenant_info only once, since its cloud ID doesn't change", async () => {
            mockAxiosInstance.get.mockResolvedValue({ data: { cloudId: CLOUD_ID } });
            mockAxiosInstance.post.mockResolvedValue({ data: altaAnswer });
            const hostIdSite = { ...site, id: 'test.atlassian.net' } as any;

            await fetchIssueSuggestions(hostIdSite, 'prompt');
            await fetchIssueSuggestions(hostIdSite, 'prompt');

            expect(mockAxiosInstance.get).toHaveBeenCalledTimes(1);
            expect(mockAxiosInstance.post).toHaveBeenCalledTimes(2);
            expect(mockAxiosInstance.post.mock.calls[1][0]).toBe(ALTA_URL);
        });

        it('asks tenant_info again after a failed lookup, which is not remembered', async () => {
            mockAxiosInstance.get
                .mockRejectedValueOnce(new Error('timeout of 10000ms exceeded'))
                .mockResolvedValue({ data: { cloudId: CLOUD_ID } });
            mockAxiosInstance.post.mockResolvedValue({ data: altaAnswer });
            const hostIdSite = { ...site, id: 'test.atlassian.net' } as any;

            const failure = await fetchIssueSuggestions(hostIdSite, 'prompt').catch((e) => e);
            const result = await fetchIssueSuggestions(hostIdSite, 'prompt');

            expect(failure.message).toBe('Could not find the cloud ID of test.atlassian.net');
            expect(mockAxiosInstance.get).toHaveBeenCalledTimes(2);
            expect(result.backend).toBe('alta');
        });

        it.each([
            ['tenant_info fails', () => mockAxiosInstance.get.mockRejectedValue(new Error('Network error'))],
            ['tenant_info has no cloud ID', () => mockAxiosInstance.get.mockResolvedValue({ data: {} })],
            [
                "tenant_info's cloud ID isn't one",
                () => mockAxiosInstance.get.mockResolvedValue({ data: { cloudId: 'test.atlassian.net' } }),
            ],
        ])("doesn't call Alta when the site has no cloud ID and %s", async (_name, answerTenantInfo) => {
            answerTenantInfo();

            const failure = await fetchIssueSuggestions({ ...site, id: 'test.atlassian.net' } as any, 'prompt').catch(
                (e) => e,
            );

            expect(mockAxiosInstance.post).not.toHaveBeenCalled();
            expect(failure).toBeInstanceOf(IssueSuggestionsError);
            expect(failure.message).toBe('Could not find the cloud ID of test.atlassian.net');
        });

        it.each([
            [
                'the end-user route refuses the token (401)',
                httpError(401, 'Unauthorized', altaErrorBody('UNAUTHORIZED', 'A verified user identity is required')),
                '[401] Unauthorized - A verified user identity is required',
            ],
            [
                'AI is off or denied for the user (403 AI_ACCESS_DENIED)',
                httpError(
                    403,
                    'Forbidden',
                    altaErrorBody('AI_ACCESS_DENIED', 'This user is not permitted to use AI features in this product.'),
                ),
                '[403] Forbidden - This user is not permitted to use AI features in this product.',
            ],
            [
                "moderation blocks the TODO (403 POLICY_BLOCKED), shown with convo-ai's acceptable-use text",
                httpError(
                    403,
                    'Forbidden',
                    altaErrorBody('POLICY_BLOCKED', 'Workflow content was blocked by Responsible AI'),
                ),
                `[403] Forbidden - ${ACCEPTABLE_USE_MESSAGE}`,
            ],
            [
                'the workflow is not listed for end users (404)',
                httpError(404, 'Not Found', altaErrorBody('WORKFLOW_NOT_FOUND', 'Workflow not found')),
                '[404] Not Found - Workflow not found',
            ],
            [
                'the input is invalid (400)',
                httpError(400, 'Bad Request', altaErrorBody('INVALID_REQUEST', 'Workflow input is invalid')),
                '[400] Bad Request - Workflow input is invalid',
            ],
            [
                'the model call fails (500)',
                httpError(500, 'Internal Server Error', altaErrorBody('WORKFLOW_FAILED', 'Workflow execution failed')),
                '[500] Internal Server Error - Workflow execution failed',
            ],
            [
                'the 25 s deadline passes (504)',
                httpError(
                    504,
                    'Gateway Timeout',
                    altaErrorBody('WORKFLOW_TIMEOUT', 'Workflow execution timed out', true),
                ),
                '[504] Gateway Timeout - Workflow execution timed out',
            ],
            [
                'a gateway in front of Alta answers with a top-level message',
                httpError(503, 'Service Unavailable', { message: 'Upstream unavailable' }),
                '[503] Service Unavailable - Upstream unavailable',
            ],
            [
                'a gateway in front of Alta answers with a string error',
                httpError(404, 'Not Found', { error: 'No route' }),
                '[404] Not Found - No route',
            ],
            ['a gateway answers with no body', httpError(404, 'Not Found', ''), '[404] Not Found'],
            [
                'the answer has no status text, as over HTTP/2',
                httpError(403, '', altaErrorBody('POLICY_BLOCKED', 'Workflow content was blocked by Responsible AI')),
                `[403] - ${ACCEPTABLE_USE_MESSAGE}`,
            ],
            [
                'the 40 s client timeout fires',
                Object.assign(new Error('timeout of 40000ms exceeded'), { code: 'ECONNABORTED' }),
                'timeout of 40000ms exceeded',
            ],
            [
                'the network is down',
                new Error('getaddrinfo ENOTFOUND test.atlassian.net'),
                'getaddrinfo ENOTFOUND test.atlassian.net',
            ],
        ])("throws Alta's error, and doesn't call convo-ai, when %s", async (_name, altaFailure, altaError) => {
            // Convo-ai would answer if it were called.
            mockAxiosInstance.post.mockImplementation((url: string) =>
                url === ALTA_URL ? Promise.reject(altaFailure) : Promise.resolve({ data: convoAiAnswer }),
            );

            const failure = await fetchIssueSuggestions(site as any, 'prompt', 'context').catch((e) => e);

            expect(mockAxiosInstance.post).toHaveBeenCalledTimes(1);
            expect(mockAxiosInstance.post.mock.calls[0][0]).toBe(ALTA_URL);
            expect(failure).toBeInstanceOf(IssueSuggestionsError);
            expect(failure.message).toBe(altaError);
            expect(failure.backend).toBe('alta');
            // The original error is kept, with Alta's body, for debugging.
            expect(failure.cause).toBe(altaFailure);
            expect(
                (Logger.warn as jest.Mock).mock.calls[0][0].startsWith(`Alta issue suggestions failed: ${altaError}`),
            ).toBe(true);
        });

        it("logs Alta's error code and correlation ID, which the toast doesn't show", async () => {
            mockAxiosInstance.post.mockRejectedValue(
                httpError(500, 'Internal Server Error', altaErrorBody('WORKFLOW_FAILED', 'Workflow execution failed')),
            );

            const failure = await fetchIssueSuggestions(site as any, 'prompt', 'context').catch((e) => e);

            expect(failure.message).toBe('[500] Internal Server Error - Workflow execution failed');
            expect(Logger.warn).toHaveBeenCalledWith(
                'Alta issue suggestions failed: [500] Internal Server Error - Workflow execution failed ' +
                    '(code WORKFLOW_FAILED, correlationId corr-1)',
            );
        });

        it('logs no IDs for a failure without an Alta body, such as a network error', async () => {
            mockAxiosInstance.post.mockRejectedValue(new Error('getaddrinfo ENOTFOUND test.atlassian.net'));

            await fetchIssueSuggestions(site as any, 'prompt', 'context').catch((e) => e);

            expect(Logger.warn).toHaveBeenCalledWith(
                'Alta issue suggestions failed: getaddrinfo ENOTFOUND test.atlassian.net',
            );
        });

        it.each([
            ['an empty list', { ai_feature_output: { suggested_issues: [] } }, 'No suggested issues found'],
            [
                'a body that is not the workflow output',
                '<html>Sign in</html>',
                'Unexpected response from the issue suggestion workflow',
            ],
            ['no ai_feature_output', {}, 'Unexpected response from the issue suggestion workflow'],
        ])("throws, and doesn't call convo-ai, when Alta answers 200 with %s", async (_name, data, altaError) => {
            mockAxiosInstance.post.mockImplementation((url: string) =>
                Promise.resolve({ data: url === ALTA_URL ? data : convoAiAnswer }),
            );

            const failure = await fetchIssueSuggestions(site as any, 'prompt', 'context').catch((e) => e);

            expect(mockAxiosInstance.post).toHaveBeenCalledTimes(1);
            expect(failure).toBeInstanceOf(IssueSuggestionsError);
            expect(failure.message).toBe(altaError);
            expect(failure.backend).toBe('alta');
        });

        it('reports the missing API token without calling either service', async () => {
            (Container.credentialManager.findApiTokenForSite as jest.Mock).mockResolvedValue(undefined);

            const failure = await fetchIssueSuggestions(site as any, 'prompt', 'context').catch((e) => e);

            expect(mockAxiosInstance.post).not.toHaveBeenCalled();
            expect(failure).toBeInstanceOf(IssueSuggestionsError);
            expect(failure.message).toBe('No valid auth info found for site');
        });
    });

    // The create-issue panel reads the gate once per request and passes that reading here, so a gate change during
    // the request can't send it to one service while the panel handles the answer as the other's.
    describe("with the caller's reading of the gate", () => {
        it('calls convo-ai when the caller read the gate as off, though it has since turned on', async () => {
            setAltaGate(true);
            mockAxiosInstance.post.mockResolvedValue({ data: convoAiAnswer });

            const result = await fetchIssueSuggestions(site as any, 'prompt', 'context', false);

            expect(Container.featureFlagClient.checkGate).not.toHaveBeenCalled();
            expect(mockAxiosInstance.post).toHaveBeenCalledTimes(1);
            expect(mockAxiosInstance.post.mock.calls[0][0]).toBe(CONVO_AI_URL);
            expect(result).not.toHaveProperty('backend');
        });

        it('calls Alta when the caller read the gate as on, though it has since turned off', async () => {
            setAltaGate(false);
            mockAxiosInstance.post.mockResolvedValue({ data: altaAnswer });

            const result = await fetchIssueSuggestions(site as any, 'prompt', 'context', true);

            expect(Container.featureFlagClient.checkGate).not.toHaveBeenCalled();
            expect(mockAxiosInstance.post).toHaveBeenCalledTimes(1);
            expect(mockAxiosInstance.post.mock.calls[0][0]).toBe(ALTA_URL);
            expect(result.backend).toBe('alta');
        });
    });
});
