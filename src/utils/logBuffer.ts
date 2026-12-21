/** Pending IPC lines are bounded even while rendering is throttled in a hidden tab. */
export class LogBuffer {
    private readonly lines: string[] = [];
    private head = 0;

    constructor(private readonly limit: number) {}

    get size() { return this.lines.length; }

    push(line: string) {
        if (this.size < this.limit) {
            this.lines.push(line);
        } else {
            this.lines[this.head] = line;
            this.head = (this.head + 1) % this.limit;
        }
    }

    clear() {
        this.lines.length = 0;
        this.head = 0;
    }

    drain() {
        const batch = this.lines.slice(this.head).concat(this.lines.slice(0, this.head));
        this.clear();
        return batch;
    }
}

export interface LogEvent {
    server_id: number;
    line: string;
    lines?: string[];
}

/** A history read can overlap the prefix of live events. Never deduplicate arbitrary repeated lines. */
export function mergeLogHistory<T>(
    history: T[], live: T[], limit: number, key: (line: T) => unknown = line => line
) {
    const recent = history.slice(-limit);
    let overlap = Math.min(recent.length, live.length);
    while (overlap && !live.slice(0, overlap).every((line, i) =>
        key(line) === key(recent[recent.length - overlap + i]))) overlap--;
    return recent.slice(0, recent.length - overlap).concat(live).slice(-limit);
}
