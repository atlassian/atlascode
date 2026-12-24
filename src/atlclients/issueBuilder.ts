import { AxiosInstance } from 'axios';
import { Logger } from 'src/logger';

import { IssueSuggestionBackendAttributes } from '../analyticsTypes';
import { Container } from '../container';
import { getAxiosInstance } from '../jira/jira-client/providers';
import { Features } from '../util/featureFlags';
import { Time } from '../util/time';
import { BasicAuthInfo, DetailedSiteInfo, isBasicAuthInfo, ProductJira } from './authInfo';

export type SuggestedIssue = {
    issueType: string;
    fieldValues: {
        summary: string;
        description: string;
    };
};

/** The service that produced a suggestion, or its error. Reported only while the Alta gate is on. */
export type IssueSuggestionBackend = IssueSuggestionBackendAttributes['backend'];

export type SuggestedIssuesResponse = {
    suggestedIssues: SuggestedIssue[];
    /** Set only while the Alta gate is on: the service whose answer this is. */
    backend?: IssueSuggestionBackend;
};

/**
 * Thrown only while the Alta gate is on, when a suggestion request failed. Its message is the toast text, and its
 * `cause` is the original error, with Alta's response for an HTTP failure.
 */
export class IssueSuggestionsError extends Error {
    readonly backend: IssueSuggestionBackend = 'alta';

    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = 'IssueSuggestionsError';
    }
}

const ASSIST_API = '/gateway/api/assist/api/ai/v2/ai-feature/jira/issue/source-type/code/suggestions';

/** Alta workflow `jira.issue-create-from-code` (alta-contrib `teams/jira-sow/workflows/jira-issue-create-from-code`). */
const ALTA_WORKFLOW_ID = 'jira.issue-create-from-code';

const altaWorkflowPath = (cloudId: string): string =>
    `/gateway/api/alta-pmr/sc4/ariOwnerId/jira/ariCloudId/${encodeURIComponent(cloudId)}` +
    `/api/public/v1/workflows/${ALTA_WORKFLOW_ID}`;

/**
 * The Alta call's client timeout. Alta's own 25 s deadline starts only after its admission and AI-access checks, so
 * with 30 s the client could give up just before Alta's own timeout error. The form's fields re-enable at 5 s anyway.
 */
const ALTA_REQUEST_TIMEOUT = 40 * Time.SECONDS;

/** The `tenant_info` lookup's timeout. It's a small read, so it gets far less than the Alta call. */
const TENANT_INFO_TIMEOUT = 10 * Time.SECONDS;

const CLOUD_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Cloud IDs read from `tenant_info`, by site host. A site's cloud ID doesn't change, so each host is asked once. */
const cloudIdsByHost = new Map<string, string>();

/** Forgets the cloud IDs read from `tenant_info`. For tests. */
export const clearCachedCloudIds = (): void => cloudIdsByHost.clear();

/** Convo-ai's acceptable-use message, shown in place of Alta's moderation error so the toast reads as it does today. */
export const ACCEPTABLE_USE_MESSAGE =
    'Atlassian Intelligence can’t provide you with a response, as it might go against Atlassian acceptable use policy';

/** True when the Statsig gate `atlascode-enable-ai-suggestions-alta` is on. */
export const isAltaIssueSuggestionsEnabled = (): boolean =>
    Container.featureFlagClient.checkGate(Features.EnableAiSuggestionsAlta);

/**
 * `useAlta` picks the service. A caller that also acts on the gate passes the reading it used, so one request never
 * goes to one service while the caller handles its answer as the other's. Without one, the gate is read here.
 */
