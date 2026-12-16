import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, Tag, X } from 'lucide-react';
import type { Company, Project } from '../../types';

interface ProjectMultiSelectProps {
  projects: Project[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  companies?: Company[];
  activeCompanyId?: string;
  compact?: boolean;
  placeholder?: string;
}

/** Mobile-friendly multi-select dropdown for assigning one or more projects to an expense. */
export const ProjectMultiSelect: React.FC<ProjectMultiSelectProps> = ({
  projects,
  selectedIds,
  onChange,
  companies = [],
  activeCompanyId,
  compact = false,
  placeholder = 'No Project (General Operations)',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [isOpen]);

  const companyCodeMap = useMemo(
    () => new Map(companies.map((c) => [c.id, c.code])),
    [companies]
  );

  const selectedProjects = useMemo(() => {
    const map = new Map(projects.map((p) => [p.id, p]));
    return selectedIds
      .map((id) => map.get(id))
      .filter((p): p is Project => Boolean(p));
  }, [projects, selectedIds]);

  const sortedAndFiltered = useMemo(() => {
    const term = query.trim().toLowerCase();
    const filtered = projects.filter((p) => {
      if (!term) return true;
      return (
        p.name.toLowerCase().includes(term) ||
        (p.code || '').toLowerCase().includes(term) ||
        (p.client_name || '').toLowerCase().includes(term)
      );
    });

    return [...filtered].sort((a, b) => {
      if (activeCompanyId) {
        const aMatch = a.company_id === activeCompanyId ? 0 : 1;
        const bMatch = b.company_id === activeCompanyId ? 0 : 1;
        if (aMatch !== bMatch) return aMatch - bMatch;
      }
      const aActive = a.status === 'active' ? 0 : 1;
      const bActive = b.status === 'active' ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return a.name.localeCompare(b.name);
    });
  }, [projects, query, activeCompanyId]);

  const toggleProject = (projectId: string) => {
    if (selectedIds.includes(projectId)) {
      onChange(selectedIds.filter((id) => id !== projectId));
    } else {
      onChange([...selectedIds, projectId]);
    }
  };

  const removeProject = (e: React.MouseEvent, projectId: string) => {
    e.stopPropagation();
    onChange(selectedIds.filter((id) => id !== projectId));
  };

  const triggerPadding = compact ? 'px-3 py-2' : 'px-3.5 py-2.5';

  return (
    <div ref={containerRef} className="w-full min-w-0">
      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`w-full min-w-0 bg-slate-950/70 border ${
          isOpen ? 'border-sky-500 ring-1 ring-sky-500/30' : 'border-slate-800 hover:border-slate-700'
        } rounded-xl ${triggerPadding} text-sm text-left text-white transition-colors flex items-center justify-between gap-2`}
        aria-expanded={isOpen}
      >
        <div className="min-w-0 flex-1 flex items-center gap-1.5 flex-wrap">
          {selectedProjects.length === 0 ? (
            <span className="text-slate-400 truncate">{placeholder}</span>
          ) : (
            selectedProjects.map((p) => (
              <span
                key={p.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-purple-500/15 border border-purple-500/30 text-purple-200 text-xs font-medium max-w-full"
              >
                <span className="truncate">
                  {p.name}
                  {p.code ? ` (${p.code})` : ''}
                </span>
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => removeProject(e, p.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onChange(selectedIds.filter((id) => id !== p.id));
                    }
                  }}
                  className="p-0.5 rounded hover:bg-purple-500/30 text-purple-300 hover:text-white shrink-0"
                  aria-label={`Remove ${p.name}`}
                >
                  <X className="w-3 h-3" />
                </span>
              </span>
            ))
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {selectedProjects.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-md bg-purple-500/20 text-purple-300 text-[10px] font-bold">
              {selectedProjects.length}
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
          />
        </div>
      </button>

      {/* Expandable Inline Selection Panel */}
      {isOpen && (
        <div className="mt-1.5 w-full bg-slate-950 border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden">
          {projects.length > 4 && (
            <div className="p-2 border-b border-slate-800/80 relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-4 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter projects..."
                className="w-full bg-slate-900 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>
          )}

          {/* General Operations / Clear Option */}
          <button
            type="button"
            onClick={() => onChange([])}
            className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 border-b border-slate-800/60 transition-colors ${
              selectedIds.length === 0
                ? 'bg-sky-500/10 text-sky-300 font-semibold'
                : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
            }`}
          >
            <span>{placeholder}</span>
            {selectedIds.length === 0 ? (
              <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            ) : (
              <span className="text-[11px] text-rose-300 hover:text-rose-200">Clear all</span>
            )}
          </button>

          {/* Project Checkbox Options */}
          <div className="max-h-52 overflow-y-auto divide-y divide-slate-800/40">
            {sortedAndFiltered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-slate-500">
                No matching projects found.
              </div>
            ) : (
              sortedAndFiltered.map((p) => {
                const isSelected = selectedIds.includes(p.id);
                const compCode = p.company_id ? companyCodeMap.get(p.company_id) : undefined;

                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => toggleProject(p.id)}
                    className={`w-full px-3 py-2.5 text-left text-xs flex items-center gap-2.5 transition-colors ${
                      isSelected
                        ? 'bg-purple-500/10 text-white'
                        : 'text-slate-300 hover:bg-slate-900/90'
                    }`}
                  >
                    <span
                      className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                        isSelected
                          ? 'bg-purple-500 border-purple-400 text-white'
                          : 'border-slate-600 bg-slate-900'
                      }`}
                    >
                      {isSelected && <Check className="w-3 h-3" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium truncate flex items-center gap-1.5">
                        <Tag className="w-3 h-3 text-purple-400 shrink-0" />
                        <span className="truncate">{p.name}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 flex items-center gap-2 mt-0.5">
                        {p.code && <span className="font-mono text-sky-400">{p.code}</span>}
                        {compCode && <span>• {compCode}</span>}
                        {p.status !== 'active' && (
                          <span className="uppercase text-amber-400">• {p.status}</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="px-3 py-2 bg-slate-900/80 border-t border-slate-800 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-400">
              {selectedIds.length === 0
                ? 'Tap projects to select one or more'
                : `${selectedIds.length} ${selectedIds.length === 1 ? 'project' : 'projects'} selected`}
            </span>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold transition-colors"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
