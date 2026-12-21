"use client";
import React, { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { DiagramEditorExportOptions } from './diagram-editor-inner-props';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';

type ExportFormat = DiagramEditorExportOptions['format'];

export function sanitizeExportBasename(raw: string): string {
  const s = raw
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  return s || 'diagram';
}

export interface PresentationSlidesExportInfo {
  /** Deck slide count; slide 1 is the main diagram, then further slides in order. */
  totalSlides: number;
  tabName: string;
  /** 1-based index of the slide currently open in the editor (same numbering as `-1.png`, `-2.png`, …). */
  activeSlideNumber: number;
}

interface ExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialFormat?: ExportFormat;
  /** Show slide choices for PNG and PowerPoint when the deck has multiple slides. */
  presentationSlides?: PresentationSlidesExportInfo | null;
  /** When true, items are selected on the canvas; show a "selection only" option. */
  hasSelection?: boolean;
  onExport: (options: DiagramEditorExportOptions) => Promise<void>;
}

const DEFAULT_GIF_DURATION_SECONDS = 3;
const DEFAULT_GIF_FPS = 15;
const MIN_GIF_DURATION_SECONDS = 1;
const MAX_GIF_DURATION_SECONDS = 30;
const MIN_GIF_FPS = 1;
const MAX_GIF_FPS = 30;
const MAX_GIF_FRAMES = 300;

type SlideScope = 'all' | 'range' | 'single' | 'current';

