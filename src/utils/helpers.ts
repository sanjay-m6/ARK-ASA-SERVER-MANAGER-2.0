import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs));
}

export function formatBytes(bytes: number, decimals = 2): string {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

export function formatDuration(seconds: number): string {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);

    const parts = [];
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);

    return parts.join(' ');
}

export function generateAutoServerName(existingServers: { name?: string; installPath?: string }[]): string {
    let i = 1;
    while (true) {
        const candidate = `server${i}`;
        const candidateAlt = `server_${i}`;
        const candidateSpace = `server ${i}`;
        const exists = existingServers.some(s => {
            const nameLower = (s.name || '').toLowerCase();
            const pathLower = (s.installPath || '').toLowerCase();
            return nameLower === candidate ||
                   nameLower === candidateAlt ||
                   nameLower === candidateSpace ||
                   pathLower.endsWith(`\\${candidate}`) ||
                   pathLower.endsWith(`/${candidate}`) ||
                   pathLower.endsWith(`\\${candidateAlt}`) ||
                   pathLower.endsWith(`/${candidateAlt}`);
        });
        if (!exists) {
            return candidate;
        }
        i++;
    }
}

export function normalizePath(path: string): string {
    if (!path) return '';
    return path
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/\/\?\/unc\//i, '//')
        .replace(/^\/\/\?\//, '')
        .replace(/\/+$/, '')
        .toLowerCase();
}

export function isUpdateInProgressError(error: unknown): boolean {
    const msg = String(error ?? '').toLowerCase();
    return msg.includes('already in progress');
}

export function formatInstallStage(stage?: string): string {
    switch ((stage || '').toLowerCase()) {
        case 'stopping':
            return 'Stopping Server';
        case 'backing_up':
            return 'Creating Backup';
        case 'preparing':
            return 'Preparing';
        case 'queued':
            return 'Queued';
        case 'bootstrapping':
            return 'Initializing SteamCMD';
        case 'connecting':
            return 'Connecting';
        case 'downloading':
            return 'Downloading';
        case 'verifying':
            return 'Verifying Files';
        case 'finishing':
            return 'Finishing';
        case 'complete':
            return 'Complete';
        case 'error':
            return 'Error';
        default:
            return stage || 'Preparing';
    }
}

const WINDOWS_RESERVED_NAMES = new Set([
    'CON', 'PRN', 'AUX', 'NUL',
    'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
    'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

/** Splits a full installation directory path into base directory and leaf folder name. */
export function splitInstallPath(fullPath: string): { baseDir: string; folderName: string } {
    if (!fullPath) return { baseDir: '', folderName: '' };
    const trimmed = fullPath.trim();
    const isDriveRoot = /^[A-Za-z]:[\\/]*$/.test(trimmed);
    if (trimmed === '/' || isDriveRoot) {
        return { baseDir: trimmed, folderName: '' };
    }
    const stripped = trimmed.replace(/[\\/]+$/, '');
    const lastSep = Math.max(stripped.lastIndexOf('\\'), stripped.lastIndexOf('/'));
    if (lastSep === -1) {
        return { baseDir: '', folderName: stripped };
    }
    const rawBase = stripped.slice(0, lastSep);
    const folderName = stripped.slice(lastSep + 1);
    const sep = stripped[lastSep];
    if (rawBase === '') {
        return { baseDir: '/', folderName };
    }
    if (/^[A-Za-z]:$/.test(rawBase)) {
        return { baseDir: `${rawBase}${sep}`, folderName };
    }
    return { baseDir: rawBase, folderName };
}

/** Joins a base directory and leaf folder name using the base directory's separator convention. */
export function joinFolderPath(baseDir: string, folderName: string): string {
    const cleanBase = baseDir.trim();
    const cleanFolder = folderName.trim().replace(/^[\\/]+/, '');
    if (!cleanBase) return cleanFolder;
    if (!cleanFolder) return cleanBase;
    const sep = cleanBase.includes('/') && !cleanBase.includes('\\') ? '/' : '\\';
    const trimmedBase = /^[A-Za-z]:[\\/]$/.test(cleanBase) || cleanBase === '/'
        ? cleanBase
        : cleanBase.replace(/[\\/]+$/, '');
    return trimmedBase.endsWith(sep) || trimmedBase.endsWith('/') || trimmedBase.endsWith('\\')
        ? `${trimmedBase}${cleanFolder}`
        : `${trimmedBase}${sep}${cleanFolder}`;
}

/** Sanitizes default folder name derived from a server profile name. */
export function deriveDefaultFolderName(profileName: string): string {
    const cleaned = (profileName || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+|_+$/g, '');
    return cleaned || 'server1';
}

/** Strips disallowed filesystem characters while typing a folder name. */
export function sanitizeFolderNameInput(raw: string): string {
    let out = '';
    for (const ch of raw || '') {
        if (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch)) continue;
        out += ch;
    }
    return out;
}

/** Validates a standalone server folder name (returns error string or null if valid). */
export function validateFolderName(name: string): string | null {
    if (!name || !name.trim()) {
        return 'Folder name cannot be empty.';
    }
    if (name === '.' || name === '..') {
        return "Folder name cannot be '.' or '..'.";
    }
    if (name.endsWith('.') || name.endsWith(' ')) {
        return 'Folder name cannot end with a period or space.';
    }
    for (const ch of name) {
        if (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch)) {
            return 'Folder name contains invalid characters (< > : " / \\ | ? *).';
        }
    }
    const stem = name.split('.')[0].toUpperCase();
    if (WINDOWS_RESERVED_NAMES.has(stem)) {
        return `'${name}' is a reserved Windows folder name.`;
    }
    return null;
}

function normalizePathPreserveCase(path: string): string {
    if (!path) return '';
    return path
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/\/\?\/unc\//i, '//')
        .replace(/^\/\/\?\//, '')
        .replace(/^([a-z]):/i, (_, d: string) => `${d.toUpperCase()}:`)
        .replace(/\/+$/, '');
}

/** Exact equality check (treats separators identically while preserving folder casing). */
export function arePathsIdentical(a: string, b: string): boolean {
    const na = normalizePathPreserveCase(a);
    const nb = normalizePathPreserveCase(b);
    return na !== '' && na === nb;
}

/** True when paths differ only in capitalization (Windows NTFS two-step rename case). */
export function isCaseOnlyPathChange(a: string, b: string): boolean {
    const na = normalizePathPreserveCase(a);
    const nb = normalizePathPreserveCase(b);
    return na !== '' && nb !== '' && na !== nb && na.toLowerCase() === nb.toLowerCase();
}

/** Checks if two paths share the same drive letter / volume for instant rename vs cross-drive copy. */
export function isSameDriveOrVolume(a: string, b: string): boolean {
    const na = normalizePathPreserveCase(a);
    const nb = normalizePathPreserveCase(b);
    const driveA = na.match(/^([A-Z]:)/);
    const driveB = nb.match(/^([A-Z]:)/);
    if (driveA && driveB) {
        return driveA[1] === driveB[1];
    }
    return !driveA && !driveB;
}
