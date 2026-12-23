export const IssueKeyRegEx = new RegExp(/[a-zA-Z0-9]+-\d+/g);

// Hover needs the full project key. In branch names, an underscore can separate a prefix from the key.
export const HoverIssueKeyRegEx = /[a-zA-Z0-9][a-zA-Z0-9_]*-\d+/g;

export function parseJiraIssueKeys(text?: string): string[] {
    if (!text) {
        return [];
    }
    const issueKeys = text.match(IssueKeyRegEx) || [];
    return Array.from(new Set(issueKeys));
}
