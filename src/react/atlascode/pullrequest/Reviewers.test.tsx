import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import { emptyBitbucketSite, emptyUser, Reviewer } from '../../../bitbucket/model';
import { AddReviewers } from './AddReviewers';
import { Reviewers } from './Reviewers';

jest.mock('./AddReviewers', () => ({ AddReviewers: jest.fn(() => null) }));

function reviewer(accountId: string, status: Reviewer['status'] = 'UNAPPROVED'): Reviewer {
    return { ...emptyUser, accountId, displayName: accountId, avatarUrl: accountId, role: 'REVIEWER', status };
}

function visibleAvatars() {
    // MUI's AvatarGroup reverses the DOM order and displays it with flex-direction: row-reverse.
    return screen
        .getAllByRole('img')
        .reverse()
        .map((avatar) => avatar.getAttribute('src'));
}

describe('Reviewers', () => {
    const props = { site: emptyBitbucketSite, isLoading: false, onUpdateReviewers: jest.fn() };

    it('keeps approvals visible across refreshes and updates the order when approval changes', () => {
        // Dee's ID sorts first, but her name puts her in the overflow.
        // Ben requested changes and still sorts between Ada and Cam by name.
        const others = [
            { ...reviewer('Dee'), accountId: '0' },
            reviewer('Ben', 'CHANGES_REQUESTED'),
            reviewer('Ada'),
            reviewer('Cam'),
        ];
        const participants = [...others, reviewer('Eli'), reviewer('Zoe', 'APPROVED')];
        const { rerender } = render(<Reviewers {...props} participants={participants} />);

        expect(visibleAvatars()).toEqual(['Zoe', 'Ada', 'Ben', 'Cam']);
        expect(screen.getByText('+2')).toBeTruthy();

        rerender(<Reviewers {...props} participants={[...participants].reverse()} />);
        expect(visibleAvatars()).toEqual(['Zoe', 'Ada', 'Ben', 'Cam']);
        expect(screen.getByText('+2')).toBeTruthy();

        rerender(<Reviewers {...props} participants={[...others, reviewer('Eli', 'APPROVED'), reviewer('Zoe')]} />);
        expect(visibleAvatars()).toEqual(['Eli', 'Ada', 'Ben', 'Cam']);
    });

    it('orders multiple approvals by case-sensitive display name and then account ID', () => {
        const participants = [
            reviewer('Ada'),
            { ...reviewer('0', 'APPROVED'), displayName: 'alex' },
            { ...reviewer('a', 'APPROVED'), displayName: 'Zoe' },
            { ...reviewer('B', 'APPROVED'), displayName: 'Zoe' },
        ];

        render(<Reviewers {...props} participants={participants} />);

        expect(visibleAvatars()).toEqual(['B', 'a', '0', 'Ada']);
    });

    it('keeps the original order for adding reviewers and only shows active non-reviewers', () => {
        const pending = reviewer('Ben');
        const inactive: Reviewer = { ...reviewer('Cam'), role: 'PARTICIPANT' };
        const changes: Reviewer = { ...reviewer('Dee', 'CHANGES_REQUESTED'), role: 'PARTICIPANT' };
        const approved: Reviewer = { ...reviewer('Zoe', 'APPROVED'), role: 'PARTICIPANT' };
        const participants = [pending, inactive, changes, approved];

        render(<Reviewers {...props} participants={participants} />);

        expect(visibleAvatars()).toEqual(['Zoe', 'Ben', 'Dee']);
        expect(participants).toEqual([pending, inactive, changes, approved]);
        expect(jest.mocked(AddReviewers).mock.lastCall?.[0].reviewers).toEqual([pending, changes, approved]);
        expect(screen.getByLabelText('Requested changes')).toBeTruthy();
        fireEvent.mouseOver(screen.getByAltText('Zoe'));
        expect(screen.queryByTitle('Remove Zoe')).toBeNull();
    });

    it('removes only the selected account with a shared name and preserves the remaining reviewer order', async () => {
        const participants = [
            reviewer('Sam'),
            { ...reviewer('other', 'APPROVED'), displayName: 'Sam' },
            reviewer('Ada'),
        ];
        render(<Reviewers {...props} participants={participants} />);

        const selected = screen.getAllByAltText('Sam').find((avatar) => avatar.getAttribute('src') === 'other')!;
        fireEvent.mouseOver(selected);
        fireEvent.click(screen.getByTitle('Remove Sam'));
        await screen.findAllByAltText('Sam');

        expect(props.onUpdateReviewers).toHaveBeenCalledWith([
            expect.objectContaining({ accountId: 'Sam' }),
            expect.objectContaining({ accountId: 'Ada' }),
        ]);
    });

    it('shows the empty state when there are no reviewers', () => {
        render(<Reviewers {...props} participants={[]} />);

        expect(screen.getByText('No reviewers!')).toBeTruthy();
    });
});
