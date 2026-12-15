import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { readDirectory, readFileContent } from '../utils/tauri';
import HelpDocumentation from '../components/help/HelpDocumentation';
import {
    Search,
    FileText,
    ChevronRight,
    PanelLeftClose,
    PanelLeftOpen,
    X,
    BookOpen,
    Folder,
    Layers,
    Cpu,
    Boxes,
    Terminal,
    Bot
} from 'lucide-react';
import { cn } from '../utils/helpers';
import { PageHeader } from '../components/ui/PageHeader';

interface DocFile {
    name: string;
    path: string;
    title: string;
    category: string;
}

function formatDocTitle(filename: string): string {
    const base = filename.replace(/\.md$/i, '');
    const knownTitles: Record<string, string> = {
        'AIAssistant': 'AI Assistant',
        'AdvancedConfig': 'Advanced Configuration',
        'BackupManager': 'Backup Manager',
        'Backups': 'Backups System',
        'ClusterManager': 'Cluster Manager',
        'ConfigEditor': 'Config Editor',
        'Dashboard': 'Dashboard & Monitoring',
        'DiscordBot': 'Discord Bot Integration',
        'DiscordIntegration': 'Discord Webhooks & Bridge',
        'FileManager': 'File Manager',
        'Hardware': 'Hardware & Telemetry',
        'HardwareAllocation': 'Hardware Resource Allocation',
        'InGameAdmin': 'In-Game Admin & Cheats Guide',
        'Logs': 'System Logs Overview',
        'LogsConsole': 'Live Log Stream Console',
        'ModManager': 'Mod Manager & Workshop',
        'Mods': 'Mods Overview',
        'PluginManager': 'Plugin Manager',
        'Plugins': 'Plugins System',
        'RconConsole': 'RCON Console & Commands',
        'Scheduler': 'Automated Tasks & Scheduler',
        'ServerManager': 'Server Manager & Control',
        'Servers': 'Servers Overview',
        'Settings': 'Manager Settings',
        'TribeLogViewer': 'Tribe Log Viewer',
        'UPnPPanel': 'UPnP Port Forwarding'
    };

    if (knownTitles[base]) {
        return knownTitles[base];
    }

    return base
        .replace(/AI/g, ' AI ')
        .replace(/Rcon/g, ' RCON ')
        .replace(/UPnP/g, ' UPnP ')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/\s+/g, ' ')
        .trim();
}

function getDocCategory(filename: string): { name: string; icon: any } {
    const base = filename.replace(/\.md$/i, '');
    if (['Dashboard', 'ServerManager', 'Servers', 'ConfigEditor', 'AdvancedConfig', 'InGameAdmin'].includes(base)) {
        return { name: 'coreServices', icon: Layers };
    }
    if (['AIAssistant', 'Scheduler', 'BackupManager', 'Backups', 'PluginManager', 'Plugins'].includes(base)) {
        return { name: 'automationAi', icon: Bot };
    }
    if (['ModManager', 'Mods', 'FileManager'].includes(base)) {
        return { name: 'modsFiles', icon: Boxes };
    }
    if (['LogsConsole', 'Logs', 'RconConsole', 'Hardware', 'HardwareAllocation', 'TribeLogViewer'].includes(base)) {
        return { name: 'monitoringLogs', icon: Terminal };
    }
    return { name: 'integrationsTools', icon: Cpu };
}

