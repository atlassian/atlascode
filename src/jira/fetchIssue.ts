import { createIssueUI, EditIssueUI, editIssueUI } from '@atlassian-pi/jira-metaui-client';
import { DEFAULT_API_VERSION } from '@atlassian-pi/jira-pi-client';
import {
    isMinimalIssue,
    MinimalIssue,
    minimalIssueFromJsonObject,
    MinimalORIssueLink,
} from '@atlassian-pi/jira-pi-common-models';
import { CreateMetaTransformerResult, Fields } from '@atlassian-pi/jira-pi-meta-models';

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
    // Hand the transformer a client whose getIssue result is normalized; every other member goes to the real client.
    const safeClient = new Proxy(client, {
        get(target, prop) {
            if (prop === 'getIssue') {
                return async (...args: Parameters<typeof client.getIssue>) =>
                    normalizeIssueLinkListFields(await target.getIssue(...args), fields);
            }
            const value = Reflect.get(target, prop, target);
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
    return await editIssueUI(issue, safeClient, DEFAULT_API_VERSION, { fields, issueLinkTypes, issueCreateMetadata });
}

/**
 * The metaui transformer calls .map() on every issue-link list field, so a value that is neither
 * empty nor a list breaks the whole issue view. Such values are replaced with an empty list.
 * Can be removed once the transformer guards this itself.
 */
export function normalizeIssueLinkListFields(issueResponse: any, fields: Fields): any {
    for (const [key, field] of Object.entries(fields)) {
        const value = issueResponse?.fields?.[key];
        if (
            (field.schema?.type === 'issuelinks' || field.schema?.items === 'issuelinks') &&
            value !== null &&
            value !== undefined &&
            !Array.isArray(value)
        ) {
            issueResponse.fields[key] = [];
        }
    }
    return issueResponse;
}
