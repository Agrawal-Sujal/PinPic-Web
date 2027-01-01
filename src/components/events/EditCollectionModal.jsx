import React, { useState, useEffect } from 'react';
import { X, Check, Users, Sparkles } from 'lucide-react';
import { localCollectionRepository } from '../../data/localCollectionRepository';
import { useToast } from '../../context/ToastContext';

const COLLECTION_TYPES = [
  { id: 'trip', label: 'Trip', icon: '✈️' },
  { id: 'visit', label: 'Visit', icon: '📍' },
  { id: 'event', label: 'Event', icon: '🎉' },
  { id: 'day_out', label: 'Day Out', icon: '☀️' },
  { id: 'custom', label: 'Custom', icon: '✨' },
];

export const EditCollectionModal = ({ isOpen, collection, onClose, onSaved }) => {
  const { showToast } = useToast();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState('trip');
  const [whoWasThere, setWhoWasThere] = useState('');
  const [coverPhotoId, setCoverPhotoId] = useState(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen || !collection) return;
    setTitle(collection.title || '');
    setDescription(collection.description || '');
    setType(collection.type || 'trip');
    setWhoWasThere(collection.whoWasThere || '');
    setCoverPhotoId(
      collection.coverPhoto?.photoId != null
        ? String(collection.coverPhoto.photoId)
        : collection.coverPhotoId != null
          ? String(collection.coverPhotoId)
          : null
    );
  }, [isOpen, collection]);

  if (!isOpen || !collection) return null;

  const photos = collection.photos || [];

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;

    try {
      setIsSaving(true);
      const updates = {
        title: title.trim(),
        description: description.trim(),
        type,
        whoWasThere: whoWasThere.trim(),
      };
      if (coverPhotoId != null) {
        updates.coverPhotoId = String(coverPhotoId);
      }
      await localCollectionRepository.updateCollectionMetadata(collection.id, updates);
      showToast('Collection details updated', 'success');
      if (onSaved) onSaved();
      onClose();
    } catch (err) {
      console.error('Failed to update collection details:', err);
      showToast('Failed to update collection details', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-lg bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark rounded-3xl p-6 shadow-2xl border border-pinpic-border-light dark:border-pinpic-outline-dark max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 mb-4 border-b border-pinpic-border-light dark:border-pinpic-outline-dark">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-pinpic-coral" />
            <h3 className="font-bold text-base text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark">
              Edit Collection Details
            </h3>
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

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Title */}
          <div>
            <label className="block text-xs font-bold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark uppercase tracking-wider mb-1">
              Title <span className="text-pinpic-coral">*</span>
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Collection title"
              required
              autoFocus
              className="w-full px-4 py-2.5 rounded-xl border border-pinpic-border-light dark:border-pinpic-outline-dark bg-pinpic-bg-light dark:bg-pinpic-surface-dark text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark font-medium text-sm focus:outline-none focus:ring-2 focus:ring-pinpic-coral transition-all"
            />
          </div>

          {/* Type selector */}
          <div>
            <label className="block text-xs font-bold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark uppercase tracking-wider mb-1.5">
              Collection Type
            </label>
            <div className="flex flex-wrap gap-2">
              {COLLECTION_TYPES.map((item) => {
                const isSelected = type === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setType(item.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-all flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-pinpic-coral text-white border-pinpic-coral shadow-sm'
                        : 'border-pinpic-border-light dark:border-pinpic-outline-dark text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <span>{item.icon}</span>
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Who was there (for visits) */}
          {type === 'visit' && (
            <div>
              <label className="block text-xs font-bold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark uppercase tracking-wider mb-1">
                Who was there? <span className="text-[11px] font-normal normal-case opacity-75">(Optional)</span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  value={whoWasThere}
                  onChange={(e) => setWhoWasThere(e.target.value)}
                  placeholder="e.g. Nani, Rohit, Simran"
                  className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-pinpic-border-light dark:border-pinpic-outline-dark bg-pinpic-bg-light dark:bg-pinpic-surface-dark text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark text-sm focus:outline-none focus:ring-2 focus:ring-pinpic-teal transition-all"
                />
                <Users className="w-4 h-4 text-pinpic-teal absolute left-3 top-3" />
              </div>
            </div>
          )}

          {/* Description */}
          <div>
            <label className="block text-xs font-bold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark uppercase tracking-wider mb-1">
              Description / Caption <span className="text-[11px] font-normal normal-case opacity-75">(Optional)</span>
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Add an optional story caption or note..."
              className="w-full px-4 py-2.5 rounded-xl border border-pinpic-border-light dark:border-pinpic-outline-dark bg-pinpic-bg-light dark:bg-pinpic-surface-dark text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark text-sm focus:outline-none focus:ring-2 focus:ring-pinpic-coral transition-all resize-none"
            />
          </div>

          {/* Cover Photo Picker */}
          {photos.length > 0 && (
            <div>
              <label className="block text-xs font-bold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark uppercase tracking-wider mb-1.5">
                Cover Photo
              </label>
              <div className="flex items-center gap-2.5 overflow-x-auto pb-2 pt-1">
                {photos.map((photo) => {
                  const idStr = String(photo.photoId);
                  const isCover = coverPhotoId === idStr;
                  return (
                    <button
                      type="button"
                      key={idStr}
                      onClick={() => setCoverPhotoId(idStr)}
                      className={`relative w-16 h-16 rounded-xl overflow-hidden flex-shrink-0 transition-all ${
                        isCover
                          ? 'ring-2 ring-pinpic-coral shadow-md scale-100'
                          : 'opacity-70 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={photo.photoUrl}
                        alt={photo.name || 'Cover option'}
                        className="w-full h-full object-cover"
                      />
                      {isCover && (
                        <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                          <Check className="w-4 h-4 text-white stroke-[3]" />
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Footer */}
          <div className="pt-3 flex items-center justify-end gap-2 border-t border-pinpic-border-light dark:border-pinpic-outline-dark">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-full font-semibold text-xs border border-pinpic-border-light dark:border-pinpic-outline-dark text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!title.trim() || isSaving}
              className="px-5 py-2 rounded-full font-bold text-xs bg-pinpic-coral dark:bg-pinpic-coral-dark text-white hover:opacity-95 transition-all shadow-md active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isSaving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default EditCollectionModal;
