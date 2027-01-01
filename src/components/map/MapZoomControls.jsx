import React from 'react';
import { Plus, Minus } from 'lucide-react';

/**
 * Floating vertical pill with zoom-in and zoom-out buttons, matching the Android map controls.
 */
export const MapZoomControls = ({
  onZoomIn,
  onZoomOut,
  canZoomIn = true,
  canZoomOut = true,
  className = '',
}) => {
  const stopPropagation = (e) => {
    e.stopPropagation();
  };

  return (
    <div
      onPointerDown={stopPropagation}
      onMouseDown={stopPropagation}
      onTouchStart={stopPropagation}
      onDoubleClick={stopPropagation}
      className={`pointer-events-auto flex flex-col items-center w-11 rounded-full backdrop-blur-md bg-pinpic-surface-light/95 dark:bg-pinpic-surface-container-dark/95 border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-lg overflow-hidden ${className}`}
    >
      <button
        type="button"
        onClick={onZoomIn}
        disabled={!canZoomIn}
        title="Zoom in"
        aria-label="Zoom in"
        className={`w-11 h-10 flex items-center justify-center transition-colors ${
          canZoomIn
            ? 'text-pinpic-coral hover:bg-black/5 dark:hover:bg-white/5 active:scale-95'
            : 'text-pinpic-text-secondary-light/40 dark:text-pinpic-text-secondary-dark/40 cursor-not-allowed'
        }`}
      >
        <Plus className="w-5 h-5 stroke-[2.2]" />
      </button>

      <div className="w-6 h-px bg-pinpic-border-light/80 dark:bg-pinpic-outline-dark/80" />

      <button
        type="button"
        onClick={onZoomOut}
        disabled={!canZoomOut}
        title="Zoom out"
        aria-label="Zoom out"
        className={`w-11 h-10 flex items-center justify-center transition-colors ${
          canZoomOut
            ? 'text-pinpic-coral hover:bg-black/5 dark:hover:bg-white/5 active:scale-95'
            : 'text-pinpic-text-secondary-light/40 dark:text-pinpic-text-secondary-dark/40 cursor-not-allowed'
        }`}
      >
        <Minus className="w-5 h-5 stroke-[2.2]" />
      </button>
    </div>
  );
};

export default MapZoomControls;
