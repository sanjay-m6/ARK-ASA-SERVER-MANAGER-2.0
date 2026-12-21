import { useState } from 'react';
import { ScrollText, Search, Pause, Play } from 'lucide-react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useAseServerStore } from '../stores/aseServerStore';
import { useConsoleLogs } from '../../hooks/useConsoleLogs';
import { VirtualLogRows } from '../../components/ui/VirtualLogRows';

const raw = (line: string) => line;

export default function ASELogsConsole() {
  const profile = useAseServerStore(state => state.activeServer ?? state.servers[0]);
  return <ProfileConsole key={JSON.stringify([profile?.id, profile?.installPath])}
    serverId={profile?.id} installPath={profile?.installPath} />;
}

function ProfileConsole({ serverId, installPath }: { serverId?: number; installPath?: string }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const { logs, clear } = useConsoleLogs('ase-log-line', serverId, installPath, 2000, raw, raw);
  const query = filter.toLowerCase();
  const filtered = query ? logs.filter(l => l.toLowerCase().includes(query)) : logs;

  return (
    <motion.div className="space-y-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <div className="flex items-center justify-between">
        <div><h1 className="text-2xl font-bold text-white flex items-center gap-3"><div className="p-2.5 bg-amber-500/10 rounded-xl"><ScrollText className="w-6 h-6 text-amber-400" /></div>{t('ase.logsConsole.title', 'ASE Logs Console')}</h1><p className="text-sm text-slate-400 mt-1">{t('ase.logsConsole.subtitle', 'Real-time server log streaming')}</p></div>

      </div>

      <div className="flex items-center gap-2">
        <div className="relative flex-1"><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" /><input type="text" value={filter} onChange={e => setFilter(e.target.value)} placeholder={t('ase.logsConsole.filter', 'Filter logs...')} className="w-full pl-10 pr-4 py-2.5 bg-slate-800/50 border border-white/5 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-500/30" /></div>
        <button onClick={() => setAutoScroll(!autoScroll)} className={`px-3 py-2.5 rounded-xl text-sm font-medium flex items-center gap-1.5 transition-all focus:outline-none border ${autoScroll ? 'bg-amber-500/10 text-amber-400 border-amber-500/20' : 'text-slate-400 border-white/10'}`}>{autoScroll ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}{autoScroll ? t('ase.logsConsole.autoScroll', 'Auto-scroll') : t('ase.logsConsole.paused', 'Paused')}</button>
        <button onClick={clear} className="px-3 py-2.5 text-slate-400 hover:text-white border border-white/10 rounded-xl text-sm font-medium transition-colors focus:outline-none">{t('ase.logsConsole.clear', 'Clear')}</button>
      </div>

      <VirtualLogRows rows={filtered} follow={autoScroll} onPause={() => setAutoScroll(false)}
        className="glass-panel rounded-2xl p-4 h-[600px] overflow-y-auto font-mono text-xs"
        empty={
          <div className="flex items-center justify-center h-full text-slate-600"><p>{t('ase.logsConsole.waiting', 'Waiting for log output...')}</p></div>
        }>
        {(line, i) => (
          <div key={i} className={`py-0.5 px-2 rounded ${line.toLowerCase().includes('error') ? 'text-rose-400 bg-rose-500/5' : line.toLowerCase().includes('warn') ? 'text-amber-400 bg-amber-500/5' : 'text-slate-300'}`}>{line}</div>
        )}
      </VirtualLogRows>
    </motion.div>
  );
}
