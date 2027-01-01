import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  Info,
  ChevronLeft,
  ChevronRight,
  Trash2,
  MapPin,
  Calendar,
  Lock,
  Globe,
  Pencil,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Download,
  Loader2,
} from 'lucide-react';
import { safeFormatDate } from '../../utils/dateUtils';

const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
const ZOOM_STEP = 0.5;
const DOUBLE_CLICK_ZOOM = 2.5;
const AUTO_HIDE_DELAY_MS = 1000;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const getTouchDistance = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
const getTouchMidpoint = (t1, t2) => ({
  x: (t1.clientX + t2.clientX) / 2,
  y: (t1.clientY + t2.clientY) / 2,
});

export const FullScreenImageViewer = ({
  photos = [],
  initialIndex = 0,
  isOpen = false,
  onClose,
  onDelete,
  onEdit,
  onDownload,
  onVisibilityChange,
}) => {
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [showInfo, setShowInfo] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isHoveringControls, setIsHoveringControls] = useState(false);
  const [scale, setScale] = useState(MIN_ZOOM);
  const [translate, setTranslate] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);

  const containerRef = useRef(null);
  const imgRef = useRef(null);
  const scaleRef = useRef(scale);
  const translateRef = useRef(translate);
  const dragStartRef = useRef(null);
  const pinchStartRef = useRef(null);
  const touchPanStartRef = useRef(null);
  const wheelTimeoutRef = useRef(null);
  const hideTimerRef = useRef(null);
  const clickToggleTimerRef = useRef(null);
  const didDragRef = useRef(false);

  useEffect(() => {
    scaleRef.current = scale;
  }, [scale]);

  useEffect(() => {
    translateRef.current = translate;
  }, [translate]);

  const clampTranslate = useCallback((nextTranslate, nextScale) => {
    const container = containerRef.current;
    if (!container || nextScale <= MIN_ZOOM) return { x: 0, y: 0 };
    const rect = container.getBoundingClientRect();
    const imgRect = imgRef.current?.getBoundingClientRect();
    const baseWidth = imgRect ? imgRect.width / scaleRef.current : rect.width;
    const baseHeight = imgRect ? imgRect.height / scaleRef.current : rect.height;
    const maxX = Math.max(0, ((baseWidth * nextScale) - rect.width) / 2);
    const maxY = Math.max(0, ((baseHeight * nextScale) - rect.height) / 2);
    // Allow generous panning based on scaled image bounds when image is zoomed past fit
    const fallbackMaxX = (baseWidth * (nextScale - 1)) / 2;
    const fallbackMaxY = (baseHeight * (nextScale - 1)) / 2;
    const boundX = Math.max(maxX, fallbackMaxX);
    const boundY = Math.max(maxY, fallbackMaxY);
    return {
      x: clamp(nextTranslate.x, -boundX, boundX),
      y: clamp(nextTranslate.y, -boundY, boundY),
    };
  }, []);

  const resetZoom = useCallback(() => {
    setScale(MIN_ZOOM);
    setTranslate({ x: 0, y: 0 });
    setIsDragging(false);
    setIsInteracting(false);
  }, []);

  const applyZoomAtPoint = useCallback(
    (targetScale, clientX, clientY, immediate = false) => {
      const clampedScale = clamp(targetScale, MIN_ZOOM, MAX_ZOOM);
      if (clampedScale <= MIN_ZOOM + 0.01) {
        if (immediate) setIsInteracting(true);
        setScale(MIN_ZOOM);
        setTranslate({ x: 0, y: 0 });
        return;
      }

      const prevScale = scaleRef.current;
      const prevTranslate = translateRef.current;
      const container = containerRef.current;

      if (container && clientX != null && clientY != null) {
        const rect = container.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const offsetX = clientX - centerX;
        const offsetY = clientY - centerY;
        const ratio = clampedScale / prevScale;
        const nextTranslate = {
          x: (prevTranslate.x - offsetX) * ratio + offsetX,
          y: (prevTranslate.y - offsetY) * ratio + offsetY,
        };
        if (immediate) setIsInteracting(true);
        setScale(clampedScale);
        setTranslate(clampTranslate(nextTranslate, clampedScale));
      } else {
        const ratio = clampedScale / prevScale;
        const nextTranslate = {
          x: prevTranslate.x * ratio,
          y: prevTranslate.y * ratio,
        };
        if (immediate) setIsInteracting(true);
        setScale(clampedScale);
        setTranslate(clampTranslate(nextTranslate, clampedScale));
      }
    },
    [clampTranslate]
  );

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHideControls = useCallback(() => {
    clearHideTimer();
    if (!isOpen || showInfo || isDownloading || isHoveringControls) return;
    hideTimerRef.current = setTimeout(() => {
      setControlsVisible(false);
    }, AUTO_HIDE_DELAY_MS);
  }, [clearHideTimer, isOpen, showInfo, isDownloading, isHoveringControls]);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    scheduleHideControls();
  }, [scheduleHideControls]);

  useEffect(() => {
    if (!isOpen) {
      clearHideTimer();
      setIsHoveringControls(false);
      setControlsVisible(true);
      if (clickToggleTimerRef.current) {
        clearTimeout(clickToggleTimerRef.current);
        clickToggleTimerRef.current = null;
      }
      return;
    }
    if (showInfo || isDownloading || isHoveringControls) {
      clearHideTimer();
      setControlsVisible(true);
    } else if (controlsVisible) {
      scheduleHideControls();
    }
    return clearHideTimer;
  }, [isOpen, showInfo, isDownloading, isHoveringControls, controlsVisible, clearHideTimer, scheduleHideControls]);

  useEffect(() => {
    setCurrentIndex(initialIndex);
  }, [initialIndex, isOpen]);

  // Reset zoom and reveal controls when switching photos or closing/opening
  useEffect(() => {
    resetZoom();
    if (isOpen) {
      revealControls();
    }
  }, [currentIndex, isOpen, resetZoom, revealControls]);

  // Non-passive wheel listener for smooth cursor-anchored zoom
  useEffect(() => {
    const container = containerRef.current;
    if (!isOpen || !container) return;

    const handleWheel = (e) => {
      e.preventDefault();
      const delta = -e.deltaY;
      const factor = Math.exp(delta * 0.0025);
      const nextScale = clamp(scaleRef.current * factor, MIN_ZOOM, MAX_ZOOM);
      applyZoomAtPoint(nextScale, e.clientX, e.clientY, true);

      if (wheelTimeoutRef.current) clearTimeout(wheelTimeoutRef.current);
      wheelTimeoutRef.current = setTimeout(() => {
        setIsInteracting(false);
      }, 120);
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', handleWheel);
      if (wheelTimeoutRef.current) clearTimeout(wheelTimeoutRef.current);
    };
  }, [isOpen, applyZoomAtPoint]);

  // Handle keyboard navigation, zoom shortcuts & escape key
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e) => {
      revealControls();
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && currentIndex > 0) setCurrentIndex(prev => prev - 1);
      if (e.key === 'ArrowRight' && currentIndex < photos.length - 1) setCurrentIndex(prev => prev + 1);
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setIsInteracting(false);
        applyZoomAtPoint(scaleRef.current + ZOOM_STEP);
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setIsInteracting(false);
        applyZoomAtPoint(scaleRef.current - ZOOM_STEP);
      }
      if (e.key === '0') {
        e.preventDefault();
        resetZoom();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, currentIndex, photos.length, onClose, applyZoomAtPoint, resetZoom, revealControls]);

  const handleImageClick = () => {
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }
    if (clickToggleTimerRef.current) {
      clearTimeout(clickToggleTimerRef.current);
      clickToggleTimerRef.current = null;
    }
    clickToggleTimerRef.current = setTimeout(() => {
      clickToggleTimerRef.current = null;
      setControlsVisible((prev) => {
        const next = !prev;
        if (next) scheduleHideControls();
        else clearHideTimer();
        return next;
      });
    }, 220);
  };

  const handleDoubleClick = (e) => {
    if (clickToggleTimerRef.current) {
      clearTimeout(clickToggleTimerRef.current);
      clickToggleTimerRef.current = null;
    }
    revealControls();
    setIsInteracting(false);
    if (scaleRef.current > MIN_ZOOM + 0.01) {
      resetZoom();
    } else {
      applyZoomAtPoint(DOUBLE_CLICK_ZOOM, e.clientX, e.clientY, false);
    }
  };

  const handleMouseDown = (e) => {
    didDragRef.current = false;
    if (e.button !== 0 || scaleRef.current <= MIN_ZOOM + 0.01) return;
    e.preventDefault();
    setIsDragging(true);
    setIsInteracting(true);
    dragStartRef.current = {
      x: e.clientX - translateRef.current.x,
      y: e.clientY - translateRef.current.y,
    };
  };

  const handleMouseMove = (e) => {
    if (isDragging && dragStartRef.current) {
      didDragRef.current = true;
      const nextTranslate = {
        x: e.clientX - dragStartRef.current.x,
        y: e.clientY - dragStartRef.current.y,
      };
      setTranslate(clampTranslate(nextTranslate, scaleRef.current));
    }
  };

  const handleMouseUp = () => {
    if (!isDragging) return;
    setIsDragging(false);
    setIsInteracting(false);
    dragStartRef.current = null;
  };

  const handleTouchStart = (e) => {
    if (e.touches.length === 2) {
      const [t1, t2] = e.touches;
      pinchStartRef.current = {
        distance: getTouchDistance(t1, t2),
        midpoint: getTouchMidpoint(t1, t2),
        scale: scaleRef.current,
        translate: translateRef.current,
      };
      touchPanStartRef.current = null;
      setIsInteracting(true);
    } else if (e.touches.length === 1 && scaleRef.current > MIN_ZOOM + 0.01) {
      const t = e.touches[0];
      touchPanStartRef.current = {
        x: t.clientX - translateRef.current.x,
        y: t.clientY - translateRef.current.y,
      };
      setIsInteracting(true);
    }
  };

  const handleTouchMove = (e) => {
    if (e.touches.length === 2 && pinchStartRef.current) {
      e.preventDefault();
      const [t1, t2] = e.touches;
      const dist = getTouchDistance(t1, t2);
      const midpoint = getTouchMidpoint(t1, t2);
      const start = pinchStartRef.current;
      const nextScale = clamp(start.scale * (dist / start.distance), MIN_ZOOM, MAX_ZOOM);

      const container = containerRef.current;
      if (container && nextScale > MIN_ZOOM + 0.01) {
        const rect = container.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const startOffsetX = start.midpoint.x - centerX;
        const startOffsetY = start.midpoint.y - centerY;
        const ratio = nextScale / start.scale;
        const panX = midpoint.x - start.midpoint.x;
        const panY = midpoint.y - start.midpoint.y;
        const nextTranslate = {
          x: (start.translate.x - startOffsetX) * ratio + startOffsetX + panX,
          y: (start.translate.y - startOffsetY) * ratio + startOffsetY + panY,
        };
        setScale(nextScale);
        setTranslate(clampTranslate(nextTranslate, nextScale));
      } else {
        setScale(MIN_ZOOM);
        setTranslate({ x: 0, y: 0 });
      }
    } else if (e.touches.length === 1 && touchPanStartRef.current && scaleRef.current > MIN_ZOOM + 0.01) {
      e.preventDefault();
      const t = e.touches[0];
      const nextTranslate = {
        x: t.clientX - touchPanStartRef.current.x,
        y: t.clientY - touchPanStartRef.current.y,
      };
      setTranslate(clampTranslate(nextTranslate, scaleRef.current));
    }
  };

  const handleTouchEnd = () => {
    pinchStartRef.current = null;
    touchPanStartRef.current = null;
    setIsInteracting(false);
  };

  if (!isOpen || photos.length === 0) return null;

  const currentPhoto = photos[currentIndex];
  if (!currentPhoto) return null;

  const imageUrl = currentPhoto.photoUrl || currentPhoto.url || currentPhoto.localUri;
  const formattedDate = currentPhoto.takenAt
    ? safeFormatDate(currentPhoto.takenAt, 'PPP p', null)
    : null;
  const hasCoords =
    currentPhoto.location?.latitude != null && currentPhoto.location?.longitude != null;
  const locationText =
    currentPhoto.location?.locationName ||
    (hasCoords
      ? `${Number(currentPhoto.location.latitude).toFixed(4)}, ${Number(currentPhoto.location.longitude).toFixed(4)}`
      : null);

  return (
    <div
      onMouseMove={revealControls}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 backdrop-blur-md animate-in fade-in duration-200"
    >
      {/* Top Controls Bar */}
      <div
        onMouseEnter={() => setIsHoveringControls(true)}
        onMouseLeave={() => setIsHoveringControls(false)}
        className={`absolute top-0 left-0 right-0 z-10 flex items-center justify-between gap-3 p-4 bg-gradient-to-b from-black/70 to-transparent text-white transition-opacity duration-300 ${
          controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onClose}
            className="p-2.5 rounded-full bg-white/10 hover:bg-white/20 transition-colors backdrop-blur-sm flex-shrink-0"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
          {currentPhoto.name && (
            <span className="text-sm font-medium truncate text-white/90 hidden sm:inline">
              {currentPhoto.name}
            </span>
          )}
        </div>

        <div className="text-sm font-semibold tracking-wide flex-shrink-0">
          {currentIndex + 1} / {photos.length}
        </div>

        <div className="flex items-center justify-end gap-2 min-w-[2.75rem]">
          {currentPhoto.visibility && (
            <span className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-full bg-white/10 backdrop-blur-sm font-medium border border-white/10">
              {currentPhoto.visibility === 'PUBLIC' ? (
                <Globe className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span className="hidden sm:inline">{currentPhoto.visibility}</span>
            </span>
          )}
        </div>
      </div>

      {/* Main Image Display */}
      <div
        ref={containerRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        className={`relative flex items-center justify-center w-full h-full p-4 select-none overflow-hidden touch-none ${
          scale > MIN_ZOOM + 0.01
            ? isDragging
              ? 'cursor-grabbing'
              : 'cursor-grab'
            : 'cursor-zoom-in'
        }`}
      >
        <img
          ref={imgRef}
          src={imageUrl}
          alt={currentPhoto.name || 'Photo'}
          draggable={false}
          onClick={handleImageClick}
          onDoubleClick={handleDoubleClick}
          style={{
            transform: `translate3d(${translate.x}px, ${translate.y}px, 0) scale(${scale})`,
            transformOrigin: 'center center',
          }}
          className={`max-h-[85vh] max-w-[90vw] object-contain rounded-lg shadow-2xl will-change-transform ${
            isInteracting ? 'transition-none' : 'transition-transform duration-200 ease-out'
          }`}
        />

        {/* Previous Button */}
        {currentIndex > 0 && (
          <button
            onClick={() => setCurrentIndex(prev => prev - 1)}
            onMouseEnter={() => setIsHoveringControls(true)}
            onMouseLeave={() => setIsHoveringControls(false)}
            className={`absolute left-4 top-1/2 -translate-y-1/2 z-10 p-3 rounded-full bg-white/15 hover:bg-white/30 text-white backdrop-blur-md transition-all active:scale-95 duration-300 ${
              controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
            aria-label="Previous Photo"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}

        {/* Next Button */}
        {currentIndex < photos.length - 1 && (
          <button
            onClick={() => setCurrentIndex(prev => prev + 1)}
            onMouseEnter={() => setIsHoveringControls(true)}
            onMouseLeave={() => setIsHoveringControls(false)}
            className={`absolute right-4 top-1/2 -translate-y-1/2 z-10 p-3 rounded-full bg-white/15 hover:bg-white/30 text-white backdrop-blur-md transition-all active:scale-95 duration-300 ${
              controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
            aria-label="Next Photo"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </div>

      {/* Info Overlay Panel */}
      {showInfo && (
        <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-10 w-[calc(100%-2rem)] max-w-md p-5 rounded-2xl bg-black/80 backdrop-blur-xl border border-white/15 text-white shadow-2xl animate-in slide-in-from-bottom-5">
          <div className="flex items-center justify-between mb-3 border-b border-white/10 pb-2">
            <h3 className="font-bold text-base truncate pr-2">{currentPhoto.name || 'Photo Info'}</h3>
            {currentPhoto.visibility && (
              <span className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-full bg-white/15 font-medium">
                {currentPhoto.visibility === 'PUBLIC' && <Globe className="w-3.5 h-3.5 text-emerald-400" />}
                {currentPhoto.visibility === 'PRIVATE' && <Lock className="w-3.5 h-3.5 text-amber-400" />}
                {currentPhoto.visibility}
              </span>
            )}
          </div>

          <div className="space-y-2 text-sm text-neutral-300">
            {formattedDate && (
              <div className="flex items-center gap-2 flex-wrap">
                <Calendar className="w-4 h-4 text-pinpic-coral flex-shrink-0" />
                <span>{formattedDate}</span>
                {currentPhoto.isDateEdited && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30">
                    Edited by user
                  </span>
                )}
              </div>
            )}
            {locationText ? (
              <div className="flex items-center gap-2 flex-wrap">
                <MapPin className="w-4 h-4 text-pinpic-teal flex-shrink-0" />
                <span className="truncate">{locationText}</span>
                {currentPhoto.isLocationEdited && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30">
                    Edited by user
                  </span>
                )}
              </div>
            ) : currentPhoto.isLocationEdited ? (
              <div className="flex items-center gap-2 flex-wrap">
                <MapPin className="w-4 h-4 text-neutral-400 flex-shrink-0" />
                <span className="text-neutral-400 italic">Location removed</span>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30">
                  Edited by user
                </span>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Bottom Floating Actions & Zoom Controls Pill */}
      <div
        onMouseEnter={() => setIsHoveringControls(true)}
        onMouseLeave={() => setIsHoveringControls(false)}
        className={`absolute bottom-6 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1 px-2 py-1.5 max-w-[calc(100vw-1.5rem)] overflow-x-auto rounded-full bg-black/65 backdrop-blur-xl border border-white/15 text-white shadow-2xl transition-opacity duration-300 ${
          controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {onEdit && (
          <button
            onClick={() => onEdit(currentPhoto)}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-full hover:bg-white/15 transition-colors text-xs font-medium flex-shrink-0"
            aria-label="Edit Photo"
            title="Edit Photo"
          >
            <Pencil className="w-4 h-4" />
            <span className="hidden sm:inline">Edit</span>
          </button>
        )}

        {onVisibilityChange && (
          <button
            onClick={() => onVisibilityChange(currentPhoto)}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-full hover:bg-white/15 transition-colors text-xs font-medium flex-shrink-0"
            aria-label="Change Visibility"
            title="Change Visibility"
          >
            {currentPhoto.visibility === 'PUBLIC' ? (
              <Globe className="w-4 h-4 text-emerald-400" />
            ) : (
              <Lock className="w-4 h-4 text-amber-400" />
            )}
            <span className="hidden sm:inline">Visibility</span>
          </button>
        )}

        {onDownload && (
          <button
            onClick={async () => {
              if (isDownloading) return;
              try {
                setIsDownloading(true);
                await onDownload(currentPhoto);
              } finally {
                setIsDownloading(false);
              }
            }}
            disabled={isDownloading}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-full hover:bg-white/15 disabled:opacity-60 transition-colors text-xs font-medium flex-shrink-0"
            aria-label="Download Photo"
            title="Download Photo"
          >
            {isDownloading ? (
              <Loader2 className="w-4 h-4 animate-spin text-pinpic-coral" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            <span className="hidden sm:inline">Download</span>
          </button>
        )}

        <button
          onClick={() => setShowInfo(!showInfo)}
          className={`flex items-center gap-1.5 px-2.5 py-2 rounded-full transition-colors text-xs font-medium flex-shrink-0 ${
            showInfo ? 'bg-pinpic-coral text-white' : 'hover:bg-white/15'
          }`}
          aria-label="Photo Information"
          title="Photo Information"
        >
          <Info className="w-4 h-4" />
          <span className="hidden sm:inline">Info</span>
        </button>

        {onDelete && (
          <button
            onClick={() => {
              if (window.confirm('Are you sure you want to delete this photo?')) {
                onDelete(currentPhoto.photoId || currentPhoto.id);
                if (photos.length <= 1) {
                  onClose();
                } else if (currentIndex >= photos.length - 1) {
                  setCurrentIndex(prev => Math.max(0, prev - 1));
                }
              }
            }}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-full hover:bg-red-500/80 text-red-300 hover:text-white transition-colors text-xs font-medium flex-shrink-0"
            aria-label="Delete Photo"
            title="Delete Photo"
          >
            <Trash2 className="w-4 h-4" />
            <span className="hidden sm:inline">Delete</span>
          </button>
        )}

        <div className="h-5 w-px bg-white/20 mx-1 flex-shrink-0" />

        <button
          onClick={() => {
            setIsInteracting(false);
            applyZoomAtPoint(scaleRef.current - ZOOM_STEP);
          }}
          disabled={scale <= MIN_ZOOM + 0.01}
          className="p-2 rounded-full hover:bg-white/15 disabled:opacity-40 disabled:hover:bg-transparent transition-colors flex-shrink-0"
          aria-label="Zoom Out"
          title="Zoom Out (-)"
        >
          <ZoomOut className="w-4 h-4" />
        </button>

        <button
          onClick={resetZoom}
          className="min-w-[3.25rem] px-1.5 py-1 rounded-full text-xs font-semibold tabular-nums hover:bg-white/15 transition-colors flex items-center justify-center gap-1 flex-shrink-0"
          aria-label="Reset Zoom"
          title="Reset Zoom (0)"
        >
          <span>{Math.round(scale * 100)}%</span>
          {scale > MIN_ZOOM + 0.01 && <RotateCcw className="w-3 h-3 opacity-80" />}
        </button>

        <button
          onClick={() => {
            setIsInteracting(false);
            applyZoomAtPoint(scaleRef.current + ZOOM_STEP);
          }}
          disabled={scale >= MAX_ZOOM - 0.01}
          className="p-2 rounded-full hover:bg-white/15 disabled:opacity-40 disabled:hover:bg-transparent transition-colors flex-shrink-0"
          aria-label="Zoom In"
          title="Zoom In (+)"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export default FullScreenImageViewer;

