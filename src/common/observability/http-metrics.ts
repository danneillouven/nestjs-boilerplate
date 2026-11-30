import { monitorEventLoopDelay } from 'node:perf_hooks';
const buckets = [0.005, 0.025, 0.1, 0.5, 1, 5, 15];
type Series = { count: number; sum: number; buckets: number[] };
export class HttpMetrics {
    private readonly series = new Map<string, Series>();
    private readonly loop = monitorEventLoopDelay({ resolution: 20 });
    constructor() {
        this.loop.enable();
    }
    close() {
        this.loop.disable();
    }
    onModuleDestroy() {
        this.close();
    }
    record(method: string, route: string, status: number, seconds: number) {
        method = [
            'GET',
            'POST',
            'PUT',
            'PATCH',
            'DELETE',
            'OPTIONS',
            'HEAD',
        ].includes(method)
            ? method
            : 'OTHER';
        const key = JSON.stringify({ method, route, status: String(status) });
        const row = this.series.get(key) ?? {
            count: 0,
            sum: 0,
            buckets: buckets.map(() => 0),
        };
        row.count++;
        row.sum += seconds;
        buckets.forEach((limit, i) => {
            if (seconds <= limit) row.buckets[i]!++;
        });
        this.series.set(key, row);
    }
    render() {
        const lines = [
            '# TYPE http_requests_total counter',
            '# TYPE http_request_duration_seconds histogram',
        ];
        for (const [key, row] of this.series) {
            const labels = Object.entries(
                JSON.parse(key) as Record<string, string>,
            )
                .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
                .join(',');
            lines.push(`http_requests_total{${labels}} ${row.count}`);
            buckets.forEach((limit, i) =>
                lines.push(
                    `http_request_duration_seconds_bucket{${labels},le="${limit}"} ${row.buckets[i]}`,
                ),
            );
            lines.push(
                `http_request_duration_seconds_bucket{${labels},le="+Inf"} ${row.count}`,
                `http_request_duration_seconds_count{${labels}} ${row.count}`,
                `http_request_duration_seconds_sum{${labels}} ${row.sum}`,
            );
        }
        const cpu = process.cpuUsage();
        lines.push(
            '# TYPE process_resident_memory_bytes gauge',
            `process_resident_memory_bytes ${process.memoryUsage().rss}`,
            '# TYPE process_uptime_seconds gauge',
            `process_uptime_seconds ${process.uptime()}`,
            '# TYPE process_cpu_seconds_total counter',
            `process_cpu_seconds_total ${(cpu.user + cpu.system) / 1e6}`,
            '# TYPE node_event_loop_delay_seconds gauge',
            `node_event_loop_delay_seconds ${Number.isFinite(this.loop.mean) ? this.loop.mean / 1e9 : 0}`,
        );
        return lines.join('\n') + '\n';
    }
}
export type DependencyChecks = Record<
    string,
    (() => Promise<unknown>) | undefined
>;
export async function checkReadiness(checks: DependencyChecks) {
    const entries = await Promise.all(
        Object.entries(checks).map(async ([key, check]) => {
            if (!check) return [key, 'disabled'] as const;
            let timer: ReturnType<typeof setTimeout> | undefined;
            try {
                await Promise.race([
                    check(),
                    new Promise((_, reject) => {
                        timer = setTimeout(
                            () => reject(new Error('Dependency timeout')),
                            2000,
                        );
                    }),
                ]);
                return [key, 'up'] as const;
            } catch {
                return [key, 'down'] as const;
            } finally {
                if (timer) clearTimeout(timer);
            }
        }),
    );
    const dependencies = Object.fromEntries(entries);
    return {
        ready: !entries.some(([, value]) => value === 'down'),
        dependencies,
    };
}

export function availabilityMetrics(dependencies: Record<string, string>) {
    return (
        '# TYPE dependency_available gauge\n' +
        Object.entries(dependencies)
            .map(
                ([name, state]) =>
                    `dependency_available{dependency=${JSON.stringify(name)},state=${JSON.stringify(state)}} ${state === 'up' ? 1 : 0}\n`,
            )
            .join('')
    );
}