export const fetchIssueSuggestions = async (
    site: DetailedSiteInfo,
    prompt: string,
    context?: string,
    useAlta: boolean = isAltaIssueSuggestionsEnabled(),
): Promise<SuggestedIssuesResponse> => {
    if (!useAlta) {
        return fetchConvoAiIssueSuggestions(site, prompt, context);
    }

    // With Alta picked, only Alta is called: no convo-ai fallback and no retries here.
    try {
        const suggestedIssues = await fetchAltaIssueSuggestions(site, prompt, context);
        return { suggestedIssues, backend: 'alta' };
    } catch (error) {
        const failure =
            error instanceof IssueSuggestionsError ? error : new IssueSuggestionsError(error.message, { cause: error });
        Logger.warn(`Alta issue suggestions failed: ${failure.message}${altaErrorIds(failure.cause)}`);
        throw failure;
    }
};

const fetchConvoAiIssueSuggestions = async (
    site: DetailedSiteInfo,
    prompt: string,
    context?: string,
): Promise<SuggestedIssuesResponse> => {
    const axiosInstance: AxiosInstance = getAxiosInstance();

    try {
        const authInfo = await Container.credentialManager.findApiTokenForSite(site);
        if (!authInfo || !isBasicAuthInfo(authInfo)) {
            throw new Error('No valid auth info found for site');
        }

        const response = await axiosInstance.post(
            `https://${site.host}` + ASSIST_API,
            buildRequestBody(prompt, context),
            {
                headers: buildRequestHeaders(authInfo),
            },
        );
        const content = response.data.ai_feature_output;

        const responseData: SuggestedIssuesResponse = {
            suggestedIssues: content.suggested_issues.map((issue: any) => ({
                issueType: issue.issue_type,
                fieldValues: {
                    summary: issue.field_values.Summary,
                    description: issue.field_values.Description,
                },
            })),
        };

        if (!responseData.suggestedIssues || responseData.suggestedIssues.length === 0) {
            throw new Error('No suggested issues found');
        }

        return responseData;
    } catch (error) {
        // TODO: figure out what's wrong with axios and E2E tests - isAxiosError here breaks everything
        if (error.response?.status && error.response?.statusText) {
            const message =
                `[${error.response?.status}] ${error.response?.statusText}` +
                (error.response?.data?.errorMessage ? ` - ${error.response.data.errorMessage}` : '');
            Logger.error(new Error(message), message);
            throw new Error(message);
        } else {
            Logger.error(error, error.message);
            throw error;
        }
    }
};

/**
 * One call to the Alta workflow, with the same body (inside `input`) and Basic auth as the convo-ai call, and a 40 s
 * timeout. The workflow's JSON answer is convo-ai's response body, so the same `ai_feature_output` path is read.
 */
const fetchAltaIssueSuggestions = async (
    site: DetailedSiteInfo,
    prompt: string,
    context?: string,
): Promise<SuggestedIssue[]> => {
    const axiosInstance: AxiosInstance = getAxiosInstance();

    try {
        const authInfo = await Container.credentialManager.findApiTokenForSite(site);
        if (!authInfo || !isBasicAuthInfo(authInfo)) {
            throw new Error('No valid auth info found for site');
        }

        const cloudId = await findCloudId(axiosInstance, site);
        const response = await axiosInstance.post(
            `https://${site.host}` + altaWorkflowPath(cloudId),
            { input: buildRequestBody(prompt, context) },
            {
                headers: { ...buildRequestHeaders(authInfo), Accept: 'application/json' },
                timeout: ALTA_REQUEST_TIMEOUT,
            },
        );

        const suggestedIssues = response.data?.ai_feature_output?.suggested_issues;
        if (!Array.isArray(suggestedIssues)) {
            throw new Error('Unexpected response from the issue suggestion workflow');
        }
        if (suggestedIssues.length === 0) {
            throw new Error('No suggested issues found');
        }

        return suggestedIssues.map((issue: any) => ({
            issueType: issue.issue_type,
            fieldValues: {
                summary: issue.field_values?.Summary,
                description: issue.field_values?.Description,
            },
        }));
    } catch (error) {
        throw new IssueSuggestionsError(altaErrorMessage(error), { cause: error });
    }
};

/**
 * The site's cloud ID, which the Alta route needs. Sites added with an API token before May 2025 were stored with
 * their host as their ID, so for those it's read from the site's `/_edge/tenant_info`, as the login does today: once
 * per host, with a 10 s timeout.
 */
