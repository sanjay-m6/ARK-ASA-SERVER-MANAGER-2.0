import { useTranslation } from 'react-i18next';
import { Activity } from 'lucide-react';
import { ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { useThemeStore } from '../../stores/themeStore';
import StatTile from '../ui/StatTile';
import type { ServerType } from '../../types';

interface PerformanceMonitorProps {
    data: any[];
    engine?: ServerType;
}

export default function PerformanceMonitor({ data, engine = 'ASA' }: PerformanceMonitorProps) {
    const { t } = useTranslation();
    const { theme } = useThemeStore();
    const isLight = theme === 'arctic-light';
    if (!data || data.length === 0) return null;

    const avgCpu = (data.reduce((sum, d) => sum + d.cpu, 0) / data.length).toFixed(1);
    const avgMemory = (data.reduce((sum, d) => sum + d.memory, 0) / data.length).toFixed(1);
    const currentPlayers = data[data.length - 1].players;

    const primaryStroke = engine === 'ASE' ? '#f59e0b' : '#38bdf8';
    const secondaryStroke = isLight ? '#525252' : '#85858b';
    const playersStroke = isLight ? '#16a34a' : '#4cc38a';
    const gridColor = isLight ? 'rgba(23, 23, 23, 0.08)' : 'rgba(237, 237, 237, 0.08)';
    const axisColor = isLight ? '#737373' : '#85858b';

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <StatTile
                    label={t('performance.cpu.label', 'Average CPU')}
                    value={`${avgCpu}%`}
                    detail={t('performance.cpu.sub', 'Last 100 samples')}
                    tone={engine === 'ASE' ? 'ase' : 'asa'}
                />
                <StatTile
                    label={t('performance.memory.label', 'Average memory')}
                    value={`${avgMemory}%`}
                    detail={t('performance.memory.sub', 'Last 100 samples')}
                    tone="neutral"
                />
                <StatTile
                    label={t('performance.players.label', 'Active players')}
                    value={currentPlayers}
                    detail={t('performance.players.sub', 'Currently online')}
                    tone="positive"
                />
            </div>

            <div className="bg-[var(--surface)] p-5 rounded-xl border border-[var(--border)]">
                <div className="flex items-center justify-between mb-4">
                    <h3 className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-2">
                        <Activity className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={1.5} />
                        <span>{t('performance.chart.title', 'Host telemetry history')}</span>
                    </h3>
                    <span className="text-xs font-mono tabular-nums text-[var(--text-muted)]">
                        {data.length} pts
                    </span>
                </div>
                <div className="h-[280px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                            <XAxis
                                dataKey="time"
                                stroke={axisColor}
                                fontSize={11}
                                tickMargin={8}
                                axisLine={false}
                                tickLine={false}
                                style={{ fontFamily: 'var(--font-mono)' }}
                            />
                            <YAxis
                                stroke={axisColor}
                                fontSize={11}
                                tickMargin={8}
                                axisLine={false}
                                tickLine={false}
                                style={{ fontFamily: 'var(--font-mono)' }}
                            />
                            <Tooltip
                                contentStyle={{
                                    backgroundColor: 'var(--surface)',
                                    border: '1px solid var(--border-hover)',
                                    borderRadius: '8px',
                                    color: 'var(--text-primary)',
                                    fontSize: '12px',
                                    fontFamily: 'var(--font-mono)',
                                    boxShadow: isLight ? '0 4px 12px rgba(0, 0, 0, 0.08)' : 'none',
                                }}
                                itemStyle={{ padding: '2px 0' }}
                                formatter={(value: any) => (typeof value === 'number' ? value.toFixed(1) : String(value))}
                            />
                            <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} iconType="plainline" />
                            <Area
                                type="monotone"
                                dataKey="cpu"
                                stroke={primaryStroke}
                                fill={primaryStroke}
                                fillOpacity={0.08}
                                name={t('performance.chart.cpu', 'CPU (%)')}
                                strokeWidth={1.75}
                                isAnimationActive={false}
                            />
                            <Line
                                type="monotone"
                                dataKey="memory"
                                stroke={secondaryStroke}
                                name={t('performance.chart.memory', 'Memory (%)')}
                                strokeWidth={1.5}
                                dot={false}
                                isAnimationActive={false}
                            />
                            <Line
                                type="monotone"
                                dataKey="players"
                                stroke={playersStroke}
                                name={t('performance.chart.players', 'Players')}
                                strokeWidth={1.5}
                                dot={false}
                                isAnimationActive={false}
                            />
                        </ComposedChart>
                    </ResponsiveContainer>
                </div>
            </div>
        </div>
    );
}
