import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

import { DetailedSiteInfo, ProductJira } from '../../../../../atlclients/authInfo';
import { JQLEntry } from '../../../../../config/model';
import { ConfigControllerContext } from '../../configController';
import { useJqlEditDialog } from './useJqlEditDialog';

const mockController = {
    fetchJqlOptions: jest.fn().mockResolvedValue({
        visibleFieldNames: [],
        visibleFunctionNames: [],
        jqlReservedWords: [],
    }),
    fetchJqlSuggestions: jest.fn().mockResolvedValue([]),
    validateJql: jest.fn().mockResolvedValue({ errors: [] }),
} as any;

const createSite = (id: string): DetailedSiteInfo => ({
    id,
    name: id,
    host: `${id}.atlassian.net`,
    isCloud: true,
    product: ProductJira,
    avatarUrl: '',
    baseLinkUrl: `https://${id}.atlassian.net`,
    baseApiUrl: `https://${id}.atlassian.net/rest`,
    userId: 'user',
    credentialId: 'credential',
});

const siteA = createSite('site-a');
const siteB = createSite('site-b');
const sites = [siteA, siteB];

const entryA: JQLEntry = {
    id: 'entry-a',
    siteId: siteA.id,
    name: 'AAA',
    query: 'project = AAA',
    enabled: true,
    monitor: true,
};

const entryB: JQLEntry = {
    id: 'entry-b',
    siteId: siteB.id,
    name: 'BBB',
    query: 'project = BBB',
    enabled: true,
    monitor: true,
};

const Harness: React.FC<{ onSave: (entry: JQLEntry) => void }> = ({ onSave }) => {
    const { openJqlDialog, jqlDialog } = useJqlEditDialog(sites, onSave);
    return (
        <>
            <button onClick={() => openJqlDialog(true, entryA)}>Edit AAA</button>
            <button onClick={() => openJqlDialog(true, entryB)}>Edit BBB</button>
            <button onClick={() => openJqlDialog(true)}>Add JQL</button>
            {jqlDialog}
        </>
    );
};

const renderHarness = (onSave: (entry: JQLEntry) => void) =>
    render(
        <ConfigControllerContext.Provider value={mockController}>
            <Harness onSave={onSave} />
        </ConfigControllerContext.Provider>,
    );

const nameInput = () => screen.getByRole('textbox', { name: /name/i }) as HTMLInputElement;

const waitForDialogToClose = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

const saveJql = async () => {
    const saveButton = screen.getByRole('button', { name: 'Save JQL' }) as HTMLButtonElement;
    await waitFor(() => expect(saveButton.disabled).toBe(false));
    fireEvent.click(saveButton);
    await waitForDialogToClose();
};

describe('useJqlEditDialog', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('does not carry edits from one JQL entry into the next one opened', async () => {
        const onSave = jest.fn();
        renderHarness(onSave);

        fireEvent.click(screen.getByText('Edit AAA'));
        expect(nameInput().value).toBe('AAA');
        fireEvent.change(nameInput(), { target: { value: 'CCC' } });
        await saveJql();

        expect(onSave).toHaveBeenLastCalledWith({ ...entryA, name: 'CCC' });

        fireEvent.click(screen.getByText('Edit BBB'));
        await waitFor(() => expect(nameInput().value).toBe('BBB'));
        await saveJql();

        expect(onSave).toHaveBeenLastCalledWith(entryB);
    });

    it('starts a new JQL entry with an empty name after editing another entry', async () => {
        const onSave = jest.fn();
        renderHarness(onSave);

        fireEvent.click(screen.getByText('Edit AAA'));
        fireEvent.change(nameInput(), { target: { value: 'CCC' } });
        await saveJql();

        fireEvent.click(screen.getByText('Add JQL'));
        await waitFor(() => expect(nameInput().value).toBe(''));
    });

    it('restores the saved values when an edit is cancelled and the entry is reopened', async () => {
        renderHarness(jest.fn());

        fireEvent.click(screen.getByText('Edit AAA'));
        fireEvent.change(nameInput(), { target: { value: 'Unsaved name' } });
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        await waitForDialogToClose();

        fireEvent.click(screen.getByText('Edit AAA'));
        await waitFor(() => expect(nameInput().value).toBe('AAA'));
    });
});
