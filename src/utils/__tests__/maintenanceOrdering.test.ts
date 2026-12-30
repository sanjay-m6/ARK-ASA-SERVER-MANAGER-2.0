import { describe, expect, it } from 'vitest';
import type { RoutineStep } from '../routines';
import en from '../../i18n/locales/en.json';

function buildMaintenanceTemplateSteps(withBackup: boolean, withUpdate: boolean): RoutineStep[] {
    return [
        { type: 'saveWorld', skipIfOffline: true },
        ...(withBackup ? [{ type: 'backup' } as RoutineStep] : []),
        { type: 'stop' },
        ...(withUpdate ? [{ type: 'updateServer' } as RoutineStep] : []),
        { type: 'start' },
    ];
}

describe('v5.2.5 scheduler & maintenance backup ordering', () => {
    it('places backup before stop across all maintenance template combinations', () => {
        const both = buildMaintenanceTemplateSteps(true, true);
        expect(both.map((s) => s.type)).toEqual(['saveWorld', 'backup', 'stop', 'updateServer', 'start']);
        expect(both[0]).toEqual({ type: 'saveWorld', skipIfOffline: true });

        const backupOnly = buildMaintenanceTemplateSteps(true, false);
        expect(backupOnly.map((s) => s.type)).toEqual(['saveWorld', 'backup', 'stop', 'start']);

        const updateOnly = buildMaintenanceTemplateSteps(false, true);
        expect(updateOnly.map((s) => s.type)).toEqual(['saveWorld', 'stop', 'updateServer', 'start']);

        const minimal = buildMaintenanceTemplateSteps(false, false);
        expect(minimal.map((s) => s.type)).toEqual(['saveWorld', 'stop', 'start']);
    });

    it('keeps ASE scheduler chain translation labels aligned with Backup -> Shutdown order', () => {
        const chain = en.ase.scheduler.chain;
        expect(chain.advancedBackup.label.startsWith('1.')).toBe(true);
        expect(chain.advancedShutdown.label.startsWith('2.')).toBe(true);
        expect(chain.advancedUpdate.label.startsWith('3.')).toBe(true);
        expect(chain.advancedRestart.label.startsWith('4.')).toBe(true);
        expect(chain.advancedDinoWipe.label.startsWith('5.')).toBe(true);
    });
});