export default function Wiki() {
    const { t } = useTranslation();
    const categoryLabel = (cat: string) => t(`wiki.${cat}`);
    const docTitle = (file: DocFile) => t(`wiki.docTitles.${file.name.replace(/\.md$/i, '')}`, file.title);
    const [files, setFiles] = useState<DocFile[]>([]);
    const [selectedFile, setSelectedFile] = useState<DocFile | null>(null);
    const [content, setContent] = useState<string>('');
    const [searchQuery, setSearchQuery] = useState('');
    const [isLoading, setIsLoading] = useState(true);
    const [isSidebarOpen, setIsSidebarOpen] = useState(true);
    const [selectedCategory, setSelectedCategory] = useState<string | null>(null);

    useEffect(() => {
        const loadDocFiles = async () => {
            try {
                const docPath = 'documentation/frontend';
                const entries = await readDirectory(docPath);

                const docFiles: DocFile[] = entries
                    .filter(e => e.name.endsWith('.md'))
                    .map(e => {
                        const cat = getDocCategory(e.name);
                        return {
                            name: e.name,
                            path: `${docPath}/${e.name}`,
                            title: formatDocTitle(e.name),
                            category: cat.name
                        };
                    })
                    .sort((a, b) => a.title.localeCompare(b.title));

                setFiles(docFiles);

                if (docFiles.length > 0 && !selectedFile) {
                    handleSelectFile(docFiles[0]);
                }
            } catch (err) {
                console.error('Failed to load documentation files:', err);
            } finally {
                setIsLoading(false);
            }
        };

        loadDocFiles();
    }, []);

    const handleSelectFile = async (file: DocFile) => {
        setSelectedFile(file);
        try {
            const rawContent = await readFileContent(file.path);
            setContent(rawContent);
            if (window.innerWidth < 1024) {
                setIsSidebarOpen(false);
            }
        } catch (err) {
            console.error('Failed to read file content:', err);
            setContent(`# ${t('wiki.errorTitle', 'Error')}\n${t('wiki.loadContentFailed', 'Failed to load documentation content.')}`);
        }
    };

    const filteredFiles = useMemo(() => {
        return files.filter(f => {
            const matchesSearch = searchQuery.trim() === '' ||
                f.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                docTitle(f).toLowerCase().includes(searchQuery.toLowerCase()) ||
                categoryLabel(f.category).toLowerCase().includes(searchQuery.toLowerCase()) ||
                f.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                f.category.toLowerCase().includes(searchQuery.toLowerCase());

            const matchesCategory = selectedCategory === null || f.category === selectedCategory;
            return matchesSearch && matchesCategory;
        });
    }, [files, searchQuery, selectedCategory, t]);

    const categorizedFiles = useMemo(() => {
        const groups: Record<string, DocFile[]> = {};
        filteredFiles.forEach(file => {
            if (!groups[file.category]) {
                groups[file.category] = [];
            }
            groups[file.category].push(file);
        });
        return groups;
    }, [filteredFiles]);

    const categories = useMemo(() => {
        const set = new Set(files.map(f => f.category));
        return Array.from(set);
    }, [files]);

    return (
        <div className="flex flex-col h-[calc(100vh-115px)] gap-5">
            <PageHeader
                title={t('wiki.title', 'Knowledge base')}
                subtitle={t('wiki.subtitle', 'Technical guides and operational reference for ARK Server Manager.')}
                icon={BookOpen}
                engine="ASA"
                meta={
                    <span className="px-2 py-0.5 rounded-full text-xs font-mono tabular-nums bg-sky-500/15 text-sky-400 border border-sky-500/30">
                        {files.length} {t('wiki.guides', 'guides')}
                    </span>
                }
                actions={
                    <button
                        type="button"
                        onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                        className="flex items-center gap-2 px-3.5 h-9 rounded-lg bg-[var(--surface)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer"
                        title={isSidebarOpen ? t('wiki.collapseSidebar', 'Collapse sidebar') : t('wiki.expandSidebar', 'Expand sidebar')}
                    >
                        {isSidebarOpen ? <PanelLeftClose className="w-4 h-4 text-sky-400" strokeWidth={1.5} /> : <PanelLeftOpen className="w-4 h-4 text-sky-400" strokeWidth={1.5} />}
                        <span className="hidden sm:inline">{isSidebarOpen ? t('wiki.hideIndex', 'Hide index') : t('wiki.showIndex', 'Show index')}</span>
                    </button>
                }
            />

            {/* Main Area: Sidebar + Doc Viewer */}
            <div className="flex-1 flex gap-5 overflow-hidden">
                {/* Sidebar - Article Index */}
                <div className={cn(
                    'flex flex-col gap-3 transition-all duration-200 flex-shrink-0',
                    isSidebarOpen ? 'w-80' : 'w-0 opacity-0 pointer-events-none overflow-hidden'
                )}>
                    <div className="space-y-2">
                        <div className="relative group">
                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)] group-focus-within:text-sky-400 transition-colors" strokeWidth={1.5} />
                            <input
                                type="text"
                                placeholder={t('wiki.searchPlaceholder', 'Search all guides...')}
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-lg h-9 pl-10 pr-9 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-sky-500/60 transition-colors"
                            />
                            {searchQuery && (
                                <button
                                    type="button"
                                    onClick={() => setSearchQuery('')}
                                    title={t('wiki.clearSearch', 'Clear search')}
                                    aria-label={t('wiki.clearSearch', 'Clear search')}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                >
                                    <X className="w-3.5 h-3.5" strokeWidth={1.5} />
                                </button>
                            )}
                        </div>

                        {/* Category Filter Pills */}
                        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide py-0.5">
                            <button
                                type="button"
                                onClick={() => setSelectedCategory(null)}
                                className={cn(
                                    'px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer tabular-nums',
                                    selectedCategory === null
                                        ? 'bg-sky-500/15 text-sky-400 border border-sky-500/35'
                                        : 'bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)]'
                                )}
                            >
                                {t('wiki.all', 'All')} ({files.length})
                            </button>
                            {categories.map(cat => (
                                <button
                                    type="button"
                                    key={cat}
                                    onClick={() => setSelectedCategory(selectedCategory === cat ? null : cat)}
                                    className={cn(
                                        'px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer',
                                        selectedCategory === cat
                                            ? 'bg-sky-500/15 text-sky-400 border border-sky-500/35'
                                            : 'bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)]'
                                    )}
                                >
                                    {categoryLabel(cat).split(' ')[0]}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Article List Grouped by Category */}
                    <div className="flex-1 overflow-y-auto bg-[var(--surface)] border border-[var(--border)] rounded-xl p-2.5 space-y-4 custom-scrollbar">
                        {isLoading ? (
                            <div className="flex flex-col gap-2 p-2">
                                {[1, 2, 3, 4, 5].map(i => (
                                    <div key={i} className="h-9 bg-[var(--bg-deep)] rounded-lg" />
                                ))}
                            </div>
                        ) : Object.keys(categorizedFiles).length > 0 ? (
                            Object.entries(categorizedFiles).map(([catName, catFiles]) => (
                                <div key={catName} className="space-y-1">
                                    <div className="px-3 py-1 flex items-center justify-between text-[11px] font-medium text-[var(--text-muted)]">
                                        <span>{categoryLabel(catName)}</span>
                                        <span className="font-mono tabular-nums">{catFiles.length}</span>
                                    </div>

                                    <div className="space-y-0.5">
                                        {catFiles.map((file) => {
                                            const isSelected = selectedFile?.path === file.path;
                                            return (
                                                <button
                                                    type="button"
                                                    key={file.path}
                                                    onClick={() => handleSelectFile(file)}
                                                    className={cn(
                                                        'w-full flex items-center justify-between px-3 py-2 rounded-lg text-left transition-colors group cursor-pointer border',
                                                        isSelected
                                                            ? 'bg-sky-500/15 text-[var(--text-primary)] border-sky-500/30'
                                                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border-transparent'
                                                    )}
                                                >
                                                    <div className="flex items-center gap-2 min-w-0">
                                                        <FileText className={cn(
                                                            'w-3.5 h-3.5 flex-shrink-0 transition-colors',
                                                            isSelected ? 'text-sky-400' : 'text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]'
                                                        )} strokeWidth={1.5} />
                                                        <span className="text-xs font-medium truncate">{docTitle(file)}</span>
                                                    </div>
                                                    {isSelected && (
                                                        <ChevronRight className="w-3.5 h-3.5 text-sky-400 flex-shrink-0 ml-2" strokeWidth={1.5} />
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            ))
                        ) : (
                            <div className="p-8 text-center">
                                <Folder className="w-7 h-7 text-[var(--text-muted)] mx-auto mb-2" strokeWidth={1.5} />
                                <p className="text-xs text-[var(--text-primary)] font-medium">{t('wiki.noGuides', 'No matching guides found')}</p>
                                <p className="text-xs text-[var(--text-muted)] mt-1">{t('wiki.noGuidesDesc', 'Try resetting your search query or filters.')}</p>
                            </div>
                        )}
                    </div>
                </div>

                {/* Main Article Content Viewer */}
                <div className="flex-1 flex flex-col min-w-0 h-full relative">
                    {selectedFile ? (
                        <HelpDocumentation
                            content={content}
                            title={docTitle(selectedFile)}
                            category={categoryLabel(selectedFile.category)}
                            className="h-full"
                        />
                    ) : (
                        <div className="flex-1 flex flex-col items-center justify-center text-center bg-[var(--surface)] rounded-xl border border-[var(--border)] border-dashed p-8">
                            <div className="p-4 rounded-xl bg-[var(--bg-deep)] border border-[var(--border)] text-sky-400 mb-3">
                                <BookOpen className="w-8 h-8" strokeWidth={1.5} />
                            </div>
                            <h3 className="text-base font-semibold text-[var(--text-primary)]">{t('wiki.selectGuide', 'Select a guide')}</h3>
                            <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-md">{t('wiki.selectGuideDesc', 'Choose a topic from the sidebar index to view guides, setup steps, and troubleshooting.')}</p>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
