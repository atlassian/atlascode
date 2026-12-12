import { VSCodeStyles } from './styles';
import { createVSCodeTheme } from './vscodeTheme';

jest.mock('@mui/material', () => ({
    createTheme: jest.fn((theme) => theme),
}));

jest.mock('./colors', () => ({
    darken: (color: string) => color,
    lighten: (color: string) => color,
}));

describe('createVSCodeTheme', () => {
    afterEach(() => {
        document.body.className = '';
        jest.clearAllMocks();
    });

    it('detects dark mode when vscode-dark is accompanied by another class', () => {
        document.body.className = 'vscode-dark extra-class';

        const theme = createVSCodeTheme({} as VSCodeStyles);

        expect(theme.palette.mode).toBe('dark');
    });

    it('detects light mode when vscode-dark is absent', () => {
        document.body.className = 'vscode-light extra-class';

        const theme = createVSCodeTheme({} as VSCodeStyles);

        expect(theme.palette.mode).toBe('light');
    });
});
