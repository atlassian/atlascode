import { Uri } from 'vscode';

import { ProductJira } from '../../atlclients/authInfo';
import { BannerDelegate } from './bannerDelegate';
import { NotificationManagerImpl } from './notificationManager';
import { AtlasCodeNotification, NotificationSurface, NotificationType } from './notificationManager';

const authNotifierFetchNotifications = jest.fn();
jest.mock('./authNotifier', () => ({
    AuthNotifier: {
        getInstance: jest.fn(() => ({
            onAuthChange: jest.fn(),
            fetchNotifications: authNotifierFetchNotifications,
        })),
    },
}));
jest.mock('../../container', () => ({
    Container: {
        analyticsClient: {
            sendTrackEvent: jest.fn(),
        },
        credentialManager: {
            onDidAuthChange: jest.fn(),
            getAuthInfo: jest.fn(() => Promise.resolve(undefined)),
            getCloudAuthInfo: jest.fn(() => Promise.resolve([])),
        },
        siteManager: {
            getSitesAvailable: jest.fn(() => []),
        },
        config: {
            jira: {
                enabled: true,
            },
            bitbucket: {
                enabled: true,
            },
        },
        context: {
            globalState: {
                // should return an empty list
                get: jest.fn(() => []),
                update: jest.fn(),
            },
        },
    },
}));

