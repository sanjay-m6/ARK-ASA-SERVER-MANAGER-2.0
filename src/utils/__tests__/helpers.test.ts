import { describe, it, expect } from 'vitest';
import {
    cn,
    formatBytes,
    formatDuration,
    formatInstallStage,
    generateAutoServerName,
    isUpdateInProgressError,
    normalizePath,
    splitInstallPath,
    joinFolderPath,
    deriveDefaultFolderName,
    validateFolderName,
    arePathsIdentical,
    isCaseOnlyPathChange,
    isSameDriveOrVolume,
} from '../helpers';

describe('helpers utility functions', () => {
    describe('cn (classNames merger)', () => {
        it('should merge class names cleanly', () => {
            expect(cn('px-2 py-1', 'bg-blue-500')).toBe('px-2 py-1 bg-blue-500');
        });

        it('should resolve tailwind class conflicts correctly', () => {
            expect(cn('p-4', 'p-2')).toBe('p-2');
            expect(cn('text-red-500', 'text-blue-500')).toBe('text-blue-500');
        });

        it('should handle conditional falsy values', () => {
            expect(cn('base', false && 'hidden', null, undefined, 'active')).toBe('base active');
        });
    });

    describe('formatBytes', () => {
        it('should return "0 Bytes" for zero', () => {
            expect(formatBytes(0)).toBe('0 Bytes');
        });

        it('should format kilobytes, megabytes, and gigabytes', () => {
            expect(formatBytes(1024)).toBe('1 KB');
            expect(formatBytes(1024 * 1024)).toBe('1 MB');
            expect(formatBytes(1024 * 1024 * 1024)).toBe('1 GB');
            expect(formatBytes(1536, 1)).toBe('1.5 KB');
        });
    });

    describe('formatDuration', () => {
        it('should format seconds only', () => {
            expect(formatDuration(45)).toBe('45s');
            expect(formatDuration(0)).toBe('0s');
        });

        it('should format minutes and seconds', () => {
            expect(formatDuration(125)).toBe('2m 5s');
        });

        it('should format hours, minutes, and seconds', () => {
            expect(formatDuration(3665)).toBe('1h 1m 5s');
        });
    });

    describe('generateAutoServerName', () => {
        it('should generate "server1" when no servers exist', () => {
            expect(generateAutoServerName([])).toBe('server1');
        });

        it('should increment when "server1" already exists', () => {
            const existing = [{ name: 'server1' }];
            expect(generateAutoServerName(existing)).toBe('server2');
        });

        it('should detect case-insensitive and spaced variations', () => {
            const existing = [
                { name: 'Server 1' },
                { name: 'server_2' },
            ];
            expect(generateAutoServerName(existing)).toBe('server3');
        });
    });

    describe('normalizePath', () => {
        it('strips Windows verbatim prefixes, whitespace, mixed slashes, and multiple trailing slashes', () => {
            expect(normalizePath('  \\\\?\\E:\\Steam\\ASA\\Servers\\server1\\\\  ')).toBe('e:/steam/asa/servers/server1');
            expect(normalizePath('E:/Steam/ASA/Servers/server1/')).toBe('e:/steam/asa/servers/server1');
            expect(normalizePath('\\\\?\\UNC\\nas\\ark\\server1\\')).toBe('//nas/ark/server1');
            expect(normalizePath('')).toBe('');
        });
    });

    describe('isUpdateInProgressError & formatInstallStage', () => {
        it('detects concurrent update errors accurately', () => {
            expect(isUpdateInProgressError('Update already in progress for server 1.')).toBe(true);
            expect(isUpdateInProgressError(new Error('SteamCMD exited with code: 8'))).toBe(false);
        });

        it('formats pre-SteamCMD and SteamCMD stages cleanly', () => {
            expect(formatInstallStage('stopping')).toBe('Stopping Server');
            expect(formatInstallStage('backing_up')).toBe('Creating Backup');
            expect(formatInstallStage('queued')).toBe('Queued');
            expect(formatInstallStage('bootstrapping')).toBe('Initializing SteamCMD');
        });
    });

    describe('folder path helpers', () => {
        it('splits Windows and POSIX paths into baseDir and folderName', () => {
            expect(splitInstallPath('E:\\Steam\\ASA\\Servers\\server1')).toEqual({
                baseDir: 'E:\\Steam\\ASA\\Servers',
                folderName: 'server1',
            });
            expect(splitInstallPath('/opt/ark/servers/island/')).toEqual({
                baseDir: '/opt/ark/servers',
                folderName: 'island',
            });
            expect(splitInstallPath('E:\\server1')).toEqual({
                baseDir: 'E:\\',
                folderName: 'server1',
            });
        });

        it('joins base directory and folder name preserving separator style', () => {
            expect(joinFolderPath('E:\\Steam\\ASA\\Servers', 'TheIsland')).toBe('E:\\Steam\\ASA\\Servers\\TheIsland');
            expect(joinFolderPath('/opt/ark/servers/', 'TheIsland')).toBe('/opt/ark/servers/TheIsland');
            expect(deriveDefaultFolderName('My Island Server!')).toBe('My_Island_Server');
        });

        it('validates folder names against Windows & filesystem rules', () => {
            expect(validateFolderName('TheIsland_01')).toBeNull();
            expect(validateFolderName('')).not.toBeNull();
            expect(validateFolderName('..')).not.toBeNull();
            expect(validateFolderName('server1.')).not.toBeNull();
            expect(validateFolderName('bad:name')).not.toBeNull();
            expect(validateFolderName('CON')).not.toBeNull();
            expect(validateFolderName('nul.txt')).not.toBeNull();
        });

        it('distinguishes identical, case-only rename, and cross-drive paths', () => {
            expect(arePathsIdentical('E:\\Servers\\server1', 'E:/Servers/server1/')).toBe(true);
            expect(arePathsIdentical('E:\\Servers\\server1', 'E:\\Servers\\Server1')).toBe(false);
            expect(isCaseOnlyPathChange('E:\\Servers\\server1', 'E:\\Servers\\Server1')).toBe(true);
            expect(isSameDriveOrVolume('E:\\Servers\\server1', 'e:\\ASA\\TheIsland')).toBe(true);
            expect(isSameDriveOrVolume('E:\\Servers\\server1', 'D:\\ASA\\TheIsland')).toBe(false);
        });
    });
});
