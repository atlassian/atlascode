import { RemoteSource } from '../../typings/git';
import { CacheMap } from '../../util/cachemap';
import { Time } from '../../util/time';
import { HTTPClient } from '../httpClient';
import { BitbucketBranchingModel, BitbucketSite, Commit, Repo, RepositoriesApi, UnknownUser } from '../model';
import { CloudPullRequestApi, maxItemsSupported } from './pullRequests';

export class CloudRepositoriesApi implements RepositoriesApi {
    private repoCache: CacheMap = new CacheMap();
    private branchingModelCache: CacheMap = new CacheMap();

    constructor(private client: HTTPClient) {}

    private async getAllValues<T>(path: string, fields: string): Promise<T[]> {
        let { data } = await this.client.get(path, { pagelen: 100, fields: `next,${fields}` });
        const values: T[] = [...data.values];
        while (data.next) {
            ({ data } = await this.client.get(data.next));
            values.push(...data.values);
        }
        return values;
    }

    async getCloneSources(query?: string): Promise<RemoteSource[]> {
        // VS Code requests new results as the user types. Workspace membership rarely changes mid-search.
        let workspaces = this.repoCache.getItem<string[]>('clone-workspaces');
        if (!workspaces) {
            const memberships = await this.getAllValues<{ workspace: { slug: string } }>(
                '/user/workspaces',
                'values.workspace.slug',
            );
            workspaces = memberships.map(({ workspace }) => workspace.slug);
            this.repoCache.setItem('clone-workspaces', workspaces, Time.MINUTES);
        }
        const results = await Promise.all(
            workspaces.map(async (slug) => {
                const term = JSON.stringify(query);
                const { data } = await this.client.get(`/repositories/${encodeURIComponent(slug)}`, {
                    pagelen: 100,
                    fields: 'values.full_name,values.links.clone.href',
                    ...(query && { q: `name ~ ${term} OR full_name ~ ${term}` }),
                });
                return data.values.map((repo: { full_name: string; links: { clone: { href: string }[] } }) => ({
                    name: repo.full_name,
                    url: repo.links.clone.map(({ href }) => href),
                }));
            }),
        );
        return results.flat();
    }

    async getMirrorHosts(): Promise<string[]> {
        return [];
    }

    async get(site: BitbucketSite): Promise<Repo> {
        const { ownerSlug, repoSlug } = site;

        const cacheKey = `${ownerSlug}::${repoSlug}`;

        const cacheItem = this.repoCache.getItem<Repo>(cacheKey);
        if (cacheItem !== undefined) {
            return cacheItem;
        }

        const [repoData, branchingModel] = await Promise.all([
            this.client.get(`/repositories/${ownerSlug}/${repoSlug}`),
            this.getBranchingModel(site),
        ]);

        const repo: Repo = CloudRepositoriesApi.toRepo(repoData.data, branchingModel);

        this.repoCache.setItem(cacheKey, repo);
        return repo;
    }

    async getDevelopmentBranch(site: BitbucketSite): Promise<string> {
        const [repo, branchingModel] = await Promise.all([this.get(site), this.getBranchingModel(site)]);

        return branchingModel?.development?.branch?.name ?? repo.mainbranch!;
    }

    async getBranches(site: BitbucketSite): Promise<string[]> {
        const { ownerSlug, repoSlug } = site;

        const branches = await this.getAllValues<{ name: string }>(
            `/repositories/${ownerSlug}/${repoSlug}/refs/branches`,
            'values.name',
        );
        return branches.map(({ name }) => name);
    }

    async getBranchingModel(site: BitbucketSite): Promise<BitbucketBranchingModel> {
        const { ownerSlug, repoSlug } = site;

        const cacheKey = `${ownerSlug}::${repoSlug}`;

        const cacheItem = this.branchingModelCache.getItem<BitbucketBranchingModel>(cacheKey);
        if (cacheItem !== undefined) {
            return cacheItem;
        }

        const { data } = await this.client.get(`/repositories/${ownerSlug}/${repoSlug}/branching-model`);

        this.branchingModelCache.setItem(cacheKey, data);
        return data;
    }

    async getCommitsForRefs(site: BitbucketSite, includeRef: string, excludeRef: string): Promise<Commit[]> {
        const { ownerSlug, repoSlug } = site;

        const { data } = await this.client.get(`/repositories/${ownerSlug}/${repoSlug}/commits`, {
            include: includeRef,
            exclude: excludeRef,
            pagelen: maxItemsSupported.commits,
        });

        const commits: any[] = data.values || [];

        return commits.map((commit) => ({
            hash: commit.hash!,
            message: commit.message!,
            ts: commit.date!,
            url: commit.links!.html!.href!,
            htmlSummary: commit.summary ? commit.summary.html! : '',
            rawSummary: commit.summary ? commit.summary.raw! : '',
            author: commit.author ? CloudPullRequestApi.toUserModel(commit.author!.user) : UnknownUser,
        }));
    }

    async getPullRequestIdsForCommit(site: BitbucketSite, commitHash: string): Promise<string[]> {
        const { ownerSlug, repoSlug } = site;

        const { data } = await this.client.get(
            `/repositories/${ownerSlug}/${repoSlug}/commit/${commitHash}/pullrequests`,
        );

        return data.values!.map((pr: any) => pr.id) || [];
    }

    async fetchImage(url: string): Promise<string> {
        const { data } = await this.client.getArrayBuffer(url);
        return data;
    }

    static toRepo(bbRepo: any, branchingModel?: BitbucketBranchingModel): Repo {
        if (!bbRepo) {
            return {
                id: 'REPO_NOT_FOUND',
                name: 'REPO_NOT_FOUND',
                displayName: 'REPO_NOT_FOUND',
                fullName: 'REPO_NOT_FOUND',
                url: '',
                avatarUrl: '',
                mainbranch: undefined,
                issueTrackerEnabled: false,
            };
        }

        const mainbranch = bbRepo.mainbranch?.name;
        const developmentBranch = branchingModel?.development?.branch?.name || mainbranch;

        return {
            id: bbRepo.uuid!,
            name: bbRepo.owner ? bbRepo.owner!.username! : bbRepo.name!,
            displayName: bbRepo.name!,
            fullName: bbRepo.full_name!,
            parentFullName: bbRepo.parent?.full_name,
            url: bbRepo.links!.html!.href!,
            avatarUrl: bbRepo.links!.avatar!.href!,
            mainbranch: mainbranch,
            developmentBranch: developmentBranch,
            branchingModel: branchingModel,
            issueTrackerEnabled: !!bbRepo.has_issues,
        };
    }
}
