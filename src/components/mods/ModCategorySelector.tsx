import { useState, useRef, useEffect } from 'react';
import { Tag, Check } from 'lucide-react';
import { useModOrganizationStore } from '../../stores/modOrganizationStore';
import { useTranslation } from 'react-i18next';

interface ModCategorySelectorProps {
  modId: string | number;
  modName: string;
  modDescription?: string;
  modTags?: string[];
  className?: string;
}

export default function ModCategorySelector({
  modId,
  modName,
  modDescription,
  modTags,
  className = '',
}: ModCategorySelectorProps) {
  const { t } = useTranslation();
  const { 
    categories, getModCategoryIds, assignModToCategory, 
    removeModFromCategory, autoCategorizeMod 
  } = useModOrganizationStore();

  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const assignedCategoryIds = getModCategoryIds(modId);
  const filterableCategories = categories.filter((c) => c.id !== 'all');

  // Trigger auto-categorize heuristic on mount if unassigned
  useEffect(() => {
    autoCategorizeMod(modId, modName, modDescription, modTags);
  }, [modId, modName, modDescription, modTags, autoCategorizeMod]);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  const assignedCategories = categories.filter((c) =>
    assignedCategoryIds.includes(c.id)
  );

  const toggleCategory = (catId: string) => {
    if (assignedCategoryIds.includes(catId)) {
      removeModFromCategory(modId, catId);
    } else {
      assignModToCategory(modId, catId);
    }
  };

  return (
    <div className={`relative inline-block ${className}`} ref={dropdownRef}>
      {/* Category Pills & Trigger Button */}
      <div className="flex flex-wrap items-center gap-1.5">
        {assignedCategories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            className="flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-xs font-medium transition-colors border cursor-pointer"
            style={{
              backgroundColor: `${cat.color}18`,
              borderColor: `${cat.color}40`,
              color: cat.color,
            }}
            title={t('modCategorySelector.assignedTo', { name: cat.name, defaultValue: `Assigned to ${cat.name}. Click to edit.` })}
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: cat.color }}
            />
            <span>{cat.name}</span>
          </button>
        ))}

        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="h-7 px-2.5 rounded-lg bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--border-hover)] text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer"
          title={t('modCategorySelector.assignTooltip', 'Assign or edit categories')}
        >
          <Tag className="w-3.5 h-3.5 text-sky-500" strokeWidth={1.5} />
          <span>{assignedCategories.length === 0 ? t('modCategorySelector.categorize', 'Categorize') : `+ ${t('common.add', 'Add')}`}</span>
        </button>
      </div>

      {/* Dropdown Menu */}
      {isOpen && (
        <div className="absolute left-0 bottom-full mb-2 w-52 bg-[var(--surface)] border border-[var(--border-hover)] rounded-xl shadow-xl z-50 p-2">
          <div className="px-2 py-1.5 border-b border-[var(--border)] mb-1 flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)] flex items-center gap-1.5">
              <Tag className="w-3 h-3 text-sky-500" strokeWidth={1.5} />
              <span>{t('modCategorySelector.assignCategories', 'Assign Categories')}</span>
            </span>
          </div>

          <div className="space-y-1 max-h-52 overflow-y-auto theme-scrollbar">
            {filterableCategories.map((cat) => {
              const isAssigned = assignedCategoryIds.includes(cat.id);

              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => toggleCategory(cat.id)}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer border ${
                    isAssigned
                      ? 'bg-[var(--bg-deep)] text-[var(--text-primary)] border-[var(--border)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: cat.color }}
                    />
                    <span>{cat.name}</span>
                  </div>

                  {isAssigned && <Check className="w-3.5 h-3.5 text-sky-500" strokeWidth={1.5} />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
