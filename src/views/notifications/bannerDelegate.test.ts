import { Uri, window } from 'vscode';

import { notificationChangeEvent } from '../../analytics';
import { ProductBitbucket, ProductJira } from '../../atlclients/authInfo';
import { configuration } from '../../config/configuration';
import { BannerDelegate } from './bannerDelegate';
import {
    AtlasCodeNotification,
    NotificationAction,
    NotificationChangeEvent,
    NotificationManagerImpl,
    NotificationSurface,
    NotificationType,
} from './notificationManager';

// Helper to flush all pending promises when using fake timers
const flushPromises = () => new Promise((resolve) => jest.requireActual('timers').setImmediate(resolve));

jest.mock('../../commands', () => ({
    Commands: {
        ShowJiraAuth: 'ShowJiraAuth',
    },
}));
jest.mock('../../container', () => ({
    Container: {
        analyticsClient: {
            sendTrackEvent: jest.fn(),
        },
    },
}));
jest.mock('../../analytics', () => ({
    notificationChangeEvent: jest.fn().mockResolvedValue({}),
}));
jest.mock('./notificationManager', () => ({
    NotificationManagerImpl: {
        getInstance: jest.fn().mockReturnValue({
            registerDelegate: jest.fn(),
            markBannerShown: jest.fn().mockResolvedValue(undefined),
        }),
    },
    NotificationSurface: {
        Banner: 'Banner',
    },
    NotificationAction: {
        Added: 'Added',
        Removed: 'Removed',
    },
    NotificationType: {
        JiraComment: 'JiraComment',
        PRComment: 'PRComment',
        LoginNeeded: 'LoginNeeded',
    },
}));