export function ExportDialog({
  open,
  onOpenChange,
  initialFormat = 'png',
  presentationSlides = null,
  hasSelection = false,
  onExport,
}: ExportDialogProps) {
  const [format, setFormat] = useState<ExportFormat>(initialFormat);
  const [backgroundColor, setBackgroundColor] = useState<'transparent' | 'white' | 'dark'>('white');
  const [quality, setQuality] = useState<'low' | 'medium' | 'high'>('medium');
  const [gifDurationSeconds, setGifDurationSeconds] = useState<number>(DEFAULT_GIF_DURATION_SECONDS);
  const [gifFps, setGifFps] = useState<number>(DEFAULT_GIF_FPS);
  const [pptxMode, setPptxMode] = useState<'picture' | 'items'>('picture');
  const [progress, setProgress] = useState('');
  const [isExporting, setIsExporting] = useState(false);
  const [selectionOnly, setSelectionOnly] = useState(false);
  const [slideScope, setSlideScope] = useState<SlideScope>('all');
  const [rangeFrom, setRangeFrom] = useState(1);
  const [rangeTo, setRangeTo] = useState(1);
  const [singleSlide, setSingleSlide] = useState(1);

  const showSlideScope =
    (format === 'pptx' || format === 'html' || (format === 'png' && !selectionOnly)) &&
    presentationSlides !== null &&
    presentationSlides.totalSlides >= 2;

  React.useEffect(() => {
    if (open) {
      setFormat(initialFormat);
      const dark = document.documentElement.classList.contains('dark');
      setBackgroundColor(initialFormat === 'gif' && dark ? 'dark' : 'white');
      setSelectionOnly(hasSelection);
    }
  }, [open, initialFormat, hasSelection]);

  const slideCount = presentationSlides?.totalSlides;
  React.useEffect(() => {
    if (!open || !slideCount) return;
    setRangeFrom(1);
    setRangeTo(slideCount);
    setSingleSlide(1);
    setSlideScope('all');
  }, [open, slideCount, presentationSlides?.tabName]);

  const gifFrameCount = Math.round(gifDurationSeconds * gifFps);
  const gifExceedsFrameLimit = gifFrameCount > MAX_GIF_FRAMES;
  const maxDurationAtCurrentFps = Math.max(MIN_GIF_DURATION_SECONDS, Math.floor(MAX_GIF_FRAMES / Math.max(MIN_GIF_FPS, gifFps)));
  const maxFpsAtCurrentDuration = Math.max(MIN_GIF_FPS, Math.floor(MAX_GIF_FRAMES / Math.max(MIN_GIF_DURATION_SECONDS, gifDurationSeconds)));

  const slideError = (() => {
    if (!showSlideScope || !presentationSlides) return null;
    const max = presentationSlides.totalSlides;
    if (slideScope === 'single') {
      if (!Number.isFinite(singleSlide) || singleSlide < 1 || singleSlide > max) {
        return `Slide must be between 1 and ${max}.`;
      }
    }
    if (slideScope === 'current') {
      const cur = presentationSlides.activeSlideNumber;
      if (!Number.isFinite(cur) || cur < 1 || cur > max) {
        return `Current slide must be between 1 and ${max}.`;
      }
    }
    if (slideScope === 'range') {
      const a = Math.round(rangeFrom);
      const b = Math.round(rangeTo);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return 'Enter valid slide numbers.';
      if (a < 1 || b < 1 || a > max || b > max) return `Slides must be between 1 and ${max}.`;
      if (a > b) return 'The first slide must be less than or equal to the last.';
    }
    return null;
  })();

  const handleExport = async () => {
    if (format === 'gif' && gifExceedsFrameLimit) {
      return;
    }
    if (showSlideScope && slideError) {
      return;
    }

    setProgress('');
    setIsExporting(true);
    try {
      const basename = presentationSlides ? sanitizeExportBasename(presentationSlides.tabName) : undefined;

      let slideNumbers: number[] | undefined;
      if (showSlideScope && presentationSlides) {
        const max = presentationSlides.totalSlides;
        if (slideScope === 'all') {
          slideNumbers = Array.from({ length: max }, (_, i) => i + 1);
        } else if (slideScope === 'range') {
          const a = Math.round(rangeFrom);
          const b = Math.round(rangeTo);
          const lo = Math.min(a, b);
          const hi = Math.max(a, b);
          slideNumbers = [];
          for (let i = lo; i <= hi; i++) {
            slideNumbers.push(i);
          }
        } else if (slideScope === 'current') {
          slideNumbers = [Math.round(presentationSlides.activeSlideNumber)];
        } else {
          slideNumbers = [Math.round(singleSlide)];
        }
      }

      await onExport({
        format,
        backgroundColor,
        quality,
        fps: format === 'gif' ? gifFps : undefined,
        durationSeconds: format === 'gif' ? gifDurationSeconds : undefined,
        slideNumbers,
        exportBasename: basename,
        pptxMode: format === 'pptx' ? pptxMode : undefined,
        onSlideProgress: (current, total) => setProgress(`Slide ${current} of ${total}…`),
        selectionOnly: format === 'png' && hasSelection && selectionOnly ? true : undefined,
      });
      onOpenChange(false);
    } catch (error) {
      console.error('Export failed:', error);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={isExporting ? undefined : onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Export {format === 'pptx' ? 'PowerPoint' : format.toUpperCase()}</DialogTitle>
          <DialogDescription>
            {format === 'html'
              ? 'Save one animated HTML file. Icons link automatically to this installation. Viewers need access to the image hosts.'
              : format === 'pptx'
                ? 'Create a widescreen .pptx file. Animations and transitions are omitted.'
                : showSlideScope
                  ? `Export slide(s) as PNG. Files are named ${sanitizeExportBasename(presentationSlides?.tabName ?? 'diagram')}-1.png, …`
                  : `Export the current viewport as a ${format.toUpperCase()} image`}
          </DialogDescription>
        </DialogHeader>
        <fieldset disabled={isExporting} className="min-w-0 space-y-5 py-2">
          <div className="space-y-3">
            <Label>Format</Label>
            <RadioGroup value={format} onValueChange={(value) => setFormat(value as ExportFormat)}>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="png" id="fmt-png" />
                <Label htmlFor="fmt-png" className="font-normal cursor-pointer">PNG (static)</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="gif" id="fmt-gif" />
                <Label htmlFor="fmt-gif" className="font-normal cursor-pointer">GIF (animated)</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="pptx" id="fmt-pptx" />
                <Label htmlFor="fmt-pptx" className="font-normal cursor-pointer">PowerPoint (.pptx)</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="html" id="fmt-html" />
                <Label htmlFor="fmt-html" className="font-normal cursor-pointer">HTML (.html)</Label>
              </div>
            </RadioGroup>
          </div>
          {format === 'pptx' && (
            <div className="space-y-3">
              <Label>Slide content</Label>
              <RadioGroup value={pptxMode} onValueChange={(v) => setPptxMode(v as typeof pptxMode)}>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="picture" id="pptx-picture" />
                  <Label htmlFor="pptx-picture" className="font-normal cursor-pointer">Match appearance</Label>
                </div>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="items" id="pptx-items" />
                  <Label htmlFor="pptx-items" className="font-normal cursor-pointer">Editable items</Label>
                </div>
              </RadioGroup>
              <p className="text-xs text-muted-foreground">
                {pptxMode === 'picture'
                  ? 'Each slide is a single picture, preserving the diagram layout and styles.'
                  : 'Edit plain text and basic shapes. Icons and gradients move as pictures. Frosted glass keeps its original backdrop. Connections stay fixed behind items.'}
              </p>
            </div>
          )}
          {showSlideScope && presentationSlides && (
            <div className="space-y-3 rounded-md border p-3">
              <Label>Slides ({format.toUpperCase()})</Label>
              <p className="text-xs text-muted-foreground">
                Slides are numbered 1–{presentationSlides.totalSlides} in deck order (slide 1 is the main diagram).
              </p>
              <RadioGroup value={slideScope} onValueChange={(v) => setSlideScope(v as SlideScope)}>
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="all" id="png-all" />
                  <Label htmlFor="png-all" className="font-normal cursor-pointer">All slides</Label>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                  <RadioGroupItem value="range" id="png-range" />
                  <Label htmlFor="png-range" className="font-normal cursor-pointer shrink-0">Range</Label>
                  {slideScope === 'range' && (
                    <>
                      <span className="inline-flex items-center gap-1.5">
                        <Label htmlFor="png-from" className="text-xs text-muted-foreground whitespace-nowrap">From</Label>
                        <Input
                          id="png-from"
                          className="h-8 w-[4.25rem]"
                          type="number"
                          min={1}
                          max={presentationSlides.totalSlides}
                          value={rangeFrom}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isNaN(v)) return;
                            setRangeFrom(v);
                          }}
                        />
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Label htmlFor="png-to" className="text-xs text-muted-foreground whitespace-nowrap">To</Label>
                        <Input
                          id="png-to"
                          className="h-8 w-[4.25rem]"
                          type="number"
                          min={1}
                          max={presentationSlides.totalSlides}
                          value={rangeTo}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isNaN(v)) return;
                            setRangeTo(v);
                          }}
                        />
                      </span>
                    </>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <RadioGroupItem value="single" id="png-single" />
                    <Label htmlFor="png-single" className="font-normal cursor-pointer shrink-0">Single slide</Label>
                    {slideScope === 'single' && (
                      <span className="inline-flex items-center gap-1.5">
                        <Label htmlFor="png-one" className="text-xs text-muted-foreground whitespace-nowrap">#</Label>
                        <Input
                          id="png-one"
                          className="h-8 w-[4.25rem]"
                          type="number"
                          min={1}
                          max={presentationSlides.totalSlides}
                          value={singleSlide}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isNaN(v)) return;
                            setSingleSlide(v);
                          }}
                        />
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-x-2">
                    <RadioGroupItem value="current" id="png-current" />
                    <Label htmlFor="png-current" className="font-normal cursor-pointer">
                      Current slide
                      <span className="text-muted-foreground font-normal">
                        {' '}(#{presentationSlides.activeSlideNumber})
                      </span>
                    </Label>
                  </div>
                </div>
              </RadioGroup>
              {slideError && (
                <p className="text-sm text-destructive">{slideError}</p>
              )}
            </div>
          )}
          {hasSelection && format === 'png' && !showSlideScope && (
            <div className="flex items-center space-x-2 rounded-md border p-3">
              <input
                type="checkbox"
                id="selection-only"
                checked={selectionOnly}
                onChange={(e) => setSelectionOnly(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300"
              />
              <Label htmlFor="selection-only" className="font-normal cursor-pointer">
                Selected items only
              </Label>
            </div>
          )}
          <div className="space-y-3" hidden={format === 'pptx' || format === 'html'}>
            <Label>Background</Label>
            <RadioGroup value={backgroundColor} onValueChange={(value) => setBackgroundColor(value as 'transparent' | 'white' | 'dark')}>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="white" id="white" />
                <Label htmlFor="white" className="font-normal cursor-pointer">White</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="dark" id="dark" />
                <Label htmlFor="dark" className="font-normal cursor-pointer">Dark</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="transparent" id="transparent" />
                <Label htmlFor="transparent" className="font-normal cursor-pointer">Transparent</Label>
              </div>
            </RadioGroup>
          </div>
          <div className="space-y-3" hidden={format === 'html'}>
            <Label>Quality</Label>
            <RadioGroup value={quality} onValueChange={(value) => setQuality(value as 'low' | 'medium' | 'high')}>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="low" id="low" />
                <Label htmlFor="low" className="font-normal cursor-pointer">Low (1x) - Smaller file size</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="medium" id="medium" />
                <Label htmlFor="medium" className="font-normal cursor-pointer">Medium (2x) - Balanced</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="high" id="high" />
                <Label htmlFor="high" className="font-normal cursor-pointer">High (4x) - Best quality</Label>
              </div>
            </RadioGroup>
          </div>
          {format === 'gif' && (
            <div className="space-y-4 border rounded-md p-3">
              <div className="space-y-2">
                <Label htmlFor="gif-duration-seconds">Duration (seconds)</Label>
                <Input
                  id="gif-duration-seconds"
                  type="number"
                  min={MIN_GIF_DURATION_SECONDS}
                  max={MAX_GIF_DURATION_SECONDS}
                  step={1}
                  value={gifDurationSeconds}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    if (Number.isNaN(value)) return;
                    setGifDurationSeconds(Math.max(MIN_GIF_DURATION_SECONDS, Math.min(MAX_GIF_DURATION_SECONDS, Math.round(value))));
                  }}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="gif-fps">Frame rate (frames/second)</Label>
                <Input
                  id="gif-fps"
                  type="number"
                  min={MIN_GIF_FPS}
                  max={MAX_GIF_FPS}
                  step={1}
                  value={gifFps}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    if (Number.isNaN(value)) return;
                    setGifFps(Math.max(MIN_GIF_FPS, Math.min(MAX_GIF_FPS, Math.round(value))));
                  }}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Total frames: {gifFrameCount} / {MAX_GIF_FRAMES}
              </p>
              {gifExceedsFrameLimit && (
                <p className="text-sm text-destructive">
                  Values are too large for GIF export. Reduce to at most {maxDurationAtCurrentFps}s at {gifFps} fps, or at most {maxFpsAtCurrentDuration} fps at {gifDurationSeconds}s.
                </p>
              )}
            </div>
          )}
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isExporting}>
            Cancel
          </Button>
          <Button
            onClick={handleExport}
            disabled={isExporting || (format === 'gif' && gifExceedsFrameLimit) || Boolean(showSlideScope && slideError)}
          >
            {isExporting ? progress || 'Exporting...' : 'Export'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
