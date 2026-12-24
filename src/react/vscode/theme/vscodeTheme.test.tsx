import { computeStyles } from './styles';
import { createVSCodeTheme } from './vscodeTheme';

describe('settings section headers', () => {
    afterEach(() => {
        document.body.removeAttribute('style');
        document.body.removeAttribute('class');
    });

    it.each([
        ['vscode-dark', '#252525', '#ffffff'],
        ['vscode-light', '#f0f0f0', '#101010'],
        ['vscode-high-contrast', '#001122', '#eeff00'],
    ])('uses matching section header colors for %s', (mode, background, foreground) => {
        document.body.className = mode;
        document.body.style.setProperty('--vscode-button-background', '#0055aa');
        document.body.style.setProperty('--vscode-sideBarSectionHeader-background', background);
        document.body.style.setProperty('--vscode-sideBarSectionHeader-foreground', foreground);

        expect(createVSCodeTheme(computeStyles()).components.MuiAccordionSummary.styleOverrides.root).toMatchObject({
            backgroundColor: background,
            color: foreground,
        });
    });

    it('uses editor colors when the theme omits section header colors', () => {
        document.body.style.setProperty('--vscode-button-background', '#0055aa');
        document.body.style.setProperty('--vscode-editor-background', '#111111');
        document.body.style.setProperty('--vscode-editor-foreground', '#eeeeee');

        expect(createVSCodeTheme(computeStyles()).components.MuiAccordionSummary.styleOverrides.root).toMatchObject({
            backgroundColor: '#111111',
            color: '#eeeeee',
        });
    });
});
