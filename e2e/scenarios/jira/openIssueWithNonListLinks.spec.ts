import { APIRequestContext, expect, Page } from '@playwright/test';
import { cleanupWireMockMapping, getIssueFrame, setupWireMockMapping } from 'e2e/helpers';
import { AtlascodeDrawer, AtlassianSettings, JiraIssuePage } from 'e2e/page-objects';
import fs from 'fs';

const ISSUE_NAME = 'BTS-1 - User Interface Bugs';

// A linked-issues field that is not a list used to break the whole issue view with "r.map is not a function"
export async function openIssueWithNonListLinks(page: Page, request: APIRequestContext) {
    await new AtlassianSettings(page).closeSettingsPage();

    const mapping = JSON.parse(fs.readFileSync('e2e/wiremock-mappings/mockedteams/BTS-1/bts1-dc.json', 'utf-8'));
    const issue = JSON.parse(mapping.response.body);
    issue.fields.issuelinks = {};
    const { id } = await setupWireMockMapping(request, 'GET', issue, '/rest/api/2/issue/BTS-1');

    await new AtlascodeDrawer(page).jira.openIssue(ISSUE_NAME);

    const issueFrame = await getIssueFrame(page);
    await expect(issueFrame.getByText('Something went wrong')).toHaveCount(0);
    await new JiraIssuePage(issueFrame).title.expectEqual('User Interface Bugs');

    await cleanupWireMockMapping(request, id);
}