const findCloudId = async (axiosInstance: AxiosInstance, site: DetailedSiteInfo): Promise<string> => {
    if (CLOUD_ID_PATTERN.test(site.id)) {
        return site.id;
    }
    const cachedCloudId = cloudIdsByHost.get(site.host);
    if (cachedCloudId) {
        return cachedCloudId;
    }

    let cloudId: unknown;
    try {
        cloudId = (await axiosInstance.get(`https://${site.host}/_edge/tenant_info`, { timeout: TENANT_INFO_TIMEOUT }))
            .data?.cloudId;
    } catch (error) {
        Logger.warn(`Could not read the cloud ID of ${site.host}: ${error.message}`);
    }
    if (typeof cloudId !== 'string' || !CLOUD_ID_PATTERN.test(cloudId)) {
        // Not remembered, so the next suggestion asks again.
        throw new Error(`Could not find the cloud ID of ${site.host}`);
    }
    cloudIdsByHost.set(site.host, cloudId);
    return cloudId;
};

/**
 * The toast text for an Alta failure, in the same `[status] statusText - detail` form as convo-ai's.
 * The detail is Alta's `error.message` (`{ error: { code, message, retryable, correlationId } }`), or for a
 * response that didn't come from Alta itself, such as Stargate's, a top-level `message` or string `error`.
 * A moderation block (`POLICY_BLOCKED`) shows convo-ai's acceptable-use message instead.
 * A response with no status text, as over HTTP/2, still gets its status and detail.
 */
const altaErrorMessage = (error: any): string => {
    const status = error.response?.status;
    if (!status) {
        return error.message;
    }

    const statusText = error.response.statusText;
    const body = error.response.data;
    const nested = body && typeof body.error === 'object' ? body.error : undefined;
    const detail =
        nested?.code === 'POLICY_BLOCKED'
            ? ACCEPTABLE_USE_MESSAGE
            : (nested?.message ?? body?.message ?? (typeof body?.error === 'string' ? body.error : undefined));

    return (
        `[${status}]` +
        (typeof statusText === 'string' && statusText ? ` ${statusText}` : '') +
        (typeof detail === 'string' && detail ? ` - ${detail}` : '')
    );
};

/**
 * Alta's error `code` and `correlationId`, for the log, from an HTTP failure's body. The toast doesn't show them, but the
 * correlation ID finds the request in Alta's logs. Empty when the failure has neither, such as a network error.
 */
const altaErrorIds = (error: any): string => {
    const nested = error?.response?.data?.error;
    if (!nested || typeof nested !== 'object') {
        return '';
    }
    const ids = [
        typeof nested.code === 'string' ? `code ${nested.code}` : undefined,
        typeof nested.correlationId === 'string' ? `correlationId ${nested.correlationId}` : undefined,
    ].filter(Boolean);
    return ids.length ? ` (${ids.join(', ')})` : '';
};

const buildRequestBody = (prompt: string, context?: string): any => ({
    ai_feature_input: {
        source: 'IDE',
        locale: 'en-US',
        context: {
            primary_context: [
                {
                    value: prompt,
                },
            ],
            supporting_context: [
                {
                    value: context || '',
                },
            ],
        },
        suggested_issues_config: {
            max_issues: 1,
            suggested_issue_field_types: [
                {
                    issue_type: 'Task',
                    fields: [
                        {
                            field_name: 'Summary',
                            field_type: 'Short-Text',
                        },
                        {
                            field_name: 'Description',
                            field_type: 'Paragraph',
                        },
                    ],
                },
            ],
        },
    },
});

const buildRequestHeaders = (authInfo: BasicAuthInfo): Record<string, string> => ({
    'Content-Type': 'application/json',
    'X-Product': ProductJira.key,
    Authorization: 'Basic ' + Buffer.from(`${authInfo.username}:${authInfo.password}`).toString('base64'),
});