describe('BannerDelegate', () => {
    let bannerDelegate: BannerDelegate;
    const SHORT_TIMEOUT = 500; // Short timeout for testing

    beforeEach(() => {
        jest.clearAllMocks();
        bannerDelegate = BannerDelegate.getInstance();
    });

    it('should return the same instance for getInstance', () => {
        const instance1 = BannerDelegate.getInstance();
        const instance2 = BannerDelegate.getInstance();
        expect(instance1).toBe(instance2);
    });

    it('should return the correct surface', () => {
        expect(bannerDelegate.getSurface()).toBe(NotificationSurface.Banner);
    });

    describe('Jira comment notifications', () => {
        const comment: AtlasCodeNotification = {
            id: 'jira',
            message: 'Jira comment',
            notificationType: NotificationType.JiraComment,
            product: ProductJira,
            uri: Uri.parse('https://example.atlassian.net/browse/TEST-1'),
            timestamp: Date.now(),
        };

        function queue(...notifications: AtlasCodeNotification[]) {
            bannerDelegate.onNotificationChange({
                action: NotificationAction.Added,
                notifications: new Map(notifications.map((n) => [n.id, n])),
            });
        }

        beforeEach(() => {
            jest.useFakeTimers();
        });

        afterEach(() => {
            jest.useRealTimers();
            jest.restoreAllMocks();
        });

        it.each([undefined, true])('shows the banner when the setting is %s', async (enabled) => {
            jest.spyOn(configuration, 'get').mockReturnValue(enabled);
            queue(comment);
            await jest.advanceTimersByTimeAsync(SHORT_TIMEOUT);

            expect(window.showInformationMessage).toHaveBeenCalledWith(comment.message, 'View TEST-1');
        });

        it('skips a comment muted while queued and shows the next one after re-enabling', async () => {
            const setting = jest.spyOn(configuration, 'get').mockReturnValue(true);
            queue(comment);
            setting.mockReturnValue(false);
            await jest.advanceTimersByTimeAsync(SHORT_TIMEOUT);

            expect(window.showInformationMessage).not.toHaveBeenCalled();
            expect(NotificationManagerImpl.getInstance().markBannerShown).not.toHaveBeenCalled();
            expect(notificationChangeEvent).not.toHaveBeenCalled();
            expect(setting).toHaveBeenCalledWith('jira.showCommentNotifications');

            setting.mockReturnValue(true);
            queue({ ...comment, id: 'next', message: 'Next Jira comment' });
            await jest.advanceTimersByTimeAsync(SHORT_TIMEOUT);

            expect(window.showInformationMessage).toHaveBeenCalledTimes(1);
            expect(window.showInformationMessage).toHaveBeenCalledWith('Next Jira comment', 'View TEST-1');
        });

        it('still shows Bitbucket comments and Jira login prompts when Jira comments are muted', async () => {
            jest.spyOn(configuration, 'get').mockReturnValue(false);
            queue(
                comment,
                {
                    ...comment,
                    id: 'pr',
                    message: 'PR comment',
                    notificationType: NotificationType.PRComment,
                    product: ProductBitbucket,
                    uri: Uri.parse('https://bitbucket.org/team/repo/pull-requests/123'),
                },
                { ...comment, id: 'login', message: 'Login required', notificationType: NotificationType.LoginNeeded },
            );
            await jest.advanceTimersByTimeAsync(SHORT_TIMEOUT);

            expect(window.showInformationMessage).toHaveBeenCalledTimes(2);
            expect(window.showInformationMessage).toHaveBeenCalledWith('PR comment', 'View PR #123');
            expect(window.showInformationMessage).toHaveBeenCalledWith('Login required', 'Log in to Jira');
        });
    });

    it('should add notifications to the pile and update the timer on notification change and post notifications after a short time', async () => {
        jest.useFakeTimers();
        const event: NotificationChangeEvent = {
            action: NotificationAction.Added,
            notifications: new Map([
                [
                    'testKey',
                    {
                        id: 'testId',
                        message: 'Test notification',
                        notificationType: NotificationType.LoginNeeded,
                        uri: Uri.parse('file://test'),
                        product: ProductJira,
                        timestamp: Date.now(),
                    },
                ],
            ]),
        };

        bannerDelegate.onNotificationChange(event);

        // Verify that the event was added to the pile
        expect((bannerDelegate as any).pile.size).toBe(1);

        // Verify that the timer was set
        expect((bannerDelegate as any).timer).toBeDefined();

        // Verify that after a short time, the timer will trigger the display of the notification
        jest.advanceTimersByTime(SHORT_TIMEOUT); // Simulate the passage of time
        // Flush all pending promises from async aggregateAndShowNotifications chain
        await flushPromises();
        expect(window.showInformationMessage).toHaveBeenCalledTimes(1);
        expect((bannerDelegate as any).timer).toBeUndefined();
        expect((bannerDelegate as any).pile.size).toBe(0); // Pile should be cleared after showing the notification
        jest.useRealTimers();
    });

    it('should delay the display of notifications if multiple events are added within a short time', async () => {
        jest.useFakeTimers();
        const event1: NotificationChangeEvent = {
            action: NotificationAction.Added,
            notifications: new Map([
                [
                    'testKey1',
                    {
                        id: 'testId1',
                        message: 'Test notification 1',
                        notificationType: NotificationType.LoginNeeded,
                        uri: Uri.parse('file://test1'),
                        product: ProductJira,
                        timestamp: Date.now(),
                    },
                ],
            ]),
        };
        const event2: NotificationChangeEvent = {
            action: NotificationAction.Added,
            notifications: new Map([
                [
                    'testKey2',
                    {
                        id: 'testId2',
                        message: 'Test notification 2',
                        notificationType: NotificationType.LoginNeeded,
                        uri: Uri.parse('file://test2'),
                        product: ProductJira,
                        timestamp: Date.now(),
                    },
                ],
            ]),
        };
        bannerDelegate.onNotificationChange(event1);
        jest.advanceTimersByTime(SHORT_TIMEOUT / 2); // Simulate the passage of time

        // verify that timer has not yet triggered
        expect(window.showInformationMessage).not.toHaveBeenCalled();
        expect((bannerDelegate as any).timer).toBeDefined();
        expect((bannerDelegate as any).pile.size).toBe(1); // Pile should still contain the first event

        // Add a second event before the timer triggers
        bannerDelegate.onNotificationChange(event2);
        jest.advanceTimersByTime(SHORT_TIMEOUT / 2); // Simulate the passage of time

        // verify that the timer has still not yet triggered
        expect(window.showInformationMessage).not.toHaveBeenCalled();
        expect((bannerDelegate as any).timer).toBeDefined();
        expect((bannerDelegate as any).pile.size).toBe(2); // Pile should now contain both events

        // Advance the timer to trigger the display of notifications
        jest.advanceTimersByTime(SHORT_TIMEOUT / 2 + 1); // Simulate the passage of time
        // Flush all pending promises from async aggregateAndShowNotifications chain
        await flushPromises();

        // Verify that the notifications are displayed
        expect(window.showInformationMessage).toHaveBeenCalledTimes(2);
        expect((bannerDelegate as any).timer).toBeUndefined(); // Timer should be cleared
        expect((bannerDelegate as any).pile.size).toBe(0); // Pile should be cleared after showing the notifications
        jest.useRealTimers();
    });

    it('should not add notifications to the pile if the action is Removed', () => {
        jest.useFakeTimers();

        const event: NotificationChangeEvent = {
            action: NotificationAction.Removed,
            notifications: new Map(),
        };

        bannerDelegate.onNotificationChange(event);
        jest.advanceTimersByTime(SHORT_TIMEOUT); // Simulate the passage of time
        // Verify that the pile remains empty
        expect((bannerDelegate as any).pile.size).toBe(0);
        jest.useRealTimers();
    });
});
