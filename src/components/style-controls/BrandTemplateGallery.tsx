import React, { useState, useEffect, useRef } from 'react';
import { BookmarkPlus, Download, Upload, Trash2, Edit3, Check, Sparkles, RefreshCw, X } from 'lucide-react';
import type { BrandTemplate } from '../../types';
import { hasCustomEyeColor } from '@/packages/core/config';
import type { QRConfig } from '@/packages/core/types';
import { PREBUILT_TEMPLATES } from '../../data/brandTemplates';
import {
  getStoredTemplates,
  saveCustomTemplate,
  updateCustomTemplate,
  deleteCustomTemplate,
  validateTemplateJson,
  deriveTemplateNameFromFilename,
  addImportedTemplate,
  isTemplateStorageAvailable,
  TEMPLATE_STORAGE_ERROR,
  exportTemplateToJson,
  applyTemplateToConfig,
  MAX_CUSTOM_TEMPLATES,
  MAX_TEMPLATE_FILE_BYTES,
} from '../../utils/brandTemplateManager';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { EmptyState } from '../ui/EmptyState';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Tooltip } from '../ui/Tooltip';
import { Modal } from '../ui/Modal';
import { TextAreaField } from '../ui/FormFields';
import { TextField } from '../ui/TextField';
import { useUndoToast } from '../../hooks/useUndoToast';

interface BrandTemplateGalleryProps {
  config: QRConfig;
  onChange: (updates: Partial<QRConfig>) => void;
}

