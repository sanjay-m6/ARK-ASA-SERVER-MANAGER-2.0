import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LogBuffer, mergeLogHistory, type LogEvent } from '../utils/logBuffer';
import { getServerLogs } from '../utils/tauri';
import { useTauriEvent } from './useTauriEvent';

/** Mount once per selected profile. Changing the key also isolates pending command responses. */
export function useConsoleLogs<T>(
    eventName: 'ase-log-line' | 'server_log',
    serverId: number | undefined,
    installPath: string | undefined,
    limit: number,
    parse: (line: string) => T,
    key: (line: T) => string,
) {
    const [logs, setLogs] = useState<T[]>([]);
    const pending = useMemo(() => new LogBuffer(limit), [limit]);
    const generation = useRef(0);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const clear = useCallback(() => {
        generation.current++;
        pending.clear();
        setLogs([]);
    }, [pending]);
    const append = useCallback((entries: T[]) => {
        setLogs(prev => prev.concat(entries).slice(-limit));
    }, [limit]);

    useTauriEvent<LogEvent>(eventName, event => {
        if (event.server_id !== serverId) return;
        if (eventName === 'ase-log-line' && !event.lines && event.line === '__CLEAR_LOGS_SIGNAL__') {
            clear();
            return;
        }
        for (const line of event.lines ?? [event.line]) pending.push(line);
        if (timer.current === undefined) {
            timer.current = setTimeout(() => {
                timer.current = undefined;
                if (pending.size) append(pending.drain().map(parse));
            }, 50);
        }
    }, serverId !== undefined);

    useEffect(() => {
        const request = ++generation.current;
        if (serverId !== undefined && installPath) {
            getServerLogs(serverId, installPath)
                .then((history: LogEvent[]) => {
                    if (generation.current !== request) return;
                    const entries = history.slice(-limit).map(entry => parse(entry.line));
                    const queued = pending.drain().map(parse);
                    setLogs(prev => mergeLogHistory(entries, prev.concat(queued), limit, key));
                })
                .catch(() => {
                    if (generation.current === request) append([parse('[Manager] Failed to read log history')]);
                });
        }
        return () => {
            generation.current++;
            clearTimeout(timer.current);
            timer.current = undefined;
            pending.clear();
        };
    }, [eventName, serverId, installPath, parse, key, append, limit, pending]);

    return { logs, clear, append };
}
