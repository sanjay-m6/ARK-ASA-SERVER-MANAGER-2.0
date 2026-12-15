import { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { 
  Filter, Plus, Trash2, Edit2, Check, X, 
  Layers, Footprints, Gamepad2, Building2, Wrench, SlidersHorizontal,
  Share2, Upload, Copy
} from 'lucide-react';
import { useModOrganizationStore } from '../../stores/modOrganizationStore';
import { ModCategory } from '../../types/mod-organization';
import { toast } from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../ui/ConfirmDialog';

const PRESET_COLORS = [
  '#0284c7', // Sky Blue
  '#10b981', // Emerald
  '#8b5cf6', // Purple
  '#ec4899', // Pink
  '#f59e0b', // Amber
  '#ef4444', // Red
  '#06b6d4', // Cyan
  '#6366f1', // Indigo
];

const renderCategoryIcon = (iconName?: string, className = 'w-4 h-4') => {
  switch (iconName) {
    case 'Footprints':
      return <Footprints className={className} />;
    case 'Gamepad2':
      return <Gamepad2 className={className} />;
    case 'Building2':
      return <Building2 className={className} />;
    case 'Wrench':
      return <Wrench className={className} />;
    case 'Layers':
    default:
      return <Layers className={className} />;
  }
};

interface ModOrganizationBarProps {
  modCountMap?: Record<string, number>; // categoryId -> count
  className?: string;
}

export default function ModOrganizationBar({ modCountMap = {}, className = '' }: ModOrganizationBarProps) {
  const { t } = useTranslation();
  const { 
    categories, activeCategoryId, setActiveCategoryId, 
    addCategory, updateCategory, deleteCategory,
    importCategoriesJson, modCategoriesMap
  } = useModOrganizationStore();

  const [showManageModal, setShowManageModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');
  const [copiedModIds, setCopiedModIds] = useState(false);
  const [confirmDeleteCat, setConfirmDeleteCat] = useState<{ id: string; name: string } | null>(null);

  // Compute Mod IDs string for active category or all custom categories
  const activeCatName = categories.find(c => c.id === activeCategoryId)?.name || t('modOrganization.allMods', 'All Mods');
  const modIdsString = useMemo(() => {
    const map = modCategoriesMap || {};
    let ids: string[] = [];

    if (activeCategoryId && activeCategoryId !== 'all') {
      ids = Object.entries(map)
        .filter(([, catIds]) => Array.isArray(catIds) && catIds.includes(activeCategoryId))
        .map(([modId]) => String(modId));
    } else {
      const allSet = new Set<string>();
      Object.keys(map).forEach(id => {
        if (map[id] && map[id].length > 0) allSet.add(String(id));
      });
      ids = Array.from(allSet);
    }

    return ids.join(',');
  }, [modCategoriesMap, activeCategoryId]);

  const handleCopyModIds = () => {
    if (!modIdsString) {
      toast.error(t('modOrganization.noModsInCategory', 'No mods in this category yet.'));
      return;
    }
    navigator.clipboard.writeText(modIdsString).then(() => {
      setCopiedModIds(true);
      toast.success(t('modOrganization.idsCopied', 'Mod IDs copied to clipboard'));
      setTimeout(() => setCopiedModIds(false), 2500);
    }).catch(() => {
      toast.error(t('modOrganization.clipboardDenied', 'Clipboard access denied.'));
    });
  };

  const [editingCategory, setEditingCategory] = useState<ModCategory | null>(null);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState('#0284c7');
  const [newCatDesc, setNewCatDesc] = useState('');

  const handleCreateCategory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;

    if (editingCategory) {
      updateCategory(editingCategory.id, {
        name: newCatName.trim(),
        color: newCatColor,
        description: newCatDesc.trim() || undefined,
      });
      toast.success(t('modOrganization.categoryUpdated', { name: newCatName, defaultValue: `Category "${newCatName}" updated` }));
      setEditingCategory(null);
    } else {
      const created = addCategory({
        name: newCatName.trim(),
        color: newCatColor,
        description: newCatDesc.trim() || undefined,
      });
      toast.success(t('modOrganization.categoryCreated', { name: created.name, defaultValue: `Category "${created.name}" created` }));
    }

    setNewCatName('');
    setNewCatDesc('');
    setNewCatColor('#0284c7');
  };

  const handleStartEdit = (cat: ModCategory) => {
    setEditingCategory(cat);
    setNewCatName(cat.name);
    setNewCatColor(cat.color);
    setNewCatDesc(cat.description || '');
  };

  const handleDelete = (id: string, name: string) => {
    setConfirmDeleteCat({ id, name });
  };

  const confirmDeleteCategory = () => {
    if (!confirmDeleteCat) return;
    deleteCategory(confirmDeleteCat.id);
    toast.success(t('modOrganization.categoryDeleted', { name: confirmDeleteCat.name, defaultValue: `Category "${confirmDeleteCat.name}" deleted.` }));
    setConfirmDeleteCat(null);
  };

  const handleImportSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!importJsonText.trim()) return;

    try {
      const res = importCategoriesJson(importJsonText.trim());
      toast.success(t('modOrganization.imported', { added: res.addedCategoriesCount, mapped: res.mappedModsCount, defaultValue: `Imported ${res.addedCategoriesCount} new categories and updated ${res.mappedModsCount} mod mappings` }));
      setImportJsonText('');
      setShowImportModal(false);
    } catch (err: any) {
      toast.error(err.message || t('modOrganization.invalidJson', 'Invalid JSON format. Check format and retry.'));
    }
  };

  return (
    <div className={`w-full ${className}`}>
      {/* Category Bar Container */}
      <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* Left: Header Label & Category Badges */}
        <div className="flex flex-wrap items-center gap-2 overflow-x-auto scrollbar-none py-0.5">
          <div className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] border-r border-[var(--border)] mr-1">
            <Filter className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
            <span>{t('modOrganization.categories', 'Categories')}</span>
          </div>

          {categories.map((cat) => {
            const isActive = activeCategoryId === cat.id;
            const count = modCountMap[cat.id] ?? 0;

            return (
              <button
                key={cat.id}
                onClick={() => setActiveCategoryId(cat.id)}
                className={`group relative flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-[var(--surface-active)] text-[var(--text-primary)]'
                    : 'bg-[var(--bg-primary)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border-[var(--border)]'
                }`}
                style={{
                  borderColor: isActive ? cat.color : undefined,
                }}
              >
                <span 
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: cat.color }}
                />
                <span className="flex items-center gap-1.5">
                  {renderCategoryIcon(cat.icon, 'w-3.5 h-3.5 opacity-80')}
                  <span>{cat.name}</span>
                </span>

                {count > 0 && (
                  <span 
                    className={`ml-1 px-1.5 py-0.5 rounded-full font-mono text-[11px] tabular-nums ${
                      isActive ? 'bg-sky-500/15 text-sky-400 font-semibold' : 'bg-[var(--surface-hover)] text-[var(--text-muted)]'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Right: Manage, Share & Import Action Group */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setShowShareModal(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--bg-primary)] hover:bg-[var(--surface-hover)] text-sky-400 border border-[var(--border)] hover:border-sky-500/40 rounded-lg transition-colors text-xs font-medium cursor-pointer"
            title={t('modOrganization.copyIdsTooltip', 'Copy Comma-Separated Mod IDs for active category')}
          >
            <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>{t('modOrganization.copyIds', 'Copy Mod IDs')}</span>
          </button>

          <button
            onClick={() => setShowImportModal(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--bg-primary)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-lg transition-colors text-xs font-medium cursor-pointer"
            title={t('modOrganization.importTooltip', 'Import Categories setup from JSON / Share Code')}
          >
            <Upload className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
            <span>{t('modOrganization.import', 'Import')}</span>
          </button>

          <button
            onClick={() => setShowManageModal(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-[var(--bg-primary)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] rounded-lg transition-colors text-xs font-medium cursor-pointer"
            title={t('modOrganization.manageTooltip', 'Manage Custom Mod Categories')}
          >
            <Layers className="w-3.5 h-3.5 text-sky-400" strokeWidth={1.5} />
            <span>{t('common.manage', 'Manage')}</span>
          </button>
        </div>
      </div>

      {/* Category Management Modal */}
      {showManageModal && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6 bg-black/75 overflow-y-auto">
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden shadow-2xl my-auto">
            {/* Modal Header */}
            <div className="p-5 border-b border-[var(--border)] flex items-center justify-between bg-[var(--bg-deep)] shrink-0">
              <div>
                <h2 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                  {t('modOrganization.modalTitle', 'Mod Categories & Organization')}
                </h2>
                <p className="text-[var(--text-secondary)] text-xs mt-0.5">
                  {t('modOrganization.modalSubtitle', 'Create custom mod folders and categorize your mods')}
                </p>
              </div>
              <button
                onClick={() => {
                  setShowManageModal(false);
                  setEditingCategory(null);
                }}
                aria-label={t('common.close', 'Close')}
                className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" strokeWidth={1.5} />
              </button>
            </div>

            {/* Modal Content - 2 Column Side-by-Side Layout */}
            <div className="p-6 overflow-y-auto custom-scrollbar flex-1">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
                {/* Left Side: Create / Edit Category Form (5 Columns) */}
                <div className="md:col-span-5 space-y-4">
                  <form onSubmit={handleCreateCategory} className="bg-[var(--bg-primary)] rounded-xl p-5 border border-[var(--border)] space-y-4">
                    <h3 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center justify-between">
                      <span>{editingCategory ? t('modOrganization.editCategory', 'Edit Category') : t('modOrganization.createCategory', 'Create New Category')}</span>
                      {editingCategory && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCategory(null);
                            setNewCatName('');
                            setNewCatDesc('');
                            setNewCatColor('#0284c7');
                          }}
                          className="text-xs text-sky-400 hover:underline font-medium cursor-pointer"
                        >
                          {t('modOrganization.cancelEdit', 'Cancel Edit')}
                        </button>
                      )}
                    </h3>

                    <div className="space-y-3.5">
                      <div>
                        <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">{t('modOrganization.categoryName', 'Category Name')}</label>
                        <input
                          type="text"
                          value={newCatName}
                          onChange={(e) => setNewCatName(e.target.value)}
                          placeholder={t('modOrganization.categoryNamePlaceholder', 'e.g. Dino Mods, Gameplay Mods, Boss Arena')}
                          className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 py-2.5 text-sm text-[var(--text-primary)] focus:outline-none focus:border-sky-500 transition-colors"
                          required
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">{t('modOrganization.descriptionOptional', 'Description (Optional)')}</label>
                        <input
                          type="text"
                          value={newCatDesc}
                          onChange={(e) => setNewCatDesc(e.target.value)}
                          placeholder={t('modOrganization.descriptionPlaceholder', 'Brief description of this mod collection')}
                          className="w-full bg-[var(--input-background)] border border-[var(--input-border)] rounded-lg px-3.5 py-2.5 text-sm text-[var(--text-primary)] focus:outline-none focus:border-sky-500 transition-colors"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">{t('modOrganization.tagColor', 'Tag Color')}</label>
                        <div className="flex flex-wrap items-center gap-2">
                          {PRESET_COLORS.map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => setNewCatColor(c)}
                              className={`w-6 h-6 rounded-full transition-opacity cursor-pointer ${
                                newCatColor === c ? 'ring-2 ring-sky-400 ring-offset-2 ring-offset-[var(--bg-primary)]' : 'opacity-75 hover:opacity-100'
                              }`}
                              style={{ backgroundColor: c }}
                            />
                          ))}
                          <label 
                            className="relative w-6 h-6 rounded-full cursor-pointer border border-[var(--border)] flex items-center justify-center shrink-0"
                            style={{ backgroundColor: newCatColor }}
                            title={t('modOrganization.customColor', 'Custom Color Picker')}
                          >
                            <input
                              type="color"
                              value={newCatColor}
                              onChange={(e) => setNewCatColor(e.target.value)}
                              className="opacity-0 absolute inset-0 cursor-pointer w-full h-full"
                            />
                            <Plus className="w-3.5 h-3.5 text-white drop-shadow pointer-events-none" />
                          </label>
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={!newCatName.trim()}
                      className="w-full py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs rounded-lg transition-colors disabled:opacity-50 flex items-center justify-center gap-2 mt-2 cursor-pointer"
                    >
                      {editingCategory ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                      <span>{editingCategory ? t('modOrganization.updateCategory', 'Update Category') : t('modOrganization.addCategory', 'Add Category')}</span>
                    </button>
                  </form>
                </div>

                {/* Right Side: Active Categories List (7 Columns) */}
                <div className="md:col-span-7 space-y-3">
                  <h3 className="text-xs font-semibold text-[var(--text-secondary)] flex items-center justify-between tabular-nums">
                    <span>{t('modOrganization.activeCategories', { count: categories.length, defaultValue: `Active Categories (${categories.length})` })}</span>
                  </h3>

                  <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1 custom-scrollbar">
                    {categories.map((cat) => (
                      <div
                        key={cat.id}
                        className={`flex items-center justify-between p-3.5 bg-[var(--bg-primary)] border rounded-xl transition-colors ${
                          editingCategory?.id === cat.id ? 'border-sky-500/60 bg-sky-500/10' : 'border-[var(--border)] hover:border-[var(--border-hover)]'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <span 
                            className="w-3.5 h-3.5 rounded-full shrink-0" 
                            style={{ backgroundColor: cat.color }} 
                          />
                          <div>
                            <p className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                              <span>{cat.name}</span>
                              {cat.isSystem && (
                                <span className="px-2 py-0.5 bg-[var(--surface-hover)] text-[var(--text-muted)] text-xs font-medium rounded">
                                  {t('modOrganization.system', 'System')}
                                </span>
                              )}
                            </p>
                            {cat.description && (
                              <p className="text-[var(--text-secondary)] text-xs mt-0.5">{cat.description}</p>
                            )}
                          </div>
                        </div>

                        {!cat.isSystem && (
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => handleStartEdit(cat)}
                              className="p-1.5 text-[var(--text-muted)] hover:text-sky-400 hover:bg-[var(--surface-hover)] rounded-lg transition-colors cursor-pointer"
                              title={t('modOrganization.editCategory', 'Edit Category')}
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleDelete(cat.id, cat.name)}
                              className="p-1.5 text-[var(--text-muted)] hover:text-rose-400 hover:bg-[var(--surface-hover)] rounded-lg transition-colors cursor-pointer"
                              title={t('modOrganization.deleteCategory', 'Delete Category')}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-[var(--border)] bg-[var(--bg-deep)] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setShowManageModal(false);
                    setShowShareModal(true);
                  }}
                  className="px-3.5 py-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/25 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>{t('modOrganization.shareProfile', 'Share Profile')}</span>
                </button>
                <button
                  onClick={() => {
                    setShowManageModal(false);
                    setShowImportModal(true);
                  }}
                  className="px-3.5 py-1.5 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 border border-sky-500/25 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>{t('modOrganization.importSetup', 'Import Setup')}</span>
                </button>
              </div>

              <button
                onClick={() => {
                  setShowManageModal(false);
                  setEditingCategory(null);
                }}
                className="px-5 py-2 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] text-[var(--text-primary)] border border-[var(--border)] text-xs font-medium rounded-lg transition-colors cursor-pointer"
              >
                {t('common.done', 'Done')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Copy Mod IDs Modal */}
      {showShareModal && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/75">
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 my-auto">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                <Copy className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                {t('modOrganization.copyIds', 'Copy Mod IDs')}
              </h3>
              <button onClick={() => setShowShareModal(false)} className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-secondary)]">
                  {t('modOrganization.categoryLabel', 'Category:')} <span className="font-semibold text-sky-400">{activeCatName}</span>
                </span>
                <span className="text-[var(--text-muted)] font-mono text-xs tabular-nums">
                  {t('modOrganization.modsCount', { count: modIdsString ? modIdsString.split(',').length : 0, defaultValue: `${modIdsString ? modIdsString.split(',').length : 0} Mods` })}
                </span>
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">{t('modOrganization.idsLabel', 'Mod IDs (Comma-Separated)')}</label>
                <textarea
                  readOnly
                  value={modIdsString || t('modOrganization.noModsInCategory', 'No mods in this category yet.')}
                  rows={4}
                  className="w-full bg-[var(--bg-primary)] border border-[var(--border)] rounded-xl p-3.5 font-mono text-xs text-sky-400 focus:outline-none custom-scrollbar break-all select-all"
                />
              </div>

                <div className="flex items-center justify-end gap-3 pt-1">
                <button
                  onClick={handleCopyModIds}
                  disabled={!modIdsString}
                  className="px-4 py-2 bg-[var(--button-primary)] hover:bg-[var(--button-primary-hover)] text-[var(--button-primary-text)] rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {copiedModIds ? <Check className="w-4 h-4" strokeWidth={1.5} /> : <Copy className="w-4 h-4" strokeWidth={1.5} />}
                  <span>{copiedModIds ? t('modOrganization.copiedIds', 'Copied Mod IDs') : t('modOrganization.copyIds', 'Copy Mod IDs')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Import Categories Modal */}
      {showImportModal && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/75">
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-xl p-6 shadow-2xl space-y-4 my-auto">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <h3 className="text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
                <Upload className="w-4 h-4 text-sky-400" strokeWidth={1.5} />
                {t('modOrganization.importTitle', 'Import Mod Categories & Setup')}
              </h3>
              <button onClick={() => setShowImportModal(false)} className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-[var(--text-secondary)] text-xs">
              {t('modOrganization.importDescA', 'Paste a share link')} (<span className="font-mono text-sky-400">#data=...</span>) {t('modOrganization.importDescB', 'or raw JSON setup code:')}
            </p>

            <form onSubmit={handleImportSubmit} className="space-y-4">
              <textarea
                value={importJsonText}
                onChange={(e) => setImportJsonText(e.target.value)}
                placeholder={t('modOrganization.importPlaceholder', 'Paste share link or JSON code here...')}
                rows={6}
                className="w-full bg-[var(--input-background)] border border-[var(--input-border)] focus:border-sky-500 rounded-xl p-3.5 font-mono text-xs text-[var(--text-primary)] focus:outline-none custom-scrollbar"
              />

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  className="px-4 py-2 bg-[var(--surface-hover)] hover:bg-[var(--surface-active)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg text-xs font-medium cursor-pointer"
                >
                  {t('common.cancel', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={!importJsonText.trim()}
                  className="px-4 py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Upload className="w-4 h-4" strokeWidth={1.5} />
                  <span>{t('modOrganization.importJson', 'Import JSON')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      <ConfirmDialog
        isOpen={!!confirmDeleteCat}
        onClose={() => setConfirmDeleteCat(null)}
        onConfirm={confirmDeleteCategory}
        title={t('modOrganization.deleteCategory', 'Delete Category')}
        message={t('modOrganization.confirmDelete', { name: confirmDeleteCat?.name ?? '', defaultValue: `Are you sure you want to delete category "${confirmDeleteCat?.name ?? ''}"?` })}
        confirmText={t('common.delete', 'Delete')}
        variant="danger"
      />
    </div>
  );
}
