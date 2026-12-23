import { createIssueUI, EditIssueUI, editIssueUI } from '@atlassian-pi/jira-metaui-client';
import { DEFAULT_API_VERSION } from '@atlassian-pi/jira-pi-client';
import {
    isMinimalIssue,
    MinimalIssue,
    minimalIssueFromJsonObject,
    MinimalORIssueLink,
} from '@atlassian-pi/jira-pi-common-models';
import { CreateMetaTransformerResult } from '@atlassian-pi/jira-pi-meta-models';

import { DetailedSiteInfo } from '../atlclients/authInfo';
import { Container } from '../container';
import { SearchJiraHelper } from '../views/jira/searchJiraHelper';

export async function fetchCreateIssueUI(
    siteDetails: DetailedSiteInfo,
    projectKey: string,
): Promise<CreateMetaTransformerResult<DetailedSiteInfo>> {
    const client = await Container.clientManager.jiraClient(siteDetails);
    const [fields, issueLinkTypes, issueCreateMetadata] = await Promise.all([
        Container.jiraSettingsManager.getAllFieldsForSite(siteDetails),
        Container.jiraSettingsManager.getIssueLinkTypes(siteDetails),
        Container.jiraSettingsManager.getIssueCreateMetadata(projectKey, siteDetails),
    ]);
    return await createIssueUI(projectKey, client, DEFAULT_API_VERSION, {
        fields,
        issueLinkTypes,
        issueCreateMetadata,
    });
}

export async function getCachedOrFetchMinimalIssue(
    issueKey: string,
    siteDetails: DetailedSiteInfo,
): Promise<MinimalIssue<DetailedSiteInfo>> {
    const foundIssue = await getCachedIssue(issueKey);

    if (foundIssue && isMinimalIssue(foundIssue)) {
        return foundIssue;
    }

    return await fetchMinimalIssue(issueKey, siteDetails);
}

export async function getCachedIssue(issueKey: string): Promise<MinimalORIssueLink<DetailedSiteInfo> | undefined> {
    return SearchJiraHelper.findIssue(issueKey);
}

export async function fetchMinimalIssue(
    issue: string,
    siteDetails: DetailedSiteInfo,
): Promise<MinimalIssue<DetailedSiteInfo>> {
    const [client, epicInfo] = await Promise.all([
        Container.clientManager.jiraClient(siteDetails),
        Container.jiraSettingsManager.getEpicFieldsForSite(siteDetails),
    ]);
    const fieldIds = Container.jiraSettingsManager.getMinimalIssueFieldIdsForSite(epicInfo);

    const res = await client.getIssue(issue, fieldIds);
    return minimalIssueFromJsonObject(res, siteDetails, epicInfo);
}

export async function fetchEditIssueUI(issue: MinimalIssue<DetailedSiteInfo>): Promise<EditIssueUI<DetailedSiteInfo>> {
    const client = await Container.clientManager.jiraClient(issue.siteDetails);
    const [fields, issueLinkTypes, issueCreateMetadata] = await Promise.all([
        Container.jiraSettingsManager.getAllFieldsForSite(issue.siteDetails),
        Container.jiraSettingsManager.getIssueLinkTypes(issue.siteDetails),
        Container.jiraSettingsManager.getIssueCreateMetadata(
            issue.key.substring(0, issue.key.indexOf('-')), // Project Key
            issue.siteDetails,
        ),
    ]);
    // The transformer calls .map() on every issue-link list field, so a non-list value breaks the whole issue view.
    const safeClient: typeof client = Object.create(client);
    safeClient.getIssue = async (...args: Parameters<typeof client.getIssue>) => {
        const res = await client.getIssue(...args);
        for (const [key, field] of Object.entries(fields)) {
            const schema = (field as any)?.schema;
            const value = res?.fields?.[key];
            if (
                (schema?.type === 'issuelinks' || schema?.items === 'issuelinks') &&
                value !== null &&
                value !== undefined &&
                !Array.isArray(value)
            ) {
                res.fields[key] = [];
            }
        }
        return res;
    };
    return await editIssueUI(issue, safeClient, DEFAULT_API_VERSION, { fields, issueLinkTypes, issueCreateMetadata });
}
