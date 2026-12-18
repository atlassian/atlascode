import { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios';
import { commands, window } from 'vscode';

import { Commands } from '../constants';
import { Logger } from '../logger';
import { AuthInfoState, DetailedSiteInfo, ProductBitbucket } from './authInfo';
import { AuthInterceptor } from './authInterceptor';
import { CredentialManager } from './authStore';

/**
 * Returns true when an HTTP error means the credentials themselves were rejected, rather than the user lacking
 * permission on one resource.
 *
 * A 401 always means the credentials were rejected. A 403 usually means the credentials are fine but the user can't
 * see that resource (for example a Jira issue in a restricted project), so it only counts when the server says
 * authentication was denied. Jira and Bitbucket Data Center do this, for example when a CAPTCHA is required after
 * repeated failed logins.
 */
export function isCredentialRejection(e: any): boolean {
    const status = e?.response?.status;
    if (status === 401) {
        return true;
    }
    if (status !== 403) {
        return false;
    }
    const headers = e.response.headers ?? {};
    const header = (name: string): string => {
        const value = typeof headers.get === 'function' ? headers.get(name) : headers[name];
        return value === undefined || value === null ? '' : String(value);
    };
    if (header('x-authentication-denied-reason')) {
        return true;
    }
    const loginReason = header('x-seraph-loginreason').toUpperCase();
    return loginReason.includes('AUTHENTICATION_DENIED') || loginReason.includes('AUTHENTICATED_FAILED');
}

/**
 * BasicInterceptor detects responses where the REST service rejected the credentials (see isCredentialRejection) and
 * blocks further requests with the same client. A 403 caused only by missing permissions on one resource passes
 * through without invalidating the site. It delegates to CredentialManager.handleApiUnauthorized; the auth store
 * decides whether to persist Invalid and takes care of evicting cached clients for OAuth so the next request triggers
 * token refresh.
 */
export class BasicInterceptor implements AuthInterceptor {
    private _requestInterceptor: (config: AxiosRequestConfig) => any;
    private _responseInterceptor: (value: AxiosResponse<any>) => AxiosResponse<any>;
    private _errorInterceptor: (error: any) => any;
    private _invalidCredentials = false;

    constructor(
        private site: DetailedSiteInfo,
        private authStore: CredentialManager,
    ) {
        this._responseInterceptor = (value: AxiosResponse<any>) => {
            return value;
        };

        this._requestInterceptor = async (config: AxiosRequestConfig) => {
            if (this._invalidCredentials) {
                Logger.debug(`Blocking request due to previous 40[1|3]`);
                return Promise.reject(new Error('Credentials are invalid. Please update your credentials.'));
            }
            return config;
        };

        this._errorInterceptor = (e: any) => {
            if (isCredentialRejection(e)) {
                Logger.debug(`Received ${e.response?.status} - marking credentials as invalid`);
                this.showError();
                this._invalidCredentials = true;
                this.authStore.handleApiUnauthorized(this.site);
            } else if (e.response?.status === 403) {
                Logger.debug(`Received 403 without an authentication failure - not marking credentials as invalid`);
            }
            return Promise.reject(e);
        };
    }

    public async attachToAxios(transport: AxiosInstance) {
        const credentials = await this.authStore.getAuthInfo(this.site);
        if (credentials?.state === AuthInfoState.Invalid) {
            Logger.debug(`Credentials are already marked as invalid.`);
            this.showError();
            this._invalidCredentials = true;
        }
        transport.interceptors.request.use(this._requestInterceptor);
        transport.interceptors.response.use(this._responseInterceptor, this._errorInterceptor);
    }

    showError() {
        const authCommand =
            this.site.product.key === ProductBitbucket.key ? Commands.ShowBitbucketAuth : Commands.ShowJiraAuth;
        window
            .showErrorMessage(`Credentials refused for ${this.site.baseApiUrl}`, { modal: false }, `Update Credentials`)
            .then((userChoice) => {
                if (userChoice === 'Update Credentials') {
                    commands.executeCommand(authCommand);
                }
            });
    }
}
