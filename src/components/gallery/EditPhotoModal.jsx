import React, { useState, useEffect, useMemo } from 'react';
import { MapContainer, TileLayer, Marker, ZoomControl, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import {
  X,
  Lock,
  Globe,
  MapPin,
  Calendar,
  Clock,
  Trash2,
  AlertTriangle,
  Loader2,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Check,
  RotateCcw,
} from 'lucide-react';
import { format } from 'date-fns';
import { buildValidatedDate } from '../../utils/dateUtils';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import { localPhotoRepository } from '../../data/localPhotoRepository';
import DatePickerModal from '../map/DatePickerModal';
import TimePickerModal from '../map/TimePickerModal';
import LocationSearchBar from '../map/LocationSearchBar';

const editPinIcon = L.divIcon({
  className: 'custom-edit-pin-marker',
  html: `
    <div style="position:relative;width:28px;height:36px;display:flex;align-items:center;justify-content:center;">
      <svg width="28" height="36" viewBox="0 0 28 36" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 3px 6px rgba(0,0,0,0.35));">
        <path d="M14 0C6.268 0 0 6.268 0 14C0 24.5 14 36 14 36C14 36 28 24.5 28 14C28 6.268 21.732 0 14 0Z" fill="#FF6B6B"/>
        <circle cx="14" cy="14" r="5.5" fill="white"/>
      </svg>
    </div>
  `,
  iconSize: [28, 36],
  iconAnchor: [14, 36],
});

function MiniMapEvents({ onSelectLatLng }) {
  useMapEvents({
    click(e) {
      if (e.latlng) {
        onSelectLatLng(e.latlng.lat, e.latlng.lng);
      }
    },
  });
  return null;
}

function MiniMapRecenter({ lat, lng, flyTarget }) {
  const map = useMap();
  useEffect(() => {
    if (flyTarget && flyTarget.lat != null && flyTarget.lng != null) {
      map.flyTo([flyTarget.lat, flyTarget.lng], flyTarget.zoom ?? 14, { duration: 0.7 });
    }
  }, [flyTarget, map]);

  useEffect(() => {
    if (!flyTarget && lat != null && lng != null && !Number.isNaN(lat) && !Number.isNaN(lng)) {
      map.setView([lat, lng], Math.max(map.getZoom(), 11), { animate: true });
    }
  }, [lat, lng, map, flyTarget]);

  // Ensure Leaflet recalculates tile bounds when toggling expanded view
  useEffect(() => {
    const t = setTimeout(() => {
      map.invalidateSize();
    }, 150);
    return () => clearTimeout(t);
  }, [map]);

  return null;
}

function DraggablePinMarker({ lat, lng, onDragEnd }) {
  return (
    <Marker
      position={[lat, lng]}
      icon={editPinIcon}
      draggable={true}
      eventHandlers={{
        dragend(e) {
          const pos = e.target.getLatLng();
          if (pos) onDragEnd(pos.lat, pos.lng);
        },
      }}
    />
  );
}

const formatDateDDMMYYYY = (dateObj) => {
  if (!dateObj || Number.isNaN(dateObj.getTime())) return '';
  const dd = String(dateObj.getDate()).padStart(2, '0');
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
  const yyyy = dateObj.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
};

const formatTime12h = (dateObj) => {
  if (!dateObj || Number.isNaN(dateObj.getTime())) return '';
  let h = dateObj.getHours();
  const m = dateObj.getMinutes();
  const period = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
};

const combineDateAndTime = (dateStr, timeStr) => {
  const dMatch = (dateStr || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!dMatch) return null;
  const day = parseInt(dMatch[1], 10);
  const month = parseInt(dMatch[2], 10) - 1;
  const year = parseInt(dMatch[3], 10);

  let hours = 0;
  let minutes = 0;
  const tMatch = (timeStr || '').match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (tMatch) {
    hours = parseInt(tMatch[1], 10);
    minutes = parseInt(tMatch[2], 10);
    const period = tMatch[3] ? tMatch[3].toUpperCase() : null;
    if (period === 'PM' && hours !== 12) hours += 12;
    if (period === 'AM' && hours === 12) hours = 0;
  }

  const combined = buildValidatedDate(year, month, day, hours, minutes, 0);
  return combined ? combined.toISOString() : null;
};

export const EditPhotoModal = ({ isOpen, photo, onClose, onSaved }) => {
  const { isDark } = useTheme();
  const { showToast } = useToast();

  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState('PRIVATE');
  const [dateText, setDateText] = useState('');
  const [timeText, setTimeText] = useState('');
  const [initialDateText, setInitialDateText] = useState('');
  const [initialTimeText, setInitialTimeText] = useState('');
  const [locationName, setLocationName] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [showMap, setShowMap] = useState(false);
  const [isMapExpanded, setIsMapExpanded] = useState(false);
  const [flyTarget, setFlyTarget] = useState(null);

  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
  const [isTimePickerOpen, setIsTimePickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen || !photo) return;
    setName(photo.photoName || photo.name || '');
    setVisibility(photo.visibility || 'PRIVATE');

    const parsedInitial = photo.takenAt ? new Date(photo.takenAt) : null;
    const initialDate =
      parsedInitial && !Number.isNaN(parsedInitial.getTime()) ? parsedInitial : new Date();
    const formattedDate = formatDateDDMMYYYY(initialDate);
    const formattedTime = formatTime12h(initialDate);
    setDateText(formattedDate);
    setTimeText(formattedTime);
    setInitialDateText(formattedDate);
    setInitialTimeText(formattedTime);

    if (photo.location?.latitude != null && photo.location?.longitude != null) {
      setLatitude(String(Number(photo.location.latitude).toFixed(6)));
      setLongitude(String(Number(photo.location.longitude).toFixed(6)));
      setLocationName(photo.location.locationName || '');
    } else {
      setLatitude('');
      setLongitude('');
      setLocationName(photo.location?.locationName || '');
    }
    setShowMap(false);
    setIsMapExpanded(false);
    setFlyTarget(null);
    setErrorMsg('');
  }, [isOpen, photo]);

  const parsedLat = latitude.trim() !== '' ? parseFloat(latitude) : null;
  const parsedLng = longitude.trim() !== '' ? parseFloat(longitude) : null;
  const hasValidCoords =
    parsedLat !== null &&
    parsedLng !== null &&
    !Number.isNaN(parsedLat) &&
    !Number.isNaN(parsedLng) &&
    parsedLat >= -90 &&
    parsedLat <= 90 &&
    parsedLng >= -180 &&
    parsedLng <= 180;

  const hasPartialCoords =
    (latitude.trim() !== '' && longitude.trim() === '') ||
    (latitude.trim() === '' && longitude.trim() !== '');

  const locationWillChange = useMemo(() => {
    if (!photo) return false;
    const oldLoc = photo.location || null;
    const nextHasLoc = hasValidCoords;
    if (!oldLoc && !nextHasLoc) return false;
    if (Boolean(oldLoc) !== nextHasLoc) return true;
    if (Math.abs(Number(oldLoc.latitude) - parsedLat) >= 1e-6) return true;
    if (Math.abs(Number(oldLoc.longitude) - parsedLng) >= 1e-6) return true;
    const oldName = (oldLoc.locationName || '').trim();
    const nextName = locationName.trim();
    return oldName !== nextName;
  }, [photo, hasValidCoords, parsedLat, parsedLng, locationName]);

  const dateWillChange = useMemo(() => {
    if (!photo) return false;
    if (dateText === initialDateText && timeText === initialTimeText) return false;
    const nextIso = combineDateAndTime(dateText, timeText);
    if (!nextIso) return false;
    const oldMs = photo.takenAt ? new Date(photo.takenAt).getTime() : NaN;
    const nextMs = new Date(nextIso).getTime();
    if (Number.isNaN(oldMs)) return true;
    return Math.abs(oldMs - nextMs) >= 1000;
  }, [photo, dateText, timeText, initialDateText, initialTimeText]);

  const hasAnyChange = useMemo(() => {
    if (!photo) return false;
    const nameChanged = name.trim() !== (photo.photoName || photo.name || '').trim();
    const visChanged = visibility !== (photo.visibility || 'PRIVATE');
    return nameChanged || visChanged || locationWillChange || dateWillChange;
  }, [photo, name, visibility, locationWillChange, dateWillChange]);

  if (!isOpen || !photo) return null;

  const mapCenterLat = hasValidCoords ? parsedLat : 20.5937;
  const mapCenterLng = hasValidCoords ? parsedLng : 78.9629;

  const handleClearLocation = () => {
    setLatitude('');
    setLongitude('');
    setLocationName('');
    setFlyTarget(null);
    setErrorMsg('');
  };

  const handleResetLocation = () => {
    if (photo.location?.latitude != null && photo.location?.longitude != null) {
      const lat = Number(photo.location.latitude);
      const lng = Number(photo.location.longitude);
      setLatitude(String(lat.toFixed(6)));
      setLongitude(String(lng.toFixed(6)));
      setLocationName(photo.location.locationName || '');
      setFlyTarget({ lat, lng, zoom: 13, key: Date.now() });
    } else {
      setLatitude('');
      setLongitude('');
      setLocationName(photo.location?.locationName || '');
      setFlyTarget(null);
    }
    setErrorMsg('');
  };

  const handleResetToOriginalLocation = () => {
    if (photo.originalLatitude == null || photo.originalLongitude == null) return;
    const lat = Number(photo.originalLatitude);
    const lng = Number(photo.originalLongitude);
    setLatitude(String(lat.toFixed(6)));
    setLongitude(String(lng.toFixed(6)));
    setLocationName(photo.originalLocationName || '');
    setFlyTarget({ lat, lng, zoom: 13, key: Date.now() });
    setErrorMsg('');
  };

  const handleSearchSelect = (suggestion) => {
    const lat = Number(suggestion?.latitude);
    const lng = Number(suggestion?.longitude);
    if (Number.isNaN(lat) || Number.isNaN(lng)) return;

    setLatitude(lat.toFixed(6));
    setLongitude(lng.toFixed(6));
    if (suggestion?.name) {
      setLocationName(suggestion.name);
    }
    setFlyTarget({ lat, lng, zoom: 14, key: Date.now() });
    setErrorMsg('');
  };

  const renderMapPicker = (expanded = false) => (
    <div
      className={
        expanded
          ? 'fixed inset-0 z-[70] flex flex-col bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark animate-in fade-in'
          : 'h-80 w-full rounded-2xl overflow-hidden border border-pinpic-border-light dark:border-pinpic-outline-dark relative shadow-sm'
      }
    >
      {expanded && (
        <div className="flex items-center justify-between px-4 py-3 border-b border-pinpic-border-light dark:border-pinpic-outline-dark shrink-0">
          <div className="min-w-0">
            <h4 className="font-bold text-sm text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark truncate">
              Pick Location on Map
            </h4>
            <p className="text-[11px] text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark truncate">
              {hasValidCoords
                ? `${locationName ? `${locationName} · ` : ''}${parsedLat.toFixed(5)}, ${parsedLng.toFixed(5)}`
                : 'Search a place or tap on the map'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsMapExpanded(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-pinpic-coral text-white text-xs font-bold shadow-sm hover:bg-pinpic-coral/90"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Done</span>
          </button>
        </div>
      )}

      <div className="relative flex-1 w-full h-full">
        {/* Search Bar overlay */}
        <div
          className={
            expanded
              ? 'absolute top-3 left-3 right-14 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-full sm:max-w-sm z-[450] pointer-events-none'
              : 'absolute top-3 left-3 right-14 z-[450] pointer-events-none'
          }
          onClick={(e) => e.stopPropagation()}
        >
          <LocationSearchBar onSelectLocation={handleSearchSelect} />
        </div>

        {/* Expand / Collapse toggle */}
        <button
          type="button"
          onClick={() => setIsMapExpanded((prev) => !prev)}
          title={expanded ? 'Exit full screen map' : 'Expand map'}
          aria-label={expanded ? 'Exit full screen map' : 'Expand map'}
          className="absolute top-3 right-3 z-[450] p-2.5 rounded-full backdrop-blur-md bg-pinpic-surface-light/95 dark:bg-pinpic-surface-container-dark/95 border border-pinpic-border-light dark:border-pinpic-outline-dark text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark shadow-lg hover:text-pinpic-coral transition-colors"
        >
          {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>

        <MapContainer
          key={expanded ? 'expanded-map' : 'inline-map'}
          center={[mapCenterLat, mapCenterLng]}
          zoom={hasValidCoords ? 13 : 4}
          zoomControl={false}
          className="w-full h-full cursor-crosshair"
        >
          <ZoomControl position="bottomright" />
          <TileLayer
            attribution="&copy; OpenStreetMap contributors"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            className={isDark ? 'dark-osm-tiles' : 'light-osm-tiles'}
            tileSize={128}
            zoomOffset={1}
            maxNativeZoom={18}
            maxZoom={20}
          />
          <MiniMapRecenter
            lat={hasValidCoords ? parsedLat : null}
            lng={hasValidCoords ? parsedLng : null}
            flyTarget={flyTarget}
          />
          <MiniMapEvents
            onSelectLatLng={(lat, lng) => {
              setLatitude(lat.toFixed(6));
              setLongitude(lng.toFixed(6));
              setFlyTarget(null);
            }}
          />
          {hasValidCoords && (
            <DraggablePinMarker
              lat={parsedLat}
              lng={parsedLng}
              onDragEnd={(lat, lng) => {
                setLatitude(lat.toFixed(6));
                setLongitude(lng.toFixed(6));
                setFlyTarget(null);
              }}
            />
          )}
        </MapContainer>

        <div className="absolute bottom-3 left-3 z-[400] px-2.5 py-1 rounded-lg bg-black/65 text-white text-[10px] font-medium pointer-events-none">
          Search above, click map, or drag pin to adjust
        </div>
      </div>
    </div>
  );

  const handleSave = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (hasPartialCoords) {
      setErrorMsg('Please provide both latitude and longitude, or remove the location.');
      return;
    }

    if ((latitude.trim() !== '' || longitude.trim() !== '') && !hasValidCoords) {
      setErrorMsg('Latitude must be between -90 and 90, and longitude between -180 and 180.');
      return;
    }

    let nextTakenAt;
    if (dateWillChange) {
      nextTakenAt = combineDateAndTime(dateText, timeText);
      if (!nextTakenAt) {
        setErrorMsg('Please select a valid date and time.');
        return;
      }
    }

    const nextLocation = hasValidCoords
      ? {
          latitude: parsedLat,
          longitude: parsedLng,
          locationName: locationName.trim() || null,
        }
      : null;

    try {
      setSaving(true);
      const targetId =
        photo.localPhotoId != null ? `local:${photo.localPhotoId}` : (photo.photoId ?? photo.id);
      const updated = await localPhotoRepository.updatePhotoDetails(targetId, {
        name: name.trim() || photo.photoName || photo.name || 'Photo',
        visibility,
        ...(dateWillChange ? { takenAt: nextTakenAt } : {}),
        location: nextLocation,
      });

      showToast('Photo details updated', 'success');
      if (onSaved) onSaved(updated);
      onClose();
    } catch (err) {
      console.error('Failed to update photo details:', err);
      setErrorMsg(err?.message || 'Failed to save changes.');
      showToast('Failed to update photo details', 'error');
    } finally {
      setSaving(false);
    }
  };

  const originalLocationText =
    photo.originalLatitude != null && photo.originalLongitude != null
      ? `${photo.originalLocationName ? `${photo.originalLocationName} · ` : ''}${Number(
          photo.originalLatitude
        ).toFixed(4)}, ${Number(photo.originalLongitude).toFixed(4)}`
      : null;

  const originalDateText = (() => {
    if (!photo.originalTakenAt) return null;
    const d = new Date(photo.originalTakenAt);
    return Number.isNaN(d.getTime()) ? null : format(d, 'PPP p');
  })();

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4 animate-in fade-in">
      <div className={`w-full ${showMap ? 'sm:max-w-xl' : 'sm:max-w-lg'} max-h-[92vh] flex flex-col bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark rounded-t-3xl sm:rounded-3xl border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-2xl overflow-hidden animate-in slide-in-from-bottom-5 transition-all`}>
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-pinpic-border-light dark:border-pinpic-outline-dark shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={photo.photoUrl || photo.url}
              alt={photo.name || 'Photo'}
              className="w-11 h-11 rounded-xl object-cover bg-black/10 shrink-0"
            />
            <div className="min-w-0">
              <h3 className="font-bold text-base text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark truncate">
                Edit Photo Details
              </h3>
              <p className="text-xs text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark truncate">
                Changes sync automatically across devices
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/5 text-pinpic-text-secondary-light"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSave} className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Photo Name */}
          <div>
            <label className="block text-xs font-semibold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mb-1.5">
              Photo Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Sunset at Marine Drive"
              className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-pinpic-surface-dark border border-pinpic-border-light dark:border-pinpic-outline-dark text-sm text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark focus:outline-none focus:ring-2 focus:ring-pinpic-coral"
            />
          </div>

          {/* Visibility (2 options: PRIVATE / PUBLIC) */}
          <div>
            <label className="block text-xs font-semibold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mb-1.5">
              Visibility
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              {[
                { id: 'PRIVATE', label: 'Private', sub: 'Only you', icon: Lock },
                { id: 'PUBLIC', label: 'Public', sub: 'Everyone on PinPic', icon: Globe },
              ].map((opt) => {
                const Icon = opt.icon;
                const isSelected = visibility === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setVisibility(opt.id)}
                    className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-all ${
                      isSelected
                        ? 'border-pinpic-coral bg-pinpic-coral/10 text-pinpic-coral shadow-sm'
                        : 'bg-white dark:bg-pinpic-surface-dark border-pinpic-border-light dark:border-pinpic-outline-dark text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark hover:bg-black/[0.02] dark:hover:bg-white/[0.02]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold">{opt.label}</div>
                      <div className="text-[11px] opacity-75 truncate">{opt.sub}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Date & Time */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark">
                Date & Time Taken
              </label>
              {(photo.isDateEdited || dateWillChange) && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                  <AlertTriangle className="w-3 h-3" />
                  {photo.isDateEdited ? 'Date edited' : 'Will mark as edited'}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setIsDatePickerOpen(true)}
                className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-white dark:bg-pinpic-surface-dark border border-pinpic-border-light dark:border-pinpic-outline-dark text-sm text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark hover:border-pinpic-coral transition-colors"
              >
                <Calendar className="w-4 h-4 text-pinpic-coral shrink-0" />
                <span className="truncate">{dateText || 'Select date'}</span>
              </button>
              <button
                type="button"
                onClick={() => setIsTimePickerOpen(true)}
                className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-white dark:bg-pinpic-surface-dark border border-pinpic-border-light dark:border-pinpic-outline-dark text-sm text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark hover:border-pinpic-coral transition-colors"
              >
                <Clock className="w-4 h-4 text-pinpic-coral shrink-0" />
                <span className="truncate">{timeText || 'Select time'}</span>
              </button>
            </div>
            {photo.isDateEdited && originalDateText && (
              <p className="text-[11px] text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark mt-1.5">
                Original date: {originalDateText}
              </p>
            )}
          </div>

          {/* Location */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark">
                Location
              </label>
              <div className="flex items-center gap-2">
                {(photo.isLocationEdited || locationWillChange) && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                    <AlertTriangle className="w-3 h-3" />
                    {photo.isLocationEdited ? 'Location edited' : 'Will mark as edited'}
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-2.5">
              <input
                type="text"
                value={locationName}
                onChange={(e) => setLocationName(e.target.value)}
                placeholder="Location name (optional)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-pinpic-surface-dark border border-pinpic-border-light dark:border-pinpic-outline-dark text-sm text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark focus:outline-none focus:ring-2 focus:ring-pinpic-coral"
              />

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <input
                    type="number"
                    step="any"
                    value={latitude}
                    onChange={(e) => setLatitude(e.target.value)}
                    placeholder="Latitude"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-pinpic-surface-dark border border-pinpic-border-light dark:border-pinpic-outline-dark text-sm text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark focus:outline-none focus:ring-2 focus:ring-pinpic-coral"
                  />
                </div>
                <div>
                  <input
                    type="number"
                    step="any"
                    value={longitude}
                    onChange={(e) => setLongitude(e.target.value)}
                    placeholder="Longitude"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-pinpic-surface-dark border border-pinpic-border-light dark:border-pinpic-outline-dark text-sm text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark focus:outline-none focus:ring-2 focus:ring-pinpic-coral"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setShowMap((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-xl bg-pinpic-teal/10 text-pinpic-teal hover:bg-pinpic-teal/20 transition-colors"
                >
                  <MapIcon className="w-3.5 h-3.5" />
                  <span>{showMap ? 'Hide Map Picker' : 'Pick on Map'}</span>
                </button>

                <div className="flex items-center gap-1.5">
                  {locationWillChange ? (
                    <button
                      type="button"
                      onClick={handleResetLocation}
                      className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-xl text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                  ) : (
                    photo.isLocationEdited &&
                    photo.originalLatitude != null &&
                    photo.originalLongitude != null && (
                      <button
                        type="button"
                        onClick={handleResetToOriginalLocation}
                        className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-xl text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reset to Original</span>
                      </button>
                    )
                  )}

                  {(latitude !== '' || longitude !== '' || locationName !== '') && (
                    <button
                      type="button"
                      onClick={handleClearLocation}
                      className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-xl text-red-500 hover:bg-red-500/10 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove Location</span>
                    </button>
                  )}
                </div>
              </div>

              {showMap && !isMapExpanded && renderMapPicker(false)}

              {photo.isLocationEdited && originalLocationText && (
                <p className="text-[11px] text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark flex items-center gap-1">
                  <MapPin className="w-3 h-3 shrink-0" />
                  <span className="truncate">Original: {originalLocationText}</span>
                </p>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-medium">
              {errorMsg}
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="flex-1 py-3 rounded-2xl border border-pinpic-border-light dark:border-pinpic-outline-dark text-sm font-semibold text-pinpic-text-secondary-light hover:bg-black/5 dark:hover:bg-white/5 transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !hasAnyChange}
              className="flex-1 py-3 rounded-2xl bg-pinpic-coral hover:bg-pinpic-coral/90 text-white font-bold text-sm shadow-lg shadow-pinpic-coral/25 active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{saving ? 'Saving...' : 'Save Changes'}</span>
            </button>
          </div>
        </form>
      </div>

      <DatePickerModal
        isOpen={isDatePickerOpen}
        onClose={() => setIsDatePickerOpen(false)}
        initialDate={dateText}
        onSelectDate={(d) => setDateText(d)}
      />

      <TimePickerModal
        isOpen={isTimePickerOpen}
        onClose={() => setIsTimePickerOpen(false)}
        initialTime={timeText}
        onSelectTime={(t) => setTimeText(t)}
      />

      {showMap && isMapExpanded && renderMapPicker(true)}
    </div>
  );
};

export default EditPhotoModal;