export const BrandTemplateGallery: React.FC<BrandTemplateGalleryProps> = ({ config, onChange }) => {
  const notifyUndo = useUndoToast();
  const [activeTab, setActiveTab] = useState<'presets' | 'custom'>('presets');
  const [customTemplates, setCustomTemplates] = useState<BrandTemplate[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Modal states
  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveDescription, setSaveDescription] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);

  const [isRenameModalOpen, setIsRenameModalOpen] = useState(false);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameName, setRenameName] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<BrandTemplate | null>(null);

  // Feedback banner state
  const [feedback, setFeedback] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Focus fallback refs for delete confirmation
  const saveTemplateButtonRef = useRef<HTMLButtonElement>(null);
  const cardActionRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingDeleteFocusIdRef = useRef<string | null>(null);

  const [storageAvailable, setStorageAvailable] = useState(true);

  const clearFeedbackTimer = () => {
    if (feedbackTimerRef.current !== null) {
      clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
  };

  useEffect(() => {
    setStorageAvailable(isTemplateStorageAvailable());
    setCustomTemplates(getStoredTemplates());
  }, []);

  useEffect(() => {
    return () => {
      clearFeedbackTimer();
    };
  }, []);

  const dismissFeedback = () => {
    clearFeedbackTimer();
    setFeedback(null);
  };

  const showFeedback = (text: string, type: 'success' | 'error' = 'success') => {
    clearFeedbackTimer();
    setFeedback({ text, type });
    if (type === 'success') {
      feedbackTimerRef.current = setTimeout(() => {
        feedbackTimerRef.current = null;
        setFeedback(null);
      }, 4000);
    }
  };

  const handleApply = (template: BrandTemplate) => {
    const styleUpdates = applyTemplateToConfig(config, template.config);
    onChange(styleUpdates);
    setSelectedId(template.id);
    showFeedback(`Applied the "${template.name}" template.`);
    notifyUndo(`Applied "${template.name}"`);
  };

  const handleOpenSaveModal = () => {
    setSaveName('');
    setSaveDescription('');
    setSaveError(null);
    setIsSaveModalOpen(true);
  };

  const handleSaveSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaveError(null);
    const result = saveCustomTemplate(saveName, saveDescription, config);
    if (!result.success) {
      setSaveError(result.error || 'Failed to save template.');
      return;
    }
    setCustomTemplates(getStoredTemplates());
    setIsSaveModalOpen(false);
    if (result.template) {
      setSelectedId(result.template.id);
    }
    setActiveTab('custom');
    showFeedback(`Saved "${saveName}" to custom templates!`);
  };

  const handleOpenRenameModal = (template: BrandTemplate) => {
    setRenameId(template.id);
    setRenameName(template.name);
    setRenameError(null);
    setIsRenameModalOpen(true);
  };

  const handleRenameSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!renameId) return;
    setRenameError(null);
    const result = updateCustomTemplate(renameId, { name: renameName });
    if (!result.success) {
      setRenameError(result.error || 'Failed to rename template.');
      return;
    }
    setCustomTemplates(getStoredTemplates());
    setIsRenameModalOpen(false);
    setRenameId(null);
    showFeedback('Template renamed.');
  };

  const handleUpdateStyle = (template: BrandTemplate) => {
    const result = updateCustomTemplate(template.id, { config });
    if (!result.success) {
      showFeedback(result.error || 'Failed to update template.', 'error');
      return;
    }
    setCustomTemplates(getStoredTemplates());
    setSelectedId(template.id);
    showFeedback(`Updated "${template.name}" with the current style.`);
  };

  const handleOpenDeleteModal = (template: BrandTemplate) => {
    pendingDeleteFocusIdRef.current = null;
    setDeleteTarget(template);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    const deletedIndex = customTemplates.findIndex((item) => item.id === target.id);
    const success = deleteCustomTemplate(target.id);
    if (success) {
      const remaining = getStoredTemplates();
      if (remaining.length > 0) {
        const nextIndex = deletedIndex >= 0 ? Math.min(deletedIndex, remaining.length - 1) : 0;
        pendingDeleteFocusIdRef.current = remaining[nextIndex]?.id ?? null;
      } else {
        pendingDeleteFocusIdRef.current = null;
      }
      setCustomTemplates(remaining);
      if (selectedId === target.id) setSelectedId(null);
      showFeedback(`Deleted "${target.name}".`);
    } else {
      pendingDeleteFocusIdRef.current = null;
      showFeedback(TEMPLATE_STORAGE_ERROR, 'error');
    }
    setDeleteTarget(null);
  };

  const resolveDeleteFallbackFocus = (): HTMLElement | null => {
    const targetId = pendingDeleteFocusIdRef.current;
    if (targetId) {
      const cardAction = cardActionRefs.current.get(targetId);
      if (cardAction?.isConnected) {
        return cardAction;
      }
    }
    return saveTemplateButtonRef.current;
  };

  const handleExport = (template: BrandTemplate) => {
    exportTemplateToJson(template);
    showFeedback(`Exported "${template.name}" to JSON.`);
  };

  const processImportFile = (file: File) => {
    if (file.size > MAX_TEMPLATE_FILE_BYTES) {
      showFeedback('That file is too large to be a QRCraftly brand template (16 KB max).', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(event.target?.result ?? ''));
      } catch {
        showFeedback('Could not parse JSON file. Please ensure it is a valid template file.', 'error');
        return;
      }
      const validation = validateTemplateJson(parsed, deriveTemplateNameFromFilename(file.name));
      if (!validation.valid || !validation.template) {
        showFeedback(validation.error || 'Invalid template JSON file.', 'error');
        return;
      }

      const result = addImportedTemplate(validation.template);
      if (!result.success) {
        showFeedback(result.error, 'error');
        return;
      }
      setCustomTemplates(result.templates);
      setActiveTab('custom');
      setSelectedId(validation.template.id);
      const skipped = validation.skipped ?? 0;
      const skippedNote = skipped > 0 ? ` ${skipped} ${skipped === 1 ? 'setting' : 'settings'} could not be used.` : '';
      showFeedback(`Imported template "${validation.template.name}"!${skippedNote}`);
    };
    reader.readAsText(file);
  };

  const handleImportClick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) {
        processImportFile(file);
      }
    };
    input.click();
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-fg-muted">A template sets the pattern, colors and border in one tap. Colors below change only the colors.</p>

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle pb-3">
        <Button
          ref={saveTemplateButtonRef}
          variant="primary"
          size="sm"
          onClick={handleOpenSaveModal}
        >
          <BookmarkPlus className="size-4" aria-hidden="true" />
          <span>Save as template</span>
        </Button>

        <Button
          variant="outline"
          size="sm"
          onClick={handleImportClick}
        >
          <Upload className="size-4" aria-hidden="true" />
          <span>Import JSON</span>
        </Button>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        feedback.type === 'error' ? (
          <Alert variant="error" role="alert" onDismiss={dismissFeedback}>
            {feedback.text}
          </Alert>
        ) : (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-2 rounded-lg border border-accent-line bg-accent-soft px-3 py-2 text-sm font-medium text-accent-strong"
          >
            <span className="flex-1">{feedback.text}</span>
            <Button
              variant="ghost"
              iconOnly
              size="sm"
              onClick={dismissFeedback}
              className="-mt-1 -mr-1 ml-auto shrink-0"
              aria-label="Dismiss status message"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </div>
        )
      )}

      {/* Tab Switcher */}
      <SegmentedControl<'presets' | 'custom'>
        kind="tablist"
        label="Template collections"
        value={activeTab}
        onChange={setActiveTab}
        tabId={(tab) => `brand-templates-tab-${tab}`}
        controls={() => 'brand-templates-panel'}
        options={[
          { value: 'presets', label: `Ready-made (${PREBUILT_TEMPLATES.length})` },
          { value: 'custom', label: `My templates (${customTemplates.length}/${MAX_CUSTOM_TEMPLATES})` },
        ]}
      />

      {/* Gallery Cards Container */}
      <div
        id="brand-templates-panel"
        role="tabpanel"
        aria-labelledby={`brand-templates-tab-${activeTab}`}
        className="grid grid-cols-1 gap-3"
      >
        {(activeTab === 'presets' ? PREBUILT_TEMPLATES : customTemplates).map((template) => {
          const isSelected = selectedId === template.id;
          const bg = template.config.bgColor || '#ffffff';
          const fg = template.config.fgColor || '#000000';
          const customEyes = hasCustomEyeColor({
            fgColor: fg,
            eyeColor: template.config.eyeColor || fg,
            isCustomEyeColor: template.config.isCustomEyeColor,
            eyeFrameColor: template.config.eyeFrameColor,
            eyeBallColor: template.config.eyeBallColor,
          });
          const eyeFrame = customEyes ? (template.config.eyeFrameColor || template.config.eyeColor || fg) : fg;
          const borderColor = template.config.borderColor || fg;
          const hasBorder = template.config.isBorderEnabled;

          return (
            <div
              key={template.id}
              className={`group relative flex flex-col justify-between rounded-xl border p-3 transition-all ${
                isSelected
                  ? 'border-accent bg-accent-soft ring-2 ring-accent'
                  : 'border-line bg-surface hover:border-line'
              }`}
            >
              {/* Card Top: Swatch & Info */}
              <div className="flex items-start gap-3">
                {/* Visual Swatch */}
                <div
                  className="relative flex size-12 shrink-0 items-center justify-center rounded-lg border shadow-xs transition-transform group-hover:scale-105"
                  style={{
                    backgroundColor: bg,
                    borderColor: hasBorder ? borderColor : 'rgba(0,0,0,0.1)',
                    borderStyle: hasBorder ? template.config.borderStyle || 'solid' : 'solid',
                  }}
                  title={`Fg: ${fg}, Bg: ${bg}`}
                >
                  <div
                    className="flex size-7 flex-col justify-between rounded-sm p-0.5"
                    style={{ backgroundColor: fg }}
                  >
                    <div className="flex justify-between">
                      <div className="rounded-2xs size-1.5" style={{ backgroundColor: eyeFrame }} />
                      <div className="rounded-2xs size-1.5" style={{ backgroundColor: eyeFrame }} />
                    </div>
                    <div className="flex justify-start">
                      <div className="rounded-2xs size-1.5" style={{ backgroundColor: eyeFrame }} />
                    </div>
                  </div>
                </div>

                {/* Name & Metadata */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h4 className="text-sm leading-snug font-semibold text-fg">
                      {template.name}
                    </h4>
                    {isSelected && (
                      <Badge tone="brand">
                        <Check className="size-3" aria-hidden="true" /> Active
                      </Badge>
                    )}
                  </div>
                  {template.description && (
                    <p className="mt-0.5 text-xs text-fg-muted">
                      {template.description}
                    </p>
                  )}
                  <Badge className="mt-1 capitalize">{template.config.style || 'standard'}</Badge>
                </div>
              </div>

              {/* Card Bottom: Actions */}
              <div className="mt-3 flex items-center justify-between border-t border-line-subtle pt-2">
                <Button
                  ref={
                    !template.isPrebuilt
                      ? (el) => {
                          if (el) {
                            cardActionRefs.current.set(template.id, el);
                          } else {
                            cardActionRefs.current.delete(template.id);
                          }
                        }
                      : undefined
                  }
                  variant="secondary"
                  size="sm"
                  onClick={() => handleApply(template)}
                  aria-label={`Apply ${template.name} template`}
                >
                  Apply
                </Button>

                <div className="flex items-center gap-1">
                  {!template.isPrebuilt && (
                    <Tooltip content="Update with current style">
                      <Button
                        variant="ghost"
                        iconOnly
                        size="sm"
                        onClick={() => handleUpdateStyle(template)}
                        aria-label={`Update ${template.name} with current style`}
                      >
                        <RefreshCw className="size-4" aria-hidden="true" />
                      </Button>
                    </Tooltip>
                  )}

                  <Tooltip content="Export JSON">
                    <Button
                      variant="ghost"
                      iconOnly
                      size="sm"
                      onClick={() => handleExport(template)}
                      aria-label={`Export ${template.name} as JSON`}
                    >
                      <Download className="size-4" aria-hidden="true" />
                    </Button>
                  </Tooltip>

                  {!template.isPrebuilt && (
                    <>
                      <Tooltip content="Rename template">
                        <Button
                          variant="ghost"
                          iconOnly
                          size="sm"
                          onClick={() => handleOpenRenameModal(template)}
                          aria-label={`Rename ${template.name}`}
                        >
                          <Edit3 className="size-4" aria-hidden="true" />
                        </Button>
                      </Tooltip>
                      <Tooltip content="Delete template">
                        <Button
                          variant="danger"
                          iconOnly
                          size="sm"
                          onClick={() => handleOpenDeleteModal(template)}
                          aria-label={`Delete ${template.name}`}
                        >
                          <Trash2 className="size-4" aria-hidden="true" />
                        </Button>
                      </Tooltip>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {activeTab === 'custom' && customTemplates.length === 0 && (
          <EmptyState
            className="col-span-full"
            level={4}
            illustration={<Sparkles className="size-6" />}
            title={storageAvailable ? 'No custom templates saved yet.' : 'Custom templates are unavailable.'}
            body={
              storageAvailable
                ? 'Customize colors, patterns, and borders, then click "Save as template" or import a team JSON file.'
                : TEMPLATE_STORAGE_ERROR
            }
            action={
              storageAvailable ? (
                <Button variant="outline" size="sm" onClick={handleOpenSaveModal}>
                  Save Current Style
                </Button>
              ) : undefined
            }
          />
        )}
      </div>

      {/* Save Template Modal */}
      <Modal
        isOpen={isSaveModalOpen}
        onClose={() => setIsSaveModalOpen(false)}
        title="Save Brand Template"
      >
        <form onSubmit={handleSaveSubmit} className="space-y-4">
          <p className="text-xs text-fg-muted">
            Save your active visual settings (colors, pattern style, borders, logo configuration) as a reusable template.
          </p>

          <TextField
            label="Template Name"
            placeholder="e.g. Acme Corporate Teal"
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            maxLength={100}
            required
          />

          <TextAreaField
            id="template-description-input"
            label="Description (Optional)"
            rows={2}
            placeholder="e.g. Official brand colors for marketing campaigns"
            value={saveDescription}
            onChange={(e) => setSaveDescription(e.target.value)}
            maxLength={200}
          />

          {saveError && (
            <p className="text-xs font-medium text-danger" role="alert">
              {saveError}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setIsSaveModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" type="submit">
              Save Template
            </Button>
          </div>
        </form>
      </Modal>

      {/* Rename Template Modal */}
      <Modal
        isOpen={isRenameModalOpen}
        onClose={() => setIsRenameModalOpen(false)}
        title="Rename Template"
      >
        <form onSubmit={handleRenameSubmit} className="space-y-4">
          <TextField
            label="Template Name"
            value={renameName}
            onChange={(e) => setRenameName(e.target.value)}
            maxLength={100}
            required
          />

          {renameError && (
            <p className="text-xs font-medium text-danger" role="alert">
              {renameError}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setIsRenameModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" type="submit">
              Update Name
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete brand template?"
        closeLabel="Close delete confirmation"
        fallbackFocusTarget={resolveDeleteFallbackFocus}
      >
        <div className="space-y-4">
          <p className="text-sm text-fg-muted">
            {deleteTarget ? `Delete "${deleteTarget.name}"? This removes the saved template from this browser.` : ''}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="error" size="sm" onClick={handleConfirmDelete}>
              Delete template
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
