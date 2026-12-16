export enum Features {
    EnableErrorTelemetry = 'atlascode-send-error-telemetry',
    /** Issue suggestions come only from the Alta workflow `jira.issue-create-from-code`, with no convo-ai fallback. */
    EnableAiSuggestionsAlta = 'atlascode-enable-ai-suggestions-alta',
    AtlaskitEditor = 'atlascode-use-new-atlaskit-editor',
    CreateWorkItemWebviewV2 = 'atlascode-create-work-item-webview-test',
    SentryLogging = 'atlascode-sentry-logging',
    RequireDedicatedRovoDevAuth = 'atlascode-require-dedicated-rovodev-auth',
}

/**
 * Default values for feature gates when remote config is unavailable.
 * This might happen during initialization or if there are network issues.
 */
export const defaultFeatureGateValues: Partial<FeatureGateValues> = {
    [Features.RequireDedicatedRovoDevAuth]: false,
};

export const enum Experiments {
    // No experiment is currently running. When a new one starts, replace this placeholder and its ExperimentGates entry.
    AtlascodeExperiment = '',
}

export const ExperimentGates: Record<Experiments, ExperimentPayload> = {
    [Experiments.AtlascodeExperiment]: {
        parameter: 'enabled',
        defaultValue: false,
    },
};

type ExperimentPayload = { parameter: string; defaultValue: any };

export type FeatureGateValues = Record<Features, boolean>;
export type ExperimentGateValues = Record<Experiments, any>;
