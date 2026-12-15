import React, { useMemo, useState } from 'react';
import { ChevronDown, Palette } from 'lucide-react';
import { useAseConfigStore } from '../../stores/aseConfigStore';
import { cn } from '../../../utils/helpers';

interface IniEntry {
  key: string;
  value: string;
}

interface IniSection {
  name: string;
  entries: IniEntry[];
}

interface VisualField {
  tab: string;
  section: string;
  type: string;
  key: string;
  label: string;
  desc?: string;
  def: string | number | boolean;
  step?: number;
  options?: { label: string; value: string }[];
}

const iniInputClass =
  'w-full h-9 px-3 bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] focus:border-[var(--game-accent)] rounded-[8px] text-xs font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none transition-colors duration-150 ease-unslop tabular-nums';

const MOTD_PRESET_COLORS = [
  { name: 'Red', color: '1,0,0,1', hex: '#ef4444' },
  { name: 'Green', color: '0,1,0,1', hex: '#22c55e' },
  { name: 'Blue', color: '0,0.5,1,1', hex: '#3b82f6' },
  { name: 'Yellow', color: '1,1,0,1', hex: '#facc15' },
  { name: 'Orange', color: '1,0.65,0,1', hex: '#f97316' },
  { name: 'Cyan', color: '0,1,1,1', hex: '#22d3ee' },
  { name: 'White', color: '1,1,1,1', hex: '#ffffff' },
] as const;

const FieldRow = ({ label, children, description, wide = false }: { label: string; children: React.ReactNode; description?: string; wide?: boolean }) => (
  <div className={cn('flex flex-col gap-2 py-3 border-b border-[var(--border)] last:border-b-0', !wide && 'sm:flex-row sm:items-center justify-between')}>
    <div className="min-w-0">
      <span className="text-sm text-[var(--text-primary)] font-medium block">{label}</span>
      {description && <p className={cn('text-xs text-[var(--text-secondary)] mt-1 leading-5', !wide && 'max-w-[320px]')}>{description}</p>}
    </div>
    <div className={wide ? 'w-full' : 'sm:w-64 shrink-0'}>{children}</div>
  </div>
);

const ToggleControl = ({ field, value, onChange }: { field: VisualField; value: string; onChange: (val: string) => void }) => {
  const isTrue = value === 'True' || value === 'true' || value === '1';
  return (
    <FieldRow label={field.label} description={field.desc}>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          onChange(isTrue ? 'False' : 'True');
        }}
        className={cn(
          'w-full h-9 px-3 rounded-[8px] text-xs font-medium border transition-colors duration-150 ease-unslop cursor-pointer',
          isTrue
            ? 'bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)] border-[var(--game-accent-border)]'
            : 'bg-[var(--surface)] text-[var(--text-secondary)] border-[var(--border)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]'
        )}
      >
        {isTrue ? 'Enabled' : 'Disabled'}
      </button>
    </FieldRow>
  );
};

const NumberControl = ({ field, value, onChange }: { field: VisualField; value: string; onChange: (val: string) => void }) => (
  <FieldRow label={field.label} description={field.desc}>
    <input
      type="number"
      step={field.step || 1}
      value={Number(value)}
      onChange={e => onChange(e.target.value)}
      className={iniInputClass}
    />
  </FieldRow>
);

const TextControl = ({ field, value, onChange }: { field: VisualField; value: string; onChange: (val: string) => void }) => (
  <FieldRow label={field.label} description={field.desc}>
    <input
      type="text"
      value={String(value)}
      onChange={e => onChange(e.target.value)}
      className={iniInputClass}
    />
  </FieldRow>
);

const SelectControl = ({ field, value, onChange }: { field: VisualField; value: string; onChange: (val: string) => void }) => (
  <FieldRow label={field.label} description={field.desc}>
    <div className="relative">
      <select
        value={String(value)}
        onChange={e => onChange(e.target.value)}
        className="w-full h-9 appearance-none px-3 pr-9 bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] focus:border-[var(--game-accent)] rounded-[8px] text-xs font-medium text-[var(--text-primary)] focus:outline-none transition-colors duration-150 ease-unslop cursor-pointer"
      >
        {field.options?.map((opt) => (
          <option key={opt.value} value={opt.value} className="bg-[var(--bg-primary)] text-[var(--text-primary)]">
            {opt.label}
          </option>
        ))}
      </select>
      <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)] pointer-events-none" strokeWidth={1.5} />
    </div>
  </FieldRow>
);

