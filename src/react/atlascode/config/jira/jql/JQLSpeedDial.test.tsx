import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import { JQLSpeedDial } from './JQLSpeedDial';

jest.mock('@mui/material/SpeedDial', () => {
    const React = require('react');
    return ({ children, open, onOpen, onClose }: any) => (
        <div>
            <button onClick={onOpen}>Open actions</button>
            {open && children}
            <button onClick={onClose}>Close actions</button>
        </div>
    );
});

jest.mock('@mui/material/SpeedDialAction', () => {
    return ({ tooltipTitle, onClick }: any) => <button onClick={onClick}>{tooltipTitle}</button>;
});

jest.mock('@mui/material/SpeedDialIcon', () => () => null);
jest.mock('@mui/icons-material/FilterList', () => () => null);
jest.mock('@mui/icons-material/Input', () => () => null);

describe('JQLSpeedDial', () => {
    it('opens the JQL dialog when Add JQL is selected', () => {
        const openJqlDialog = jest.fn();

        render(<JQLSpeedDial openJqlDialog={openJqlDialog} openFilterDialog={jest.fn()} />);

        fireEvent.click(screen.getByText('Open actions'));
        fireEvent.click(screen.getByText('Add JQL'));

        expect(openJqlDialog).toHaveBeenCalledWith(true);
    });

    it('opens the filter dialog when Import Filter is selected', () => {
        const openFilterDialog = jest.fn();

        render(<JQLSpeedDial openJqlDialog={jest.fn()} openFilterDialog={openFilterDialog} />);

        fireEvent.click(screen.getByText('Open actions'));
        fireEvent.click(screen.getByText('Import Filter'));

        expect(openFilterDialog).toHaveBeenCalledWith(true);
    });
});
void React;
