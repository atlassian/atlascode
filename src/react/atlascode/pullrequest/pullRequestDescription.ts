import { Commit } from '../../../bitbucket/model';

/**
 * Bitbucket template variable that expands to an unordered list of the PR's commit messages.
 * See https://support.atlassian.com/bitbucket-cloud/docs/pull-request-and-merge-settings/
 */
export const COMMIT_MESSAGES_VARIABLE = /\{\{\s*commit_messages\s*\}\}/g;

function commitMessageList(commits: Commit[]): string {
    return commits.map((c) => `* ${c.message.trimRight()}`).join('\n\n');
}

/**
 * Builds the initial pull request description.
 *
 * When the repository provides a description template (e.g. `.bitbucket/pull_request_template.md`
 * on the source branch), it's used as-is, with `{{commit_messages}}` expanded to the list of commits,
 * matching how Bitbucket's web UI pre-fills the description.
 *
 * Without a template, the description falls back to the commit-based default:
 * the body of the commit message for a single commit, or a list of commit messages for multiple commits.
 *
 * Returns `undefined` when there's nothing to pre-fill.
 */
export function buildPullRequestDescription(commits: Commit[], template?: string): string | undefined {
    if (template !== undefined && template.trim().length > 0) {
        return template.replace(COMMIT_MESSAGES_VARIABLE, () => commitMessageList(commits));
    }

    if (commits.length === 1) {
        const message = commits[0].message ?? '';
        return message.substring(message.indexOf('\n') + 1).trimLeft();
    }

    if (commits.length > 1) {
        return commitMessageList(commits);
    }

    return undefined;
}