const renderVisualMotdPreview = (text: string) => {
  if (!text) return <span className="text-[var(--text-muted)] text-xs">No message entered</span>;

  const lines = text.split('\\n');

  return lines.map((line, lineIdx) => {
    const elements: React.ReactNode[] = [];
    const regex = /<RichColor\s+Color="([^"]+)">([\s\S]*?)<\/>/gi;
    let lastIndex = 0;
    let match;

    while ((match = regex.exec(line)) !== null) {
      const matchIndex = match.index;
      if (matchIndex > lastIndex) {
        elements.push(<span key={lastIndex}>{line.substring(lastIndex, matchIndex)}</span>);
      }

      const colorParts = match[1].split(',').map(c => parseFloat(c.trim()));
      const textVal = match[2];

      if (colorParts.length >= 3) {
        const r = Math.round((colorParts[0] || 0) * 255);
        const g = Math.round((colorParts[1] || 0) * 255);
        const b = Math.round((colorParts[2] || 0) * 255);
        const a = colorParts[3] !== undefined ? colorParts[3] : 1;
        const style = { color: `rgba(${r}, ${g}, ${b}, ${a})` };

        elements.push(
          <span key={matchIndex} style={style} className="font-semibold">
            {textVal}
          </span>
        );
      } else {
        elements.push(<span key={matchIndex}>{match[0]}</span>);
      }

      lastIndex = regex.lastIndex;
    }

    if (lastIndex < line.length) {
      elements.push(<span key={lastIndex}>{line.substring(lastIndex)}</span>);
    }

    return (
      <div key={lineIdx} className="min-h-[1.2em]">
        {elements.length > 0 ? elements : <span className="opacity-0">.</span>}
      </div>
    );
  });
};

