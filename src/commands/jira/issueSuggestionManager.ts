import { DetailedSiteInfo, ProductJira } from 'src/atlclients/authInfo';
import { Container } from 'src/container';
import { AxonFeedbackSubmitter } from 'src/feedback/JSDSubmitter';
import { Logger } from 'src/logger';
import { Uri, window, workspace } from 'vscode';

import { IssueSuggestionBackendAttributes } from '../../analyticsTypes';
import {
    fetchIssueSuggestions,
    isAltaIssueSuggestionsEnabled,
    IssueSuggestionsError,
} from '../../atlclients/issueBuilder';
import { IssueSuggestionContextLevel, IssueSuggestionSettings, SimplifiedTodoIssueData } from '../../config/model';

export class IssueSuggestionManager {
    constructor(private readonly settings: IssueSuggestionSettings) {}

    createSuggestionPrompt(
        data: SimplifiedTodoIssueData,
        contextLevel?: IssueSuggestionContextLevel,
    ): { prompt: string; context?: string } {
        if (!contextLevel) {
            throw new Error('Context level is not defined');
        }

        switch (contextLevel) {
            case IssueSuggestionContextLevel.TodoOnly: {
                return {
                    prompt: data.summary,
                };
            }
            case IssueSuggestionContextLevel.CodeContext: {
                return {
                    prompt: data.summary,
                    context: data.context,
                };
            }
            default:
                throw new Error(`Unknown context level: ${contextLevel}`);
        }
    }

    getSuggestionSettings(): IssueSuggestionSettings {
        return this.settings;
    }

    /**
     * `useAlta` is the caller's reading of the Alta gate for this request, passed on to `fetchIssueSuggestions`.
     * Without one, the gate is read here.
     */
    async generateIssueSuggestion(data: SimplifiedTodoIssueData, useAlta: boolean = isAltaIssueSuggestionsEnabled()) {
        const { prompt, context } = this.createSuggestionPrompt(data, this.settings.level);
        try {
            const suggestionSite = getSelectedSite();
            if (!suggestionSite) {
                // With the Alta gate on, this failure is reported with `backend` too, like every gate-on failure.
                const message = 'No site selected for issue suggestions';
                throw useAlta ? new IssueSuggestionsError(message) : new Error(message);
            }
            const response = await fetchIssueSuggestions(suggestionSite, prompt, context, useAlta);
            const issue = response.suggestedIssues[0];
            if (!issue) {
                return {
                    summary: '',
                    description: '',
                    error: 'Unable to fetch issue suggestions. Sorry!',
                };
            }

            // `backend` is set only while the Alta gate is on, so gate-off events are unchanged.
            Container.analyticsApi.fireIssueSuggestionGeneratedEvent(
                response.backend ? { backend: response.backend } : undefined,
            );

            return {
                summary: issue.fieldValues.summary,
                description: issue.fieldValues.description,
                error: '',
            };
        } catch (error) {
            Logger.error(error, 'Error fetching issue suggestions');
            const backendAttributes: IssueSuggestionBackendAttributes | undefined =
                error instanceof IssueSuggestionsError ? { backend: error.backend } : undefined;
            Container.analyticsApi.fireIssueSuggestionFailedEvent(
                {
                    error: error.message,
                },
                backendAttributes,
            );
            window.showErrorMessage('Error fetching issue suggestions: ' + error.message);
            return this.generateDummyIssueSuggestion(data);
        }
    }

    async generateDummyIssueSuggestion(data: SimplifiedTodoIssueData) {
        const uri = Uri.parse(data.uri);
        const workspaceFolder = workspace.getWorkspaceFolder(uri);
        const relativePath = workspaceFolder ? uri.fsPath.replace(workspaceFolder.uri.fsPath + '/', '') : uri.fsPath;
        return {
            summary: data.summary,
            description: `File: ${relativePath}\nLine: ${data.position.line}`,
        };
    }

    /** `useAlta`: see `generateIssueSuggestion`. It's ignored when AI suggestions are off, as no service is called. */
    async generate(data: SimplifiedTodoIssueData, useAlta?: boolean) {
        return this.settings.isEnabled && this.settings.isAvailable
            ? this.generateIssueSuggestion(data, useAlta)
            : this.generateDummyIssueSuggestion(data);
    }

    async sendFeedback(
        isPositive: boolean,
        data: SimplifiedTodoIssueData,
        feedbackData?: { description: string; contactMe: boolean },
    ) {
        const feedback = isPositive
            ? `Positive feedback for issue suggestion: ${data.summary}`
            : `Negative feedback for issue suggestion: ${data.summary}`;
        console.log('Sending feedback:', feedback);
        try {
            await Container.analyticsApi.fireFeedbackSentEvent({
                feature: 'issueSuggestions',
                feedbackType: isPositive ? 'positive' : 'negative',
            });
            if (feedbackData) {
                await AxonFeedbackSubmitter.send({
                    feature: 'AI Issue Suggestions',
                    description: feedbackData.description,
                    canContact: feedbackData.contactMe,
                    email: (await getUserEmail()) ?? 'placeholder@email.com',
                });
            }
        } catch (error) {
            Logger.error(error, 'Error sending feedback');
        }
    }
}

export async function buildSuggestionSettings(): Promise<IssueSuggestionSettings> {
    const isSuggestionEnabled = getSuggestionEnabled();
    const contextLevel = getSuggestionContextLevel();
    const isSuggestionAvailable = await getSuggestionAvailable();

    return {
        isAvailable: isSuggestionAvailable,
        isEnabled: isSuggestionEnabled,
        level: contextLevel,
    };
}
function getSuggestionEnabled(): boolean {
    const config = workspace.getConfiguration('atlascode.issueSuggestion').get<boolean>('enabled');
    return Boolean(config);
}

function getSuggestionContextLevel(): IssueSuggestionContextLevel {
    const config = workspace
        .getConfiguration('atlascode')
        .get<IssueSuggestionContextLevel>('issueSuggestion.contextLevel');

    return config || IssueSuggestionContextLevel.CodeContext;
}

function getSelectedSite(): DetailedSiteInfo | undefined {
    const siteId = workspace.getConfiguration('atlascode').get<string>('jira.lastCreateSiteAndProject.siteId');
    return siteId ? Container.siteManager.getSiteForId(ProductJira, siteId) : undefined;
}

async function getSuggestionAvailable(): Promise<boolean> {
    const selectedSite = getSelectedSite();
    if (!selectedSite) {
        return false;
    }

    return (await Container.credentialManager.findApiTokenForSite(selectedSite)) !== undefined;
}

async function getUserEmail(): Promise<string | undefined> {
    const selectedSite = getSelectedSite();
    if (!selectedSite) {
        return undefined;
    }

    const client = await Container.credentialManager.getAuthInfo(selectedSite);
    return client?.user.email;
}
