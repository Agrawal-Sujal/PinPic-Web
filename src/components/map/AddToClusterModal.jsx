import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Upload,
  Image as ImageIcon,
  Plus,
  Check,
  Lock,
  Globe,
  Loader2,
  MapPin,
} from 'lucide-react';
import { localPhotoRepository } from '../../data/localPhotoRepository';

export const AddToClusterModal = ({
  isOpen,
  cluster,
  existingPhotoIds = new Set(),
  userId,
  onClose,
  onAddNewPhotos,
  onAddExistingPhotos,
}) => {
  const [activeTab, setActiveTab] = useState('upload'); // 'upload' | 'gallery'
  const [pendingFiles, setPendingFiles] = useState([]); // [{ file, name, previewUrl }]
  const [visibility, setVisibility] = useState('PRIVATE');
  const [galleryPhotos, setGalleryPhotos] = useState([]);
  const [loadingGallery, setLoadingGallery] = useState(false);
  const [selectedGalleryIds, setSelectedGalleryIds] = useState(new Set());
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab('upload');
    setVisibility('PRIVATE');
    setSelectedGalleryIds(new Set());
    return () => {
      // Cleanup happens via explicit reset below
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'gallery') return;
    let mounted = true;
    setLoadingGallery(true);
    localPhotoRepository
      .getAllPhotos(userId)
      .then((all) => {
        if (!mounted) return;
        const filtered = (all || []).filter((p) => {
          const id = p.photoId || p.id;
          return !existingPhotoIds.has(id);
        });
        setGalleryPhotos(filtered);
      })
      .catch((err) => {
        console.error('Failed to load gallery photos:', err);
      })
      .finally(() => {
        if (mounted) setLoadingGallery(false);
      });
    return () => {
      mounted = false;
    };
  }, [isOpen, activeTab, userId, existingPhotoIds]);

  const cleanupAndClose = () => {
    pendingFiles.forEach((item) => {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    });
    setPendingFiles([]);
    setSelectedGalleryIds(new Set());
    onClose();
  };

  if (!isOpen || !cluster) return null;

  const locationText =
    cluster.location?.locationName ||
    (cluster.location?.latitude != null && cluster.location?.longitude != null
      ? `${Number(cluster.location.latitude).toFixed(4)}, ${Number(cluster.location.longitude).toFixed(4)}`
      : 'Cluster location');

  const handleFileChange = (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const newItems = files.map((file) => ({
      file,
      name: file.name,
      previewUrl: URL.createObjectURL(file),
    }));
    setPendingFiles((prev) => {
      const combined = [...prev];
      newItems.forEach((item) => {
        if (!combined.some((p) => p.file.name === item.file.name && p.file.size === item.file.size)) {
          combined.push(item);
        }
      });
      return combined;
    });
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleRemovePending = (idx) => {
    setPendingFiles((prev) => {
      const target = prev[idx];
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((_, i) => i !== idx);
    });
  };

  const toggleGalleryPhoto = (id) => {
    setSelectedGalleryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSubmit = async () => {
    if (submitting) return;
    try {
      setSubmitting(true);
      if (activeTab === 'upload') {
        if (pendingFiles.length === 0) return;
        await onAddNewPhotos({
          photos: pendingFiles,
          visibility,
        });
      } else {
        if (selectedGalleryIds.size === 0) return;
        await onAddExistingPhotos(Array.from(selectedGalleryIds));
      }
      cleanupAndClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[55] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4 animate-in fade-in">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />

      <div className="w-full sm:max-w-lg max-h-[85vh] flex flex-col bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark rounded-t-3xl sm:rounded-3xl border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-2xl overflow-hidden animate-in slide-in-from-bottom-5">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-pinpic-border-light dark:border-pinpic-outline-dark shrink-0">
          <div className="min-w-0">
            <h3 className="font-bold text-base text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark truncate">
              Add Photos to Spot
            </h3>
            <p className="flex items-center gap-1 text-xs text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mt-0.5 truncate">
              <MapPin className="w-3.5 h-3.5 text-pinpic-teal shrink-0" />
              <span className="truncate">{locationText}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={cleanupAndClose}
            className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/5 text-pinpic-text-secondary-light"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-2 px-5 pt-3 pb-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('upload')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTab === 'upload'
                ? 'bg-pinpic-coral text-white shadow-sm'
                : 'bg-black/5 dark:bg-white/5 text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark hover:bg-black/10 dark:hover:bg-white/10'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload New</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('gallery')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTab === 'gallery'
                ? 'bg-pinpic-coral text-white shadow-sm'
                : 'bg-black/5 dark:bg-white/5 text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark hover:bg-black/10 dark:hover:bg-white/10'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>From Gallery</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-4">
          {activeTab === 'upload' ? (
            <>
              {pendingFiles.length === 0 ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-12 border-2 border-dashed border-pinpic-border-light dark:border-pinpic-outline-dark rounded-2xl flex flex-col items-center justify-center gap-2 hover:border-pinpic-coral/60 hover:bg-pinpic-coral/5 transition-colors"
                >
                  <div className="p-3 rounded-full bg-pinpic-coral/10 text-pinpic-coral">
                    <Upload className="w-6 h-6" />
                  </div>
                  <span className="text-sm font-bold text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark">
                    Choose photos to add
                  </span>
                  <span className="text-xs text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark">
                    Photos will be pinned to this cluster&apos;s location
                  </span>
                </button>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark">
                      {pendingFiles.length} {pendingFiles.length === 1 ? 'photo' : 'photos'} selected
                    </span>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex items-center gap-1 text-xs font-bold text-pinpic-coral hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add more</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {pendingFiles.map((item, idx) => (
                      <div
                        key={idx}
                        className="relative aspect-square rounded-xl overflow-hidden bg-black/5"
                      >
                        <img
                          src={item.previewUrl}
                          alt={item.name}
                          className="w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemovePending(idx)}
                          className="absolute top-1 right-1 p-1 rounded-full bg-black/60 hover:bg-black/80 text-white"
                          title="Remove"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {/* Visibility */}
              <div>
                <label className="block text-xs font-semibold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mb-1.5">
                  Visibility
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setVisibility('PRIVATE')}
                    className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-semibold transition-all ${
                      visibility === 'PRIVATE'
                        ? 'bg-pinpic-coral/10 border-pinpic-coral text-pinpic-coral'
                        : 'bg-white dark:bg-pinpic-surface-dark border-pinpic-border-light dark:border-pinpic-outline-dark text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark'
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Private</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibility('PUBLIC')}
                    className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-semibold transition-all ${
                      visibility === 'PUBLIC'
                        ? 'bg-pinpic-coral/10 border-pinpic-coral text-pinpic-coral'
                        : 'bg-white dark:bg-pinpic-surface-dark border-pinpic-border-light dark:border-pinpic-outline-dark text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>Public</span>
                  </button>
                </div>
              </div>
            </>
          ) : loadingGallery ? (
            <div className="flex items-center justify-center py-12 text-pinpic-text-secondary-light">
              <Loader2 className="w-5 h-5 animate-spin mr-2 text-pinpic-coral" />
              <span className="text-xs font-medium">Loading gallery...</span>
            </div>
          ) : galleryPhotos.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <ImageIcon className="w-8 h-8 text-pinpic-text-secondary-light/60 mb-2" />
              <p className="text-xs font-semibold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark">
                No other photos available in your gallery.
              </p>
            </div>
          ) : (
            <>
              <p className="text-[11px] text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark">
                Selected photos will be moved to this cluster&apos;s location.
              </p>
              <div className="grid grid-cols-3 gap-2">
                {galleryPhotos.map((photo) => {
                  const id = photo.photoId || photo.id;
                  const isSelected = selectedGalleryIds.has(id);
                  return (
                    <div
                      key={id}
                      onClick={() => toggleGalleryPhoto(id)}
                      className={`relative aspect-square rounded-xl overflow-hidden cursor-pointer bg-black/5 transition-all ${
                        isSelected ? 'ring-3 ring-pinpic-coral scale-[0.96]' : 'hover:opacity-90'
                      }`}
                    >
                      <img
                        src={photo.displayPreviewUrl || photo.photoUrl || photo.url}
                        alt={photo.name || 'Photo'}
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                      <div className="absolute top-1.5 right-1.5">
                        <div
                          className={`w-5 h-5 rounded-full flex items-center justify-center transition-all ${
                            isSelected
                              ? 'bg-pinpic-coral text-white shadow-sm'
                              : 'bg-black/40 text-white/70 border border-white'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center gap-2.5 px-5 py-4 border-t border-pinpic-border-light dark:border-pinpic-outline-dark shrink-0">
          <button
            type="button"
            onClick={cleanupAndClose}
            disabled={submitting}
            className="flex-1 py-2.5 rounded-2xl border border-pinpic-border-light dark:border-pinpic-outline-dark text-xs font-semibold text-pinpic-text-secondary-light hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={
              submitting ||
              (activeTab === 'upload' ? pendingFiles.length === 0 : selectedGalleryIds.size === 0)
            }
            className="flex-1 py-2.5 rounded-2xl bg-pinpic-coral hover:bg-pinpic-coral/90 text-white font-bold text-xs shadow-lg shadow-pinpic-coral/25 flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>
              {submitting
                ? 'Adding...'
                : activeTab === 'upload'
                  ? `Add ${pendingFiles.length || ''} ${pendingFiles.length === 1 ? 'Photo' : 'Photos'}`.trim()
                  : `Move ${selectedGalleryIds.size || ''} ${selectedGalleryIds.size === 1 ? 'Photo' : 'Photos'}`.trim()}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default AddToClusterModal;
