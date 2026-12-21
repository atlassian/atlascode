import { Container } from '../container';
import { DetailedSiteInfo } from './authInfo';

export async function getSavedFilterJql(site: DetailedSiteInfo, filterId: string): Promise<string> {
    const client = await Container.clientManager.jiraClient(site);
    const filter = await client.getFilter(encodeURIComponent(filterId));
    if (typeof filter?.jql !== 'string') {
        throw new Error('The saved Jira filter is unavailable');
    }
    return filter.jql;
}
