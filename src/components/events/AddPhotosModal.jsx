import React, { useState, useEffect } from 'react';
import {
  Check,
  Calendar,
  MapPin,
  CheckSquare,
  Square,
  X,
  Plus,
  Image as ImageIcon,
} from 'lucide-react';
import { safeFormatDate } from '../../utils/dateUtils';
import { localPhotoRepository } from '../../data/localPhotoRepository';
import { localCollectionRepository } from '../../data/localCollectionRepository';
import { useToast } from '../../context/ToastContext';
import LoadingSpinner from '../common/LoadingSpinner';

const buildIdKeys = (photo) => {
  const keys = new Set();
  if (photo.photoId != null) keys.add(String(photo.photoId));
  if (photo.localPhotoId != null) {
    keys.add(String(photo.localPhotoId));
    keys.add(`local:${photo.localPhotoId}`);
  }
  if (photo.globalPhotoId != null) {
    keys.add(String(photo.globalPhotoId));
    keys.add(`global:${photo.globalPhotoId}`);
  }
  return keys;
};

export const AddPhotosModal = ({ isOpen, collection, onClose, onAdded }) => {
  const { showToast } = useToast();
  const [photos, setPhotos] = useState([]);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen || !collection) return;
    let isMounted = true;
    setSelectedIds(new Set());

    const loadPhotos = async () => {
      try {
        setLoading(true);
        const all = (await localPhotoRepository.getAllPhotos()) || [];
        if (!isMounted) return;

        const existingKeys = new Set();
        for (const rawId of collection.photoIds || []) {
          existingKeys.add(String(rawId));
        }
        for (const existing of collection.photos || []) {
          for (const k of buildIdKeys(existing)) {
            existingKeys.add(k);
          }
        }

        const available = all.filter((photo) => {
          const keys = buildIdKeys(photo);
          for (const k of keys) {
            if (existingKeys.has(k)) return false;
          }
          return true;
        });

        setPhotos(available);
      } catch (err) {
        console.error('Failed to load available photos:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    loadPhotos();
    return () => {
      isMounted = false;
    };
  }, [isOpen, collection]);

  if (!isOpen || !collection) return null;

  const isAllSelected = photos.length > 0 && selectedIds.size === photos.length;

  const togglePhoto = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirm = async () => {
    if (selectedIds.size === 0) return;
    try {
      setIsSaving(true);
      await localCollectionRepository.addPhotosToCollection(
        collection.id,
        Array.from(selectedIds)
      );
      showToast(`Added ${selectedIds.size} photo${selectedIds.size === 1 ? '' : 's'} to collection`, 'success');
      if (onAdded) onAdded();
      onClose();
    } catch (err) {
      console.error('Failed to add photos to collection:', err);
      showToast('Failed to add photos', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-2xl bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark rounded-3xl p-6 shadow-2xl border border-pinpic-border-light dark:border-pinpic-outline-dark max-h-[90vh] flex flex-col space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-pinpic-border-light dark:border-pinpic-outline-dark">
          <div>
            <h3 className="font-bold text-base text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark">
              Add Photos to {collection.title}
            </h3>
            <p className="text-xs text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mt-0.5">
              Choose photos from your gallery that aren&apos;t in this collection yet.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Select All bar */}
        {!loading && photos.length > 0 && (
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark">
              {photos.length} photo{photos.length === 1 ? '' : 's'} available
            </span>
            <button
              type="button"
              onClick={() =>
                isAllSelected
                  ? setSelectedIds(new Set())
                  : setSelectedIds(new Set(photos.map((p) => p.photoId)))
              }
              className="text-xs font-semibold px-3 py-1.5 rounded-full border border-pinpic-border-light dark:border-pinpic-outline-dark hover:bg-black/5 dark:hover:bg-white/5 transition-colors flex items-center gap-1.5"
            >
              {isAllSelected ? (
                <CheckSquare className="w-3.5 h-3.5 text-pinpic-coral" />
              ) : (
                <Square className="w-3.5 h-3.5" />
              )}
              <span>{isAllSelected ? 'Deselect All' : 'Select All'}</span>
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto min-h-[200px]">
          {loading ? (
            <div className="py-12 flex justify-center">
              <LoadingSpinner text="Loading available photos..." />
            </div>
          ) : photos.length === 0 ? (
            <div className="py-12 text-center border-2 border-dashed border-pinpic-border-light dark:border-pinpic-outline-dark rounded-2xl p-6">
              <div className="w-12 h-12 mx-auto rounded-full bg-black/5 dark:bg-white/10 flex items-center justify-center text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mb-3">
                <ImageIcon className="w-6 h-6" />
              </div>
              <h4 className="font-bold text-sm text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark">
                All Photos Already Added
              </h4>
              <p className="text-xs text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mt-1 max-w-xs mx-auto">
                Every photo in your gallery is already in this collection. Upload more photos to add them here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 p-1">
              {photos.map((photo) => {
                const id = photo.photoId;
                const isSelected = selectedIds.has(id);
                const photoDate = photo.takenAt ? new Date(photo.takenAt) : null;
                const locationText = photo.location?.locationName;

                return (
                  <div
                    key={id}
                    onClick={() => togglePhoto(id)}
                    className={`group relative aspect-square rounded-xl overflow-hidden cursor-pointer select-none transition-all duration-200 ${
                      isSelected
                        ? 'ring-3 ring-pinpic-coral dark:ring-pinpic-coral-dark scale-[0.98]'
                        : 'hover:opacity-95'
                    }`}
                  >
                    <img
                      src={photo.photoUrl}
                      alt={photo.name || 'Photo'}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />

                    <div
                      className={`absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center transition-all shadow-md ${
                        isSelected
                          ? 'bg-pinpic-coral dark:bg-pinpic-coral-dark text-white scale-100'
                          : 'bg-black/40 text-transparent group-hover:bg-black/60'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </div>

                    <div className="absolute inset-x-0 bottom-0 p-1.5 bg-gradient-to-t from-black/80 via-black/40 to-transparent text-white text-[10px] leading-tight flex flex-col justify-end">
                      {photoDate && (
                        <div className="flex items-center gap-1 truncate font-medium">
                          <Calendar className="w-2.5 h-2.5 flex-shrink-0 text-pinpic-coral-dark" />
                          <span className="truncate">{safeFormatDate(photoDate, 'MMM d, yyyy')}</span>
                        </div>
                      )}
                      {locationText && (
                        <div className="flex items-center gap-1 truncate text-white/80">
                          <MapPin className="w-2.5 h-2.5 flex-shrink-0 text-pinpic-teal-dark" />
                          <span className="truncate">{locationText}</span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="pt-3 flex items-center justify-between border-t border-pinpic-border-light dark:border-pinpic-outline-dark">
          <span className="text-xs font-semibold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark">
            {selectedIds.size} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-full font-semibold text-xs border border-pinpic-border-light dark:border-pinpic-outline-dark text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={selectedIds.size === 0 || isSaving}
              className="px-5 py-2 rounded-full font-bold text-xs bg-pinpic-coral dark:bg-pinpic-coral-dark text-white hover:opacity-95 transition-all shadow-md active:scale-95 flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>{isSaving ? 'Adding...' : `Add ${selectedIds.size > 0 ? selectedIds.size : ''} Photo${selectedIds.size === 1 ? '' : 's'}`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AddPhotosModal;