describe('NotificationManagerImpl', () => {
    let notificationManager: NotificationManagerImpl;

    beforeEach(() => {
        notificationManager = NotificationManagerImpl.getInstance();
        notificationManager.unregisterDelegate(BannerDelegate.getInstance());
        notificationManager.stopListening(); // Ensure no listeners are running between tests
    });

    afterEach(() => {
        notificationManager.stopListening();
    });

    it('should return the same instance for getInstance', () => {
        const instance1 = NotificationManagerImpl.getInstance();
        const instance2 = NotificationManagerImpl.getInstance();
        expect(instance1).toBe(instance2);
    });

    it('should start and stop listening and notifiers should be called', () => {
        jest.useFakeTimers();
        const setIntervalMock = jest.spyOn(global, 'setInterval');
        const clearIntervalMock = jest.spyOn(global, 'clearInterval');

        notificationManager.listen();
        expect(setIntervalMock).toHaveBeenCalledTimes(1);

        // confirm that notifiers are run immediately
        expect(authNotifierFetchNotifications).toHaveBeenCalledTimes(1);

        // confirm that double listen does not create multiple intervals or multiple runNotifiers
        notificationManager.listen();
        expect(setIntervalMock).toHaveBeenCalledTimes(1);
        expect(authNotifierFetchNotifications).toHaveBeenCalledTimes(1);

        // confirm that notifiers are run every minute
        jest.advanceTimersByTime(60 * 1000);
        expect(authNotifierFetchNotifications).toHaveBeenCalledTimes(2);

        // confirm that stopListening clears the interval and stops the notifiers
        notificationManager.stopListening();
        expect(clearIntervalMock).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(60 * 1000);
        expect(authNotifierFetchNotifications).toHaveBeenCalledTimes(2); // should not be called again

        setIntervalMock.mockRestore();
        clearIntervalMock.mockRestore();
        jest.useRealTimers();
    });

    it('should register and unregister delegates', () => {
        const mockDelegate = {
            onNotificationChange: jest.fn(),
            getSurface: jest.fn(() => NotificationSurface.All),
        };
        notificationManager.registerDelegate(mockDelegate);
        const uri = Uri.parse(generateRandomFileUri());
        notificationManager.addNotification({
            id: generateRandomString(),
            message: 'Test Notification',
            notificationType: NotificationType.AssignedToYou,
            uri: uri,
            product: ProductJira,
            timestamp: Date.now(),
        });

        expect(mockDelegate.onNotificationChange).toHaveBeenCalledTimes(1);

        notificationManager.unregisterDelegate(mockDelegate);

        notificationManager.addNotification({
            id: generateRandomString(),
            message: 'Another Test Notification',
            notificationType: NotificationType.AssignedToYou,
            uri: uri,
            product: ProductJira,
            timestamp: Date.now(),
        });
        expect(mockDelegate.onNotificationChange).toHaveBeenCalledTimes(1);
    });

    it('should add and retrieve notifications by URI', () => {
        const uri = Uri.parse(generateRandomFileUri());
        const notification: AtlasCodeNotification = {
            id: generateRandomString(),
            message: 'Test Notification',
            notificationType: NotificationType.AssignedToYou,
            uri: uri,
            product: ProductJira,
            timestamp: Date.now(),
        };

        notificationManager.addNotification(notification);
        const notifications = notificationManager.getNotificationsByUri(uri, NotificationSurface.All);
        expect(notifications.size).toBe(1);
        expect(notifications.get(notification.id)).toEqual(notification);
    });

    it('should not add duplicate notifications', () => {
        const uri = Uri.parse(generateRandomFileUri());
        const notification: AtlasCodeNotification = {
            id: generateRandomString(),
            message: 'Test Notification',
            notificationType: NotificationType.AssignedToYou,
            uri: uri,
            product: ProductJira,
            timestamp: Date.now(),
        };

        notificationManager.addNotification(notification);
        notificationManager.addNotification(notification);
        const notifications = notificationManager.getNotificationsByUri(uri, NotificationSurface.All);
        expect(notifications.size).toBe(1);
    });

    it('should clear all notifications for a URI', () => {
        const uri = Uri.parse(generateRandomFileUri());
        const notification1: AtlasCodeNotification = {
            id: generateRandomString(),
            message: 'Test Notification 1',
            notificationType: NotificationType.AssignedToYou,
            uri: uri,
            product: ProductJira,
            timestamp: Date.now(),
        };
        const notification2: AtlasCodeNotification = {
            id: generateRandomString(),
            message: 'Test Notification 2',
            notificationType: NotificationType.JiraComment,
            uri: uri,
            product: ProductJira,
            timestamp: Date.now(),
        };

        notificationManager.addNotification(notification1);
        notificationManager.addNotification(notification2);
        notificationManager.clearNotificationsByUri(uri);
        const notifications = notificationManager.getNotificationsByUri(uri, NotificationSurface.All);
        expect(notifications.size).toBe(0);
    });

    it('should filter notifications by surface type', () => {
        const uri = Uri.parse(generateRandomFileUri());
        const bannerOnlyNotification: AtlasCodeNotification = {
            id: generateRandomString(),
            message: 'Banner Notification',
            notificationType: NotificationType.AssignedToYou,
            uri: uri,
            product: ProductJira,
            timestamp: Date.now(),
        };
        const badgeAndBannerNotification: AtlasCodeNotification = {
            id: generateRandomString(),
            message: 'Badge and Badge Notification',
            notificationType: NotificationType.LoginNeeded,
            uri: uri,
            product: ProductJira,
            timestamp: Date.now(),
        };

        notificationManager.addNotification(bannerOnlyNotification);
        notificationManager.addNotification(badgeAndBannerNotification);

        const bannerNotifications = notificationManager.getNotificationsByUri(uri, NotificationSurface.Banner);
        expect(bannerNotifications.size).toBe(2);
        expect(bannerNotifications.get(bannerOnlyNotification.id)).toEqual(bannerOnlyNotification);
        expect(bannerNotifications.get(badgeAndBannerNotification.id)).toEqual(badgeAndBannerNotification);

        const badgeNotifications = notificationManager.getNotificationsByUri(uri, NotificationSurface.Badge);
        expect(badgeNotifications.size).toBe(1);
        expect(badgeNotifications.get(badgeAndBannerNotification.id)).toEqual(badgeAndBannerNotification);
    });

    it('should exclude notifications from banner surface once marked as banner-shown', async () => {
        const uri = Uri.parse(generateRandomFileUri());
        const notification: AtlasCodeNotification = {
            id: generateRandomString(),
            message: 'Jira Comment Notification',
            notificationType: NotificationType.JiraComment,
            uri: uri,
            product: ProductJira,
            timestamp: Date.now(),
        };

        notificationManager.addNotification(notification);

        // Before marking as banner-shown, notification should appear in both Banner and Badge surfaces
        let bannerNotifications = notificationManager.getNotificationsByUri(uri, NotificationSurface.Banner);
        let badgeNotifications = notificationManager.getNotificationsByUri(uri, NotificationSurface.Badge);
        expect(bannerNotifications.size).toBe(1);
        expect(badgeNotifications.size).toBe(1);

        // Mark the notification as banner-shown
        await notificationManager.markBannerShown(notification.id, notification.timestamp);

        // After marking as banner-shown, notification should NOT appear in Banner surface
        // but should still appear in Badge surface
        bannerNotifications = notificationManager.getNotificationsByUri(uri, NotificationSurface.Banner);
        badgeNotifications = notificationManager.getNotificationsByUri(uri, NotificationSurface.Badge);
        expect(bannerNotifications.size).toBe(0);
        expect(badgeNotifications.size).toBe(1);
        expect(badgeNotifications.get(notification.id)).toEqual(notification);
    });

    it('should track banner-shown state correctly', async () => {
        const notificationId = generateRandomString();
        const timestamp = Date.now();

        // Initially, hasBannerBeenShown should return false
        expect(notificationManager.hasBannerBeenShown(notificationId)).toBe(false);

        // After marking as shown, it should return true
        await notificationManager.markBannerShown(notificationId, timestamp);
        expect(notificationManager.hasBannerBeenShown(notificationId)).toBe(true);

        // Marking the same notification again should not cause issues
        await notificationManager.markBannerShown(notificationId, timestamp);
        expect(notificationManager.hasBannerBeenShown(notificationId)).toBe(true);
    });
});

function generateRandomFileUri(): string {
    return `file://${Math.random().toString(36).substring(2)}`;
}

function generateRandomString(): string {
    return Math.random().toString(36).substring(2);
}