const TextAreaControl = ({ field, value, onChange }: { field: VisualField; value: string; onChange: (val: string) => void }) => {
  const [customColor, setCustomColor] = useState('#e2a85c');
  const [showGradientBuilder, setShowGradientBuilder] = useState(false);
  const [gradientText, setGradientText] = useState('');
  const [gradColor1, setGradColor1] = useState('#f59e0b');
  const [gradColor2, setGradColor2] = useState('#3b82f6');
  const [gradMode, setGradMode] = useState<'char' | 'word'>('char');

  const hexToArkColor = (hex: string): string => {
    const cleanHex = hex.replace(/^#/, '');
    if (cleanHex.length !== 6) return '1,1,1,1';
    const r = parseInt(cleanHex.substring(0, 2), 16) / 255;
    const g = parseInt(cleanHex.substring(2, 4), 16) / 255;
    const b = parseInt(cleanHex.substring(4, 6), 16) / 255;
    return `${r.toFixed(3)},${g.toFixed(3)},${b.toFixed(3)},1`;
  };

  const interpolateHex = (color1: string, color2: string, ratio: number): string => {
    const c1 = color1.replace('#', '');
    const c2 = color2.replace('#', '');
    const r1 = parseInt(c1.substring(0, 2), 16);
    const g1 = parseInt(c1.substring(2, 4), 16);
    const b1 = parseInt(c1.substring(4, 6), 16);
    const r2 = parseInt(c2.substring(0, 2), 16);
    const g2 = parseInt(c2.substring(2, 4), 16);
    const b2 = parseInt(c2.substring(4, 6), 16);

    const r = Math.round(r1 + (r2 - r1) * ratio);
    const g = Math.round(g1 + (g2 - g1) * ratio);
    const b = Math.round(b1 + (b2 - b1) * ratio);

    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
  };

  const interpolateColors = (color1: string, color2: string, steps: number): string[] => {
    const c1 = color1.replace('#', '');
    const c2 = color2.replace('#', '');
    const r1 = parseInt(c1.substring(0, 2), 16);
    const g1 = parseInt(c1.substring(2, 4), 16);
    const b1 = parseInt(c1.substring(4, 6), 16);
    const r2 = parseInt(c2.substring(0, 2), 16);
    const g2 = parseInt(c2.substring(2, 4), 16);
    const b2 = parseInt(c2.substring(4, 6), 16);

    const colors = [];
    for (let i = 0; i < steps; i++) {
      const ratio = steps > 1 ? i / (steps - 1) : 0.5;
      const r = (r1 + (r2 - r1) * ratio) / 255;
      const g = (g1 + (g2 - g1) * ratio) / 255;
      const b = (b1 + (b2 - b1) * ratio) / 255;
      colors.push(`${r.toFixed(3)},${g.toFixed(3)},${b.toFixed(3)},1`);
    }
    return colors;
  };

  const insertColorTag = (colorStr: string) => {
    const textarea = document.getElementById(`textarea-${field.key}`) as HTMLTextAreaElement;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const currentText = String(value);
    const selectedText = currentText.substring(start, end);

    const replacement = `<RichColor Color="${colorStr}">${selectedText || 'Text'}</>`;
    const newText = currentText.substring(0, start) + replacement + currentText.substring(end);

    onChange(newText);

    setTimeout(() => {
      textarea.focus();
      const newCursorPos = start + `<RichColor Color="${colorStr}">`.length + (selectedText ? selectedText.length : 4);
      textarea.setSelectionRange(
        selectedText ? newCursorPos : start + `<RichColor Color="${colorStr}">`.length,
        selectedText ? newCursorPos : start + `<RichColor Color="${colorStr}">`.length + 4
      );
    }, 50);
  };

  const insertNewline = () => {
    const textarea = document.getElementById(`textarea-${field.key}`) as HTMLTextAreaElement;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const currentText = String(value);

    const newText = currentText.substring(0, start) + '\\n' + currentText.substring(end);
    onChange(newText);

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + 2, start + 2);
    }, 50);
  };

  const generateGradientTags = (): string => {
    if (!gradientText) return '';

    if (gradMode === 'char') {
      const chars = Array.from(gradientText);
      const colors = interpolateColors(gradColor1, gradColor2, chars.length);
      return chars
        .map((char, i) => {
          if (char === ' ') return ' ';
          return `<RichColor Color="${colors[i]}">${char}</>`;
        })
        .join('');
    }
    const words = gradientText.split(' ');
    const colors = interpolateColors(gradColor1, gradColor2, words.length);
    return words.map((word, i) => `<RichColor Color="${colors[i]}">${word}</>`).join(' ');
  };

  const insertGradientTag = () => {
    const generated = generateGradientTags();
    if (!generated) return;

    const textarea = document.getElementById(`textarea-${field.key}`) as HTMLTextAreaElement;
    if (!textarea) {
      onChange(String(value) + generated);
      return;
    }

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const currentText = String(value);

    const newText = currentText.substring(0, start) + generated + currentText.substring(end);
    onChange(newText);
    setShowGradientBuilder(false);

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + generated.length, start + generated.length);
    }, 50);
  };

  const renderGradPreview = () => {
    if (!gradientText) return null;
    if (gradMode === 'char') {
      const chars = Array.from(gradientText);
      return chars.map((char, i) => {
        const ratio = chars.length > 1 ? i / (chars.length - 1) : 0.5;
        return (
          <span key={i} style={{ color: interpolateHex(gradColor1, gradColor2, ratio) }}>
            {char}
          </span>
        );
      });
    }
    const words = gradientText.split(' ');
    return words.map((word, i) => {
      const ratio = words.length > 1 ? i / (words.length - 1) : 0.5;
      return (
        <span key={i} style={{ color: interpolateHex(gradColor1, gradColor2, ratio) }} className="mr-1">
          {word}
        </span>
      );
    });
  };

  return (
    <FieldRow label={field.label} description={field.desc} wide>
      <div className="w-full flex flex-col">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2 bg-[var(--bg-deep)] px-3 py-2 rounded-t-[8px] border border-[var(--input-border)] border-b-0">
          <span className="text-xs font-medium text-[var(--text-muted)] select-none mr-1">Colors</span>
          {MOTD_PRESET_COLORS.map(c => (
            <button
              key={c.name}
              type="button"
              onClick={() => insertColorTag(c.color)}
              className="w-5 h-5 rounded-full border border-[var(--border-hover)] cursor-pointer shrink-0"
              style={{ backgroundColor: c.hex }}
              title={`Format selection to ${c.name}`}
            />
          ))}

          {/* Custom Color Picker */}
          <label
            className="w-5 h-5 rounded-full border border-[var(--border-hover)] cursor-pointer flex items-center justify-center relative shrink-0"
            style={{ backgroundColor: customColor }}
            title="Custom color"
          >
            <input
              type="color"
              value={customColor}
              onChange={(e) => {
                const arkColor = hexToArkColor(e.target.value);
                insertColorTag(arkColor);
                setCustomColor(e.target.value);
              }}
              className="sr-only opacity-0 absolute w-0 h-0 cursor-pointer"
            />
          </label>

          <div className="h-4 w-px bg-[var(--border)] mx-1" />

          <button
            type="button"
            onClick={insertNewline}
            className="px-2.5 py-1 rounded-[6px] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] text-xs font-mono transition-colors duration-150 ease-unslop cursor-pointer"
            title="Insert literal newline \n tag"
          >
            + \n
          </button>

          <button
            type="button"
            onClick={() => {
              const textarea = document.getElementById(`textarea-${field.key}`) as HTMLTextAreaElement;
              if (textarea) {
                const selected = String(value).substring(textarea.selectionStart, textarea.selectionEnd);
                if (selected) {
                  setGradientText(selected);
                }
              }
              setShowGradientBuilder(!showGradientBuilder);
            }}
            className={cn(
              'px-2.5 py-1 rounded-[6px] text-xs font-medium border transition-colors duration-150 ease-unslop flex items-center gap-1.5 cursor-pointer',
              showGradientBuilder
                ? 'bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)] border-[var(--game-accent-border)]'
                : 'bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border)]'
            )}
            title="Build multi-color RichColor gradient text"
          >
            <Palette className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
            <span>Gradient Builder</span>
          </button>
        </div>

        {/* Gradient Builder Panel */}
        {showGradientBuilder && (
          <div className="flex flex-col gap-3 bg-[var(--surface)] p-3 border-x border-[var(--input-border)] text-left">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-medium text-[var(--game-accent-ink)]">RichColor Gradient Builder</span>
              <span className="text-xs text-[var(--text-muted)]">Generates ArkML color tags dynamically</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Input Text */}
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-[var(--text-secondary)]">Text to Colorize</label>
                <input
                  type="text"
                  value={gradientText}
                  onChange={e => setGradientText(e.target.value)}
                  placeholder="Enter message text"
                  className={iniInputClass}
                />
              </div>

              {/* Mode & Colors */}
              <div className="flex items-end gap-3">
                {/* Colors */}
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">Stops</label>
                  <div className="flex items-center gap-2">
                    <label
                      className="w-8 h-9 rounded-[6px] border border-[var(--input-border)] hover:border-[var(--border-hover)] cursor-pointer flex items-center justify-center relative"
                      style={{ backgroundColor: gradColor1 }}
                    >
                      <input type="color" value={gradColor1} onChange={e => setGradColor1(e.target.value)} className="sr-only opacity-0 absolute w-0 h-0" />
                    </label>
                    <span className="text-[var(--text-muted)] text-xs">→</span>
                    <label
                      className="w-8 h-9 rounded-[6px] border border-[var(--input-border)] hover:border-[var(--border-hover)] cursor-pointer flex items-center justify-center relative"
                      style={{ backgroundColor: gradColor2 }}
                    >
                      <input type="color" value={gradColor2} onChange={e => setGradColor2(e.target.value)} className="sr-only opacity-0 absolute w-0 h-0" />
                    </label>
                  </div>
                </div>

                {/* Mode Toggle */}
                <div className="flex flex-col gap-1.5 flex-1">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">Spread Mode</label>
                  <div className="flex rounded-[8px] overflow-hidden border border-[var(--border)] bg-[var(--bg-deep)] p-0.5 h-9 items-center">
                    <button
                      type="button"
                      onClick={() => setGradMode('char')}
                      className={cn(
                        'flex-1 h-full text-xs font-medium rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer',
                        gradMode === 'char'
                          ? 'bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      )}
                    >
                      Letter
                    </button>
                    <button
                      type="button"
                      onClick={() => setGradMode('word')}
                      className={cn(
                        'flex-1 h-full text-xs font-medium rounded-[6px] transition-colors duration-150 ease-unslop cursor-pointer',
                        gradMode === 'word'
                          ? 'bg-[var(--game-accent-soft)] text-[var(--game-accent-ink)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      )}
                    >
                      Word
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Dynamic Preview */}
            {gradientText && (
              <div className="flex flex-col gap-1 bg-[var(--bg-deep)] p-2.5 rounded-[8px] border border-[var(--border)]">
                <span className="text-xs font-medium text-[var(--text-muted)]">Builder Preview</span>
                <div className="text-sm font-medium flex flex-wrap select-none">
                  {renderGradPreview()}
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowGradientBuilder(false)}
                className="h-8 px-3 rounded-[6px] bg-[var(--bg-deep)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] text-xs font-medium transition-colors duration-150 ease-unslop border border-[var(--border)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!gradientText}
                onClick={insertGradientTag}
                className="h-8 px-3 rounded-[6px] bg-[var(--game-accent)] hover:opacity-90 text-zinc-950 text-xs font-medium transition-opacity duration-150 ease-unslop disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                Insert Gradient
              </button>
            </div>
          </div>
        )}

        {/* Text Area */}
        <textarea
          id={`textarea-${field.key}`}
          value={String(value)}
          onChange={e => onChange(e.target.value)}
          placeholder={field.desc || 'Enter server welcome message'}
          rows={4}
          className="w-full px-3 py-2.5 bg-[var(--input-background)] border border-[var(--input-border)] hover:border-[var(--border-hover)] focus:border-[var(--game-accent)] rounded-b-[8px] text-xs font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none transition-colors duration-150 ease-unslop resize-y min-h-[92px]"
        />

        {/* Real-time Game Preview */}
        <div className="mt-3 flex flex-col gap-2 bg-[var(--bg-deep)] border border-[var(--border)] rounded-[8px] p-3">
          <div className="text-xs text-[var(--text-muted)] flex items-center justify-between">
            <span className="font-medium">In-Game Broadcast Preview</span>
            <span className="font-mono text-xs bg-[var(--game-accent-soft)] border border-[var(--game-accent-border)] text-[var(--game-accent-ink)] px-2 py-0.5 rounded-[4px]">
              Real-Time
            </span>
          </div>
          <div className="text-sm font-medium leading-6 p-3 rounded-[6px] bg-[var(--bg-primary)] border border-[var(--border)] font-sans break-words select-none max-h-[150px] overflow-y-auto custom-scrollbar text-left">
            {renderVisualMotdPreview(String(value))}
          </div>
        </div>
      </div>
    </FieldRow>
  );
};

export default function IniVisualEditor({ activeTab, searchQuery }: { activeTab: string, searchQuery: string }) {
  const { currentData, updateEntry } = useAseConfigStore();

  const getVal = (section: string, key: string, def: string | number | boolean): string => {
    const sec = currentData?.sections.find((s: IniSection) => s.name === section);
    const entry = sec?.entries.find((e: IniEntry) => e.key === key);
    return entry ? entry.value : String(def);
  };

  const setVal = (section: string, key: string, value: string) => {
    updateEntry(section, key, value);
  };

  const schema = useMemo(() => [
    // GENERAL
    { tab: 'general', section: 'ServerSettings', type: 'text', key: 'SessionName', label: 'Session Name', desc: 'The name displayed in the server browser', def: 'My ASE Server' },
    { tab: 'general', section: 'ServerSettings', type: 'text', key: 'ServerPassword', label: 'Server Password', desc: 'Leave blank for open server', def: '' },
    { tab: 'general', section: 'ServerSettings', type: 'text', key: 'ServerAdminPassword', label: 'Admin Password', desc: 'Used for in-game admin commands', def: 'admin123' },
    { tab: 'general', section: 'ServerSettings', type: 'number', key: 'MaxPlayers', label: 'Max Players', def: 70 },
    { tab: 'general', section: 'ServerSettings', type: 'toggle', key: 'ServerPVE', label: 'PvE Mode', desc: 'Disables player vs player combat and structure damage', def: false },
    { tab: 'general', section: 'ServerSettings', type: 'toggle', key: 'RCONEnabled', label: 'Enable RCON', def: true },
    { tab: 'general', section: 'ServerSettings', type: 'number', key: 'RCONPort', label: 'RCON Port', def: 27020 },
    { tab: 'general', section: 'ServerSettings', type: 'toggle', key: 'BattlEyeEnforcer', label: 'BattlEye Anti-Cheat', desc: 'Requires client restart if changed', def: true },
    { tab: 'general', section: 'MessageOfTheDay', type: 'textarea', key: 'Message', label: 'Message of the Day (MOTD)', desc: 'The message shown to players when they join the server', def: '' },
    { tab: 'general', section: 'MessageOfTheDay', type: 'number', key: 'Duration', label: 'MOTD Duration (Secs)', desc: 'How long the message stays on screen', def: 20 },

    // RATES
    { tab: 'rates', section: 'ServerSettings', type: 'number', key: 'XPMultiplier', label: 'XP Multiplier', desc: 'Global experience gain rate', step: 0.1, def: 1.0 },
    { tab: 'rates', section: 'ServerSettings', type: 'number', key: 'TamingSpeedMultiplier', label: 'Taming Speed', desc: 'Faster taming process', step: 0.1, def: 1.0 },
    { tab: 'rates', section: 'ServerSettings', type: 'number', key: 'HarvestAmountMultiplier', label: 'Harvest Amount', desc: 'Amount of resources gathered per hit', step: 0.1, def: 1.0 },
    { tab: 'rates', section: 'ServerSettings', type: 'number', key: 'HarvestHealthMultiplier', label: 'Harvest Node Health', desc: 'Durability of resource nodes', step: 0.1, def: 1.0 },
    { tab: 'rates', section: 'ServerSettings', type: 'number', key: 'ResourcesRespawnPeriodMultiplier', label: 'Resource Respawn Period', desc: 'Lower means faster respawn', step: 0.1, def: 1.0 },
    { tab: 'rates', section: 'ServerSettings', type: 'number', key: 'ItemStackSizeMultiplier', label: 'Item Stack Size', step: 0.1, def: 1.0 },
    { tab: 'rates', section: 'ServerSettings', type: 'number', key: 'DifficultyOffset', label: 'Difficulty Offset', desc: 'Base difficulty scale (0.0 - 1.0)', step: 0.1, def: 1.0 },
    { tab: 'rates', section: 'ServerSettings', type: 'number', key: 'OverrideOfficialDifficulty', label: 'Override Official Difficulty', desc: 'Max wild dino level multiplier (e.g. 5.0 = lvl 150)', step: 0.1, def: 5.0 },
    { tab: 'rates', section: 'ServerSettings', type: 'toggle', key: 'MaxDifficulty', label: 'Max Difficulty', desc: 'Forces max wild dino level to 150 (overrides OverrideOfficialDifficulty when enabled)', def: false },
    { tab: 'rates', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'CropGrowthSpeedMultiplier', label: 'Crop Growth Speed', step: 0.1, def: 1.0 },
    { tab: 'rates', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'CropDecaySpeedMultiplier', label: 'Crop Decay Speed', step: 0.1, def: 1.0 },
    { tab: 'rates', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'PoopIntervalMultiplier', label: 'Poop Interval', step: 0.1, def: 1.0 },
    { tab: 'rates', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'LayEggIntervalMultiplier', label: 'Lay Egg Interval', step: 0.1, def: 1.0 },
    { tab: 'rates', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'HairGrowthSpeedMultiplier', label: 'Hair Growth Speed', step: 0.1, def: 1.0 },

    // PLAYER
    { tab: 'player', section: 'ServerSettings', type: 'toggle', key: 'AllowThirdPersonPlayer', label: 'Allow Third Person', def: true },
    { tab: 'player', section: 'ServerSettings', type: 'toggle', key: 'ServerCrosshair', label: 'Show Crosshair', def: true },
    { tab: 'player', section: 'ServerSettings', type: 'toggle', key: 'ShowMapPlayerLocation', label: 'Show Player on Map', def: true },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'PlayerCharacterFoodDrainMultiplier', label: 'Player Food Drain', step: 0.1, def: 1.0 },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'PlayerCharacterWaterDrainMultiplier', label: 'Player Water Drain', step: 0.1, def: 1.0 },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'PlayerCharacterStaminaDrainMultiplier', label: 'Player Stamina Drain', step: 0.1, def: 1.0 },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'PlayerCharacterHealthRecoveryMultiplier', label: 'Player Health Recovery', step: 0.1, def: 1.0 },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'PlayerResistanceMultiplier', label: 'Player Resistance', step: 0.1, def: 1.0 },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'PlayerDamageMultiplier', label: 'Player Damage', step: 0.1, def: 1.0 },
    
    // DINO
    { tab: 'player', section: 'ServerSettings', type: 'toggle', key: 'AllowFlyerCarryPvE', label: 'Allow Flyer Carry in PvE', def: false },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'DinoDamageMultiplier', label: 'Dino Damage', desc: 'Global wild/tamed damage multiplier', step: 0.1, def: 1.0 },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'DinoResistanceMultiplier', label: 'Dino Resistance', desc: 'Lower means dinos take less damage', step: 0.1, def: 1.0 },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'DinoCharacterFoodDrainMultiplier', label: 'Dino Food Drain', step: 0.1, def: 1.0 },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'DinoCharacterHealthRecoveryMultiplier', label: 'Dino Health Recovery', step: 0.1, def: 1.0 },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'WildDinoTorporDrainMultiplier', label: 'Wild Dino Torpor Drain', step: 0.1, def: 1.0 },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'TamedDinoTorporDrainMultiplier', label: 'Tamed Dino Torpor Drain', step: 0.1, def: 1.0 },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'DinoCountMultiplier', label: 'Dino Count Multiplier', step: 0.1, def: 1.0 },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'MaxTamedDinos', label: 'Max Tamed Dinos (Global)', def: 5000 },
    { tab: 'player', section: 'ServerSettings', type: 'number', key: 'MaxPersonalTamedDinos', label: 'Max Personal Tamed Dinos', def: 40 },
    { tab: 'player', section: 'ServerSettings', type: 'toggle', key: 'AllowUnclaimDinos', label: 'Allow Unclaim Dinos', def: false },
    { tab: 'player', section: 'ServerSettings', type: 'toggle', key: 'DisableDinoBreeding', label: 'Disable Dino Breeding', def: false },
    { tab: 'player', section: 'ServerSettings', type: 'toggle', key: 'UseDinoLevelUpAnimations', label: 'Use Dino Level-Up Animations', def: true },

    // BREEDING
    { tab: 'breeding', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'MatingIntervalMultiplier', label: 'Mating Interval', desc: 'Lower means dinos can mate sooner', step: 0.1, def: 1.0 },
    { tab: 'breeding', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'EggHatchSpeedMultiplier', label: 'Egg Hatch Speed', desc: 'Higher means faster hatching/gestation', step: 0.1, def: 1.0 },
    { tab: 'breeding', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'BabyMatureSpeedMultiplier', label: 'Baby Mature Speed', desc: 'Higher means babies grow faster', step: 0.1, def: 1.0 },
    { tab: 'breeding', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'BabyFoodConsumptionSpeedMultiplier', label: 'Baby Food Consumption', desc: 'Lower means babies eat less', step: 0.1, def: 1.0 },
    { tab: 'breeding', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'BabyCuddleIntervalMultiplier', label: 'Cuddle Interval', desc: 'Lower means imprint requests happen sooner', step: 0.1, def: 1.0 },
    { tab: 'breeding', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'BabyImprintAmountMultiplier', label: 'Imprint Amount', desc: 'Higher means more % per imprint', step: 0.1, def: 1.0 },
    { tab: 'breeding', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'BabyCuddleGracePeriodMultiplier', label: 'Cuddle Grace Period', step: 0.1, def: 1.0 },
    { tab: 'breeding', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'BabyCuddleLoseImprintQualitySpeedMultiplier', label: 'Imprint Quality Loss Speed', step: 0.1, def: 1.0 },
    { tab: 'breeding', section: 'ServerSettings', type: 'toggle', key: 'AllowAnyoneBabyImprintCuddle', label: 'Anyone Can Imprint', desc: 'Allow tribe members to imprint babies', def: false },
    { tab: 'breeding', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'MutagenLevelBoost', label: 'Mutagen Level Boost (Wild)', def: 5 },
    { tab: 'breeding', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'MutagenLevelBoost_Bred', label: 'Mutagen Level Boost (Bred)', def: 1 },
    { tab: 'breeding', section: '/Script/ShooterGame.ShooterGameMode', type: 'number', key: 'MaxImprintLimit', label: 'Max Imprint Limit', step: 0.1, def: 1.0 },

    // STRUCTURES
    { tab: 'structures', section: 'ServerSettings', type: 'number', key: 'TheMaxStructuresInRange', label: 'Max Structures in Range', desc: 'Engine limit for structures rendered at once', def: 10500 },
    { tab: 'structures', section: 'ServerSettings', type: 'number', key: 'PerPlatformMaxStructuresMultiplier', label: 'Platform Saddle Limit Multiplier', step: 0.1, def: 1.0 },
    { tab: 'structures', section: 'ServerSettings', type: 'number', key: 'StructureDamageMultiplier', label: 'Structure Damage', step: 0.1, def: 1.0 },
    { tab: 'structures', section: 'ServerSettings', type: 'number', key: 'StructureResistanceMultiplier', label: 'Structure Resistance', step: 0.1, def: 1.0 },
    { tab: 'structures', section: 'ServerSettings', type: 'toggle', key: 'DisableStructureDecayPvE', label: 'Disable PvE Decay', def: false },
    { tab: 'structures', section: 'ServerSettings', type: 'number', key: 'AutoDestroyOldStructuresMultiplier', label: 'Auto Destroy Old Structures Multiplier', step: 0.1, def: 0.0 },
    { tab: 'structures', section: 'ServerSettings', type: 'toggle', key: 'PvEAllowStructuresAtSupplyDrops', label: 'Allow Structures at Drops (PvE)', def: false },
    { tab: 'structures', section: 'ServerSettings', type: 'toggle', key: 'AutoDestroyDecayedDinos', label: 'Auto-Destroy Decayed Dinos', def: false },
    { tab: 'structures', section: 'ServerSettings', type: 'toggle', key: 'ForceAllStructureLocking', label: 'Force All Structure Locking', def: false },
    { tab: 'structures', section: 'ServerSettings', type: 'toggle', key: 'AllowIntegratedSPlusStructures', label: 'Allow S+ Integrated Structures', def: true },
    { tab: 'structures', section: 'ServerSettings', type: 'toggle', key: 'EnableExtraStructurePreventionVolumes', label: 'Extra Structure Prevention Volumes', def: false },

    // PVP RULES
    { tab: 'pvp', section: 'ServerSettings', type: 'toggle', key: 'AllowCaveBuildingPvP', label: 'Allow Cave Building (PvP)', def: false },
    { tab: 'pvp', section: 'ServerSettings', type: 'toggle', key: 'DisableRailgunPVP', label: 'Disable Railgun in PvP', def: false },
    { tab: 'pvp', section: 'ServerSettings', type: 'toggle', key: 'EnablePvPGamma', label: 'Enable PvP Gamma', def: false },
    { tab: 'pvp', section: 'ServerSettings', type: 'toggle', key: 'PvPStructureDecay', label: 'PvP Structure Decay', def: false },
    { tab: 'pvp', section: 'ServerSettings', type: 'toggle', key: 'PvPDinoDecay', label: 'PvP Dino Decay', def: false },
    { tab: 'pvp', section: 'ServerSettings', type: 'number', key: 'GlobalPoweredBatteryDurabilityDecreasePerSecond', label: 'Battery Durability Decrease/Sec', step: 0.1, def: 4.0 },

    // TRIBE
    { tab: 'tribe', section: 'ServerSettings', type: 'toggle', key: 'PreventTribeAlliances', label: 'Prevent Tribe Alliances', def: false },
    { tab: 'tribe', section: 'ServerSettings', type: 'toggle', key: 'AllowTribeAlliance', label: 'Allow Tribe Alliances', def: true },
    { tab: 'tribe', section: 'ServerSettings', type: 'toggle', key: 'AllowTribeWarfare', label: 'Allow Tribe Warfare', def: false },
    { tab: 'tribe', section: 'ServerSettings', type: 'number', key: 'MaxTribeLogs', label: 'Max Tribe Logs', def: 100 },
    { tab: 'tribe', section: 'ServerSettings', type: 'number', key: 'MaxNumberOfPlayersInTribe', label: 'Max Players per Tribe (0 = no limit)', def: 0 },

    // TRANSFER
    { tab: 'transfer', section: 'ServerSettings', type: 'number', key: 'MaxTributeDinos', label: 'Max Tribute Dinos', def: 20 },
    { tab: 'transfer', section: 'ServerSettings', type: 'number', key: 'MaxTributeItems', label: 'Max Tribute Items', def: 50 },
    { tab: 'transfer', section: 'ServerSettings', type: 'toggle', key: 'NoTributeDownloads', label: 'No Tribute Downloads', def: false },
    { tab: 'transfer', section: 'ServerSettings', type: 'toggle', key: 'PreventDownloadSurvivors', label: 'Prevent Download Survivors', def: false },
    { tab: 'transfer', section: 'ServerSettings', type: 'toggle', key: 'PreventDownloadItems', label: 'Prevent Download Items', def: false },
    { tab: 'transfer', section: 'ServerSettings', type: 'toggle', key: 'PreventDownloadDinos', label: 'Prevent Download Dinos', def: false },
    { tab: 'transfer', section: 'ServerSettings', type: 'toggle', key: 'PreventUploadSurvivors', label: 'Prevent Upload Survivors', def: false },
    { tab: 'transfer', section: 'ServerSettings', type: 'toggle', key: 'PreventUploadItems', label: 'Prevent Upload Items', def: false },
    { tab: 'transfer', section: 'ServerSettings', type: 'toggle', key: 'PreventUploadDinos', label: 'Prevent Upload Dinos', def: false },
    { tab: 'transfer', section: 'ServerSettings', type: 'toggle', key: 'CrossARKAllowForeignDinoDownloads', label: 'CrossARK Allow Foreign Dino Downloads', def: true },

    // ENVIRONMENT
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'DayCycleSpeedScale', label: 'Day Cycle Speed', step: 0.1, def: 1.0 },
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'DayTimeSpeedScale', label: 'Day Time Speed', step: 0.1, def: 1.0 },
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'NightTimeSpeedScale', label: 'Night Time Speed', step: 0.1, def: 1.0 },
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'SpoilingTimeMultiplier', label: 'Spoiling Time Multiplier', step: 0.1, def: 1.0 },
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'ItemDecompositionTimeMultiplier', label: 'Item Decomposition Time', step: 0.1, def: 1.0 },
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'CorpseDecompositionTimeMultiplier', label: 'Corpse Decomposition Time', step: 0.1, def: 1.0 },
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'CropGrowthSpeedMultiplier', label: 'Crop Growth Speed', step: 0.1, def: 1.0 },
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'CropDecaySpeedMultiplier', label: 'Crop Decay Speed', step: 0.1, def: 1.0 },
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'LayEggIntervalMultiplier', label: 'Lay Egg Interval', step: 0.1, def: 1.0 },
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'PoopIntervalMultiplier', label: 'Poop Interval', step: 0.1, def: 1.0 },
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'HairGrowthSpeedMultiplier', label: 'Hair Growth Speed', step: 0.1, def: 1.0 },
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'KillXPMultiplier', label: 'Kill XP Multiplier', step: 0.1, def: 1.0 },
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'HarvestXPMultiplier', label: 'Harvest XP Multiplier', step: 0.1, def: 1.0 },
    { tab: 'environment', section: 'ServerSettings', type: 'number', key: 'CraftXPMultiplier', label: 'Craft XP Multiplier', step: 0.1, def: 1.0 },

    // ADMIN
    { tab: 'admin', section: 'ServerSettings', type: 'text', key: 'AdminList', label: 'Admin Steam IDs', desc: 'Comma separated', def: '' },
    { tab: 'admin', section: 'ServerSettings', type: 'text', key: 'BadWordFilter', label: 'Bad Word Filter', desc: 'Comma separated', def: '' },
    { tab: 'admin', section: 'ServerSettings', type: 'toggle', key: 'EnableCreativeMode', label: 'Enable Creative Mode', def: false },
    { tab: 'admin', section: 'ServerSettings', type: 'toggle', key: 'ServerForceNoHUD', label: 'Force No HUD', def: false },
    { tab: 'admin', section: 'ServerSettings', type: 'number', key: 'KickIdlePlayerPeriod', label: 'Kick Idle Player Period (Secs)', def: 3600 },
    { tab: 'admin', section: 'ServerSettings', type: 'number', key: 'DestroyTamesOverLevelClamp', label: 'Destroy Tames Over Level Clamp', desc: '0 = disabled', def: 0 },
    { tab: 'admin', section: 'ServerSettings', type: 'toggle', key: 'UseSecureSpawnRules', label: 'Use Secure Spawn Rules', def: false },
    { tab: 'admin', section: 'ServerSettings', type: 'toggle', key: 'UseItemDupeCheck', label: 'Use Item Dupe Check', def: false },

    // ADVANCED
    { tab: 'advanced', section: 'ServerSettings', type: 'toggle', key: 'DisableWeatherFog', label: 'Disable Fog', def: false },
    { tab: 'advanced', section: 'ServerSettings', type: 'number', key: 'AutoSavePeriodMinutes', label: 'Auto-Save Period (Mins)', step: 1.0, def: 15.0 },
    { tab: 'advanced', section: 'ServerSettings', type: 'select', key: 'ActiveEvent', label: 'Active Event', desc: 'Predefined holiday events', options: [
      { label: 'None', value: '' },
      { label: 'Easter', value: 'Easter' },
      { label: 'Summer', value: 'Summer' },
      { label: 'Winter Wonderland', value: 'WinterWonderland' },
      { label: 'Fear Evolved (Halloween)', value: 'FearEvolved' },
      { label: 'Turkey Trial (Thanksgiving)', value: 'TurkeyTrial' },
      { label: 'Valentine', value: 'Valentine' },
      { label: 'Anniversary', value: 'Anniversary' }
    ], def: '' },
    { tab: 'advanced', section: 'ASM2', type: 'text', key: 'LauncherArgs', label: 'Custom Launcher Args', desc: 'Additional command line arguments', def: '' },
    { tab: 'advanced', section: 'ASM2', type: 'toggle', key: 'UseAllAvailableCores', label: 'Use All Cores', def: true },
    { tab: 'advanced', section: 'ASM2', type: 'toggle', key: 'UseLowMemory', label: 'Low Memory Mode', def: false },
    { tab: 'advanced', section: 'ASM2', type: 'toggle', key: 'NoBattlEye', label: 'Disable BattlEye (Launcher Arg)', def: false },
    { tab: 'advanced', section: 'ServerSettings', type: 'text', key: 'ActiveMods', label: 'Active Mods', desc: 'Comma-separated Workshop IDs', def: '' },
  ], []);

  const searchResults = useMemo(() => {
    if (!searchQuery) return [];
    const query = searchQuery.toLowerCase();
    return schema.filter(f => f.label.toLowerCase().includes(query) || f.key.toLowerCase().includes(query) || f.desc?.toLowerCase().includes(query));
  }, [searchQuery, schema]);

  const renderField = (field: VisualField) => {
    const val = getVal(field.section, field.key, field.def);
    const onChange = (nextVal: string) => setVal(field.section, field.key, nextVal);
    if (field.type === 'text') return <TextControl key={`${field.section}-${field.key}`} field={field} value={val} onChange={onChange} />;
    if (field.type === 'textarea') return <TextAreaControl key={`${field.section}-${field.key}`} field={field} value={val} onChange={onChange} />;
    if (field.type === 'number') return <NumberControl key={`${field.section}-${field.key}`} field={field} value={val} onChange={onChange} />;
    if (field.type === 'toggle') return <ToggleControl key={`${field.section}-${field.key}`} field={field} value={val} onChange={onChange} />;
    if (field.type === 'select') return <SelectControl key={`${field.section}-${field.key}`} field={field} value={val} onChange={onChange} />;
    return null;
  };

  if (activeTab === 'search') {
    return (
      <div className="theme-ase space-y-1">
        <h3 className="text-sm font-medium text-[var(--text-primary)] mb-4 border-b border-[var(--border)] pb-2">Search Results</h3>
        {searchResults.length > 0 ? searchResults.map(renderField) : (
          <p className="text-[var(--text-muted)] text-xs py-4">No settings found matching "{searchQuery}"</p>
        )}
      </div>
    );
  }

  return (
    <div className="theme-ase space-y-1">
      {schema.filter(f => f.tab === activeTab).map(renderField)}
    </div>
  );
}
