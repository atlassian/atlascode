import { Commit } from '../../../bitbucket/model';
import { buildPullRequestDescription } from './pullRequestDescription';

const commit = (message: string): Commit =>
    ({
        hash: 'abc',
        message,
    }) as Commit;

describe('buildPullRequestDescription', () => {
    describe('without a template', () => {
        it('returns undefined when there are no commits', () => {
            expect(buildPullRequestDescription([])).toBeUndefined();
        });

        it('uses the commit body for a single commit', () => {
            expect(buildPullRequestDescription([commit('Title line\n\nBody text')])).toBe('Body text');
        });

        it('lists commit messages for multiple commits', () => {
            expect(buildPullRequestDescription([commit('First  '), commit('Second')])).toBe('* First\n\n* Second');
        });

        it('ignores a blank template', () => {
            expect(buildPullRequestDescription([commit('First'), commit('Second')], '  \n')).toBe(
                '* First\n\n* Second',
            );
        });
    });

    describe('with a template', () => {
        it('uses the template verbatim when it has no variables', () => {
            const template = '## Summary\n\n## Testing\n';
            expect(buildPullRequestDescription([commit('First'), commit('Second')], template)).toBe(template);
        });

        it('uses the template even when there are no commits', () => {
            expect(buildPullRequestDescription([], '## Summary')).toBe('## Summary');
        });

        it('expands {{commit_messages}} into a list of commits', () => {
            expect(
                buildPullRequestDescription(
                    [commit('First'), commit('Second')],
                    '## Changes\n{{commit_messages}}\n\n## Testing',
                ),
            ).toBe('## Changes\n* First\n\n* Second\n\n## Testing');
        });

        it('expands every occurrence and tolerates whitespace inside the braces', () => {
            expect(buildPullRequestDescription([commit('Only')], '{{ commit_messages }} / {{commit_messages}}')).toBe(
                '* Only / * Only',
            );
        });

        it('does not interpret $ patterns in commit messages', () => {
            expect(buildPullRequestDescription([commit("costs $& and $'")], '{{commit_messages}}')).toBe(
                "* costs $& and $'",
            );
        });
    });
});
