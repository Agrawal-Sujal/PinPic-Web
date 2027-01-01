import React, { useState, useEffect } from 'react';
import {
  X,
  MapPin,
  Plus,
  Check,
  Pencil,
  Eye,
  Download,
  Trash2,
  MoreVertical,
  Image as ImageIcon,
  Lock,
  Globe,
  Loader2,
} from 'lucide-react';

export const SelectedClusterSheet = ({
  cluster,
  onClose,
  onSelectPhoto,
  onAddClick,
  onEditPhoto,
  onChangeVisibility,
  onDownloadPhotos,
  onDeletePhotos,
  onUpdateThumbnail,
}) => {
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [menuOpen, setMenuOpen] = useState(false);
  const [isPickingThumbnail, setIsPickingThumbnail] = useState(false);
  const [selectedThumbId, setSelectedThumbId] = useState(null);
  const [isDownloading, setIsDownloading] = useState(false);

  const clusterKey = cluster?.clusterId || cluster?.localClusterId || null;
  useEffect(() => {
    setIsSelectionMode(false);
    setSelectedIds(new Set());
    setMenuOpen(false);
    setIsPickingThumbnail(false);
    setSelectedThumbId(null);
  }, [clusterKey]);

  // Keep selectedIds pruned if photos are deleted/moved externally
  useEffect(() => {
    if (!cluster?.photos) return;
    const validIds = new Set(cluster.photos.map((p) => p.photoId || p.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
      });
      if (next.size === 0 && isSelectionMode) {
        setIsSelectionMode(false);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [cluster?.photos, isSelectionMode]);

  if (!cluster) return null;

  const photos = cluster.photos || [];
  const canEditThumbnail =
    Boolean(cluster.localClusterId) &&
    !cluster.isMergedCluster &&
    typeof onUpdateThumbnail === 'function' &&
    photos.length > 1;

  const locationText =
    cluster.location?.locationName ||
    (cluster.location?.latitude != null && cluster.location?.longitude != null
      ? `${Number(cluster.location.latitude).toFixed(4)}, ${Number(cluster.location.longitude).toFixed(4)}`
      : 'Cluster location');

  const toggleSelect = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      if (next.size === 0) setIsSelectionMode(false);
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedIds.size === photos.length) {
      setSelectedIds(new Set());
      setIsSelectionMode(false);
    } else {
      setSelectedIds(new Set(photos.map((p) => p.photoId || p.id)));
      setIsSelectionMode(true);
    }
  };

  const getSelectedPhotos = () =>
    photos.filter((p) => selectedIds.has(p.photoId || p.id));

  const handleDownloadClick = async () => {
    if (!onDownloadPhotos || selectedIds.size === 0 || isDownloading) return;
    try {
      setIsDownloading(true);
      await onDownloadPhotos(Array.from(selectedIds));
    } finally {
      setIsDownloading(false);
    }
  };

  const handleDeleteClick = () => {
    if (!onDeletePhotos || selectedIds.size === 0) return;
    const count = selectedIds.size;
    if (!window.confirm(`Delete ${count} selected ${count === 1 ? 'photo' : 'photos'}?`)) return;
    onDeletePhotos(Array.from(selectedIds));
    setSelectedIds(new Set());
    setIsSelectionMode(false);
  };

  const handleStartPickThumbnail = () => {
    setMenuOpen(false);
    setIsSelectionMode(false);
    setSelectedIds(new Set());
    setSelectedThumbId(cluster.thumbnail?.photoId || photos[0]?.photoId || photos[0]?.id || null);
    setIsPickingThumbnail(true);
  };

  const handleSaveThumbnail = async () => {
    if (!selectedThumbId || !onUpdateThumbnail) return;
    await onUpdateThumbnail(cluster.localClusterId, selectedThumbId);
    setIsPickingThumbnail(false);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4 animate-in fade-in">
      <div className="w-full sm:max-w-xl max-h-[82vh] flex flex-col bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark rounded-t-3xl sm:rounded-3xl border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-2xl overflow-hidden animate-in slide-in-from-bottom-6">
        {/* Header */}
        {isPickingThumbnail ? (
          <div className="flex items-center justify-between px-5 py-4 border-b border-pinpic-border-light dark:border-pinpic-outline-dark shrink-0">
            <div>
              <h3 className="font-bold text-base text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark">
                Choose Cover Photo
              </h3>
              <p className="text-xs text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mt-0.5">
                Tap a photo to use as the map pin thumbnail
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsPickingThumbnail(false)}
                className="text-xs font-semibold px-3 py-1.5 rounded-full text-pinpic-text-secondary-light hover:bg-black/5 dark:hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveThumbnail}
                disabled={!selectedThumbId}
                className="text-xs font-bold px-3.5 py-1.5 rounded-full bg-pinpic-coral text-white shadow-sm hover:bg-pinpic-coral/90 disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </div>
        ) : isSelectionMode ? (
          <div className="flex flex-col border-b border-pinpic-border-light dark:border-pinpic-outline-dark shrink-0">
            <div className="flex items-center justify-between px-4 py-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsSelectionMode(false);
                    setSelectedIds(new Set());
                  }}
                  className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/5 text-pinpic-text-secondary-light"
                  aria-label="Cancel selection"
                >
                  <X className="w-4 h-4" />
                </button>
                <span className="text-sm font-bold text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark">
                  {selectedIds.size} selected
                </span>
              </div>
              <button
                type="button"
                onClick={handleSelectAll}
                className="text-xs font-semibold px-3 py-1.5 rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark"
              >
                {selectedIds.size === photos.length ? 'Deselect All' : 'Select All'}
              </button>
            </div>

            {selectedIds.size > 0 && (
              <div className="flex items-center gap-1.5 px-4 pb-3 overflow-x-auto">
                {selectedIds.size === 1 && onEditPhoto && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = getSelectedPhotos()[0];
                      if (target) onEditPhoto(target);
                    }}
                    className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-black/5 dark:bg-white/10 hover:bg-pinpic-coral/15 hover:text-pinpic-coral transition-colors shrink-0"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                )}

                {onChangeVisibility && (
                  <button
                    type="button"
                    onClick={() => onChangeVisibility(getSelectedPhotos())}
                    className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-black/5 dark:bg-white/10 hover:bg-pinpic-coral/15 hover:text-pinpic-coral transition-colors shrink-0"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Visibility</span>
                  </button>
                )}

                {onDownloadPhotos && (
                  <button
                    type="button"
                    onClick={handleDownloadClick}
                    disabled={isDownloading}
                    className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-black/5 dark:bg-white/10 hover:bg-pinpic-coral/15 hover:text-pinpic-coral transition-colors disabled:opacity-50 shrink-0"
                  >
                    {isDownloading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-pinpic-coral" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>{isDownloading ? 'Saving...' : 'Download'}</span>
                  </button>
                )}

                {onDeletePhotos && (
                  <button
                    type="button"
                    onClick={handleDeleteClick}
                    className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 transition-colors shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-pinpic-border-light dark:border-pinpic-outline-dark shrink-0">
            <div className="min-w-0">
              <h3 className="font-bold text-base sm:text-lg text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark truncate">
                {photos.length} {photos.length === 1 ? 'Photo' : 'Photos'}
              </h3>
              <p className="flex items-center gap-1.5 text-xs text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mt-0.5 truncate">
                <MapPin className="w-3.5 h-3.5 text-pinpic-teal shrink-0" />
                <span className="truncate">{locationText}</span>
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {onAddClick && (
                <button
                  type="button"
                  onClick={onAddClick}
                  className="flex items-center gap-1 text-xs font-bold px-3 py-1.5 rounded-full bg-pinpic-coral text-white shadow-sm hover:bg-pinpic-coral/90 active:scale-95 transition-all"
                  title="Add photos to this cluster"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>Add</span>
                </button>
              )}

              {photos.length > 0 && (
                <button
                  type="button"
                  onClick={() => setIsSelectionMode(true)}
                  className="text-xs font-semibold px-3 py-1.5 rounded-full border border-pinpic-border-light dark:border-pinpic-outline-dark hover:bg-black/5 dark:hover:bg-white/5 text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark transition-colors"
                >
                  Select
                </button>
              )}

              {canEditThumbnail && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setMenuOpen((prev) => !prev)}
                    className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/5 text-pinpic-text-secondary-light"
                    aria-label="More options"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                  {menuOpen && (
                    <div className="absolute right-0 mt-1 w-44 rounded-2xl bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-xl py-1 z-20">
                      <button
                        type="button"
                        onClick={handleStartPickThumbnail}
                        className="w-full flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark hover:bg-black/5 dark:hover:bg-white/5"
                      >
                        <ImageIcon className="w-3.5 h-3.5 text-pinpic-coral" />
                        <span>Edit Thumbnail</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/5 text-pinpic-text-secondary-light"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        )}

        {/* Photos Grid */}
        <div className="p-4 overflow-y-auto grid grid-cols-3 gap-2.5 flex-1">
          {photos.map((photo) => {
            const photoId = photo.photoId || photo.id;
            const isSelected = selectedIds.has(photoId);
            const isThumb = isPickingThumbnail && selectedThumbId === photoId;

            return (
              <div
                key={photoId}
                onClick={() => {
                  if (isPickingThumbnail) {
                    setSelectedThumbId(photoId);
                  } else if (isSelectionMode) {
                    toggleSelect(photoId);
                  } else {
                    onSelectPhoto(photo);
                  }
                }}
                className={`relative aspect-square rounded-xl overflow-hidden bg-black/5 cursor-pointer group shadow-sm transition-all select-none ${
                  isSelected || isThumb
                    ? 'ring-3 ring-pinpic-coral scale-[0.96]'
                    : 'hover:ring-2 hover:ring-pinpic-coral/60'
                }`}
              >
                <img
                  src={photo.displayPreviewUrl || photo.photoUrl || photo.url}
                  alt={photo.name || 'Photo'}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                  loading="lazy"
                />

                {/* Visibility indicator (subtle corner badge when not selecting) */}
                {!isSelectionMode && !isPickingThumbnail && photo.visibility && (
                  <div className="absolute top-1.5 left-1.5 p-1 rounded-full bg-black/45 text-white backdrop-blur-sm">
                    {photo.visibility === 'PUBLIC' ? (
                      <Globe className="w-3 h-3 text-emerald-300" />
                    ) : (
                      <Lock className="w-3 h-3 text-amber-300" />
                    )}
                  </div>
                )}

                {/* Selection / Thumbnail Checkbox */}
                {(isSelectionMode || isPickingThumbnail) && (
                  <div className="absolute top-1.5 right-1.5">
                    <div
                      className={`w-6 h-6 rounded-full flex items-center justify-center transition-all ${
                        isSelected || isThumb
                          ? 'bg-pinpic-coral text-white shadow-md'
                          : 'bg-black/40 text-white/70 border-2 border-white'
                      }`}
                    >
                      {(isSelected || isThumb) && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                    </div>
                  </div>
                )}

                <div className="absolute inset-0 bg-black/15 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none" />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default SelectedClusterSheet;
