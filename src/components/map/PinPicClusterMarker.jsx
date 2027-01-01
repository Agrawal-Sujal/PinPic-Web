import React, { useMemo } from 'react';
import { Marker } from 'react-leaflet';
import L from 'leaflet';

/**
 * Validates that an image URL uses a safe protocol (https:, http:, or blob:).
 * Returns the normalized URL string or null if invalid/unsafe.
 */
function sanitizeImageUrl(url) {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://localhost';
    const parsed = new URL(trimmed, base);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'blob:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function appendThumbnailImage(container, thumbUrl) {
  const safeUrl = sanitizeImageUrl(thumbUrl);
  if (!safeUrl) return false;

  const img = document.createElement('img');
  img.src = safeUrl;
  img.alt = '';
  img.draggable = false;
  img.style.width = '100%';
  img.style.height = '100%';
  img.style.objectFit = 'cover';
  img.style.borderRadius = '9999px';
  img.style.display = 'block';
  img.style.pointerEvents = 'none';
  container.appendChild(img);
  return true;
}

/**
 * Matches Android MarkerIconFactory bucket sizing for merged clusters.
 */
function getClusterDiameter(count) {
  if (count < 10) return 34;
  if (count < 100) return 40;
  if (count < 1000) return 46;
  return 52;
}

/**
 * Matches Android MarkerIconFactory.formatCount for merged clusters.
 */
function formatClusterCount(count) {
  if (count < 10) return String(count);
  if (count < 100) return `${Math.floor(count / 10) * 10}+`;
  if (count < 1000) return `${Math.floor(count / 100) * 100}+`;
  if (count < 1000000) return `${Math.floor(count / 1000)}K+`;
  return `${Math.floor(count / 1000000)}M+`;
}

/**
 * Creates custom divIcon for Leaflet matching PinPic Android (MarkerIconFactory / PhotoMapMarker).
 *
 * Builds DOM nodes programmatically (no HTML string interpolation) and validates
 * image URL protocols to prevent XSS / CSS injection.
 *
 * Renders:
 * - When merged cluster (isCluster / pointId == null): Solid #CC5500 circle with centered rounded count (matches Android MarkerIconFactory).
 * - When leaf cluster (pointId != null, even if count > 1): Coral pointer pin with photo thumbnail (matches Android PhotoMapMarker).
 * - When isDimmed == true: Fades out marker (22% opacity, grayscale) for active Collection filter mode.
 */
function createClusterDivIcon(node, isSelected = false, isDimmed = false) {
  const count = node.count || 1;
  const isCluster = Boolean(node.isMergedCluster ?? node.isCluster);
  const thumbUrl = node.thumbnailUrl;

  const root = document.createElement('div');
  root.style.position = 'relative';
  root.style.borderRadius = '9999px';
  root.style.cursor = 'pointer';

  if (isDimmed) {
    root.style.opacity = '0.22';
    root.style.filter = 'grayscale(80%)';
    root.style.pointerEvents = 'auto';
    root.style.transition = 'opacity 0.3s';
  } else {
    root.style.transition = 'transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)';
  }

  if (isCluster) {
    const diameter = getClusterDiameter(count);
    const label = formatClusterCount(count);
    root.className = 'custom-cluster-marker';
    root.style.width = `${diameter}px`;
    root.style.height = `${diameter}px`;
    root.style.backgroundColor = '#CC5500';
    root.style.color = '#ffffff';
    root.style.display = 'flex';
    root.style.alignItems = 'center';
    root.style.justifyContent = 'center';
    root.style.fontSize = `${(diameter * 0.32).toFixed(1)}px`;
    root.style.fontWeight = '700';
    root.style.lineHeight = '1';
    root.textContent = label;

    return L.divIcon({
      className: 'pinpic-cluster-marker-wrapper',
      html: root,
      iconSize: [diameter, diameter],
      iconAnchor: [diameter / 2, diameter / 2],
    });
  }

  // Single Leaf Cluster Pin
  const borderColor = isSelected ? '#1D9E75' : '#f56a41';
  root.className = 'custom-pin-marker';
  root.style.width = '44px';
  root.style.height = '44px';
  root.style.border = `3px solid ${borderColor}`;
  root.style.boxShadow = '0 4px 14px rgba(0,0,0,0.25)';

  if (!appendThumbnailImage(root, thumbUrl)) {
    root.style.backgroundColor = '#f56a41';
  }

  const pointer = document.createElement('div');
  pointer.style.position = 'absolute';
  pointer.style.bottom = '-8px';
  pointer.style.left = '50%';
  pointer.style.transform = 'translateX(-50%)';
  pointer.style.width = '0';
  pointer.style.height = '0';
  pointer.style.borderLeft = '6px solid transparent';
  pointer.style.borderRight = '6px solid transparent';
  pointer.style.borderTop = `8px solid ${borderColor}`;
  root.appendChild(pointer);

  return L.divIcon({
    className: 'pinpic-pin-marker-wrapper',
    html: root,
    iconSize: [44, 44],
    iconAnchor: [22, 48],
  });
}

export const PinPicClusterMarker = ({ node, isSelected = false, isDimmed = false, onClick }) => {
  const icon = useMemo(() => createClusterDivIcon(node, isSelected, isDimmed), [node, isSelected, isDimmed]);

  if (!node || node.lat == null || node.lon == null) return null;

  return (
    <Marker
      position={[node.lat, node.lon]}
      icon={icon}
      eventHandlers={{
        click: (e) => {
          L.DomEvent.stopPropagation(e);
          onClick(node);
        },
      }}
    />
  );
};

/**
 * Creates custom pin icon specifically for trip replay & trip path stops
 */
export function createTripStopDivIcon(photo, index, isCurrentReplay = false, isSelected = false) {
  const thumbUrl = photo.displayThumbnailUrl || photo.thumbnailPhotoUrl || photo.displayPreviewUrl || photo.photoUrl;
  const badgeText = `#${index + 1}`;
  const borderColor = isCurrentReplay ? '#f56a41' : (isSelected ? '#1D9E75' : '#f56a41');

  const root = document.createElement('div');
  root.className = 'custom-trip-marker';
  root.style.position = 'relative';
  root.style.width = '48px';
  root.style.height = '48px';
  root.style.borderRadius = '9999px';
  root.style.border = `3.5px solid ${borderColor}`;
  root.style.boxShadow = '0 6px 18px rgba(0,0,0,0.35)';
  root.style.cursor = 'pointer';
  root.style.transition = 'transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1)';
  root.style.transform = isCurrentReplay ? 'scale(1.2)' : 'scale(1)';

  if (!appendThumbnailImage(root, thumbUrl)) {
    root.style.backgroundColor = '#f56a41';
  }

  if (isCurrentReplay) {
    const pulse = document.createElement('div');
    pulse.style.position = 'absolute';
    pulse.style.inset = '-6px';
    pulse.style.borderRadius = '9999px';
    pulse.style.border = '3px solid #f56a41';
    pulse.style.animation = 'ping 1.5s cubic-bezier(0, 0, 0.2, 1) infinite';
    root.appendChild(pulse);
  }

  const badge = document.createElement('div');
  badge.textContent = badgeText;
  badge.style.position = 'absolute';
  badge.style.top = '-8px';
  badge.style.left = '-8px';
  badge.style.backgroundColor = '#1D9E75';
  badge.style.color = '#ffffff';
  badge.style.fontSize = '10px';
  badge.style.fontWeight = '900';
  badge.style.minWidth = '22px';
  badge.style.height = '22px';
  badge.style.padding = '0 4px';
  badge.style.borderRadius = '9999px';
  badge.style.display = 'flex';
  badge.style.alignItems = 'center';
  badge.style.justifyContent = 'center';
  badge.style.border = '2px solid #ffffff';
  badge.style.boxShadow = '0 2px 6px rgba(0,0,0,0.3)';
  root.appendChild(badge);

  const pointer = document.createElement('div');
  pointer.style.position = 'absolute';
  pointer.style.bottom = '-8px';
  pointer.style.left = '50%';
  pointer.style.transform = 'translateX(-50%)';
  pointer.style.width = '0';
  pointer.style.height = '0';
  pointer.style.borderLeft = '6px solid transparent';
  pointer.style.borderRight = '6px solid transparent';
  pointer.style.borderTop = `8px solid ${borderColor}`;
  root.appendChild(pointer);

  return L.divIcon({
    className: 'pinpic-trip-marker-wrapper',
    html: root,
    iconSize: [48, 48],
    iconAnchor: [24, 52],
  });
}

export const TripStopMarker = ({ photo, index, isCurrentReplay = false, isSelected = false, onClick }) => {
  const icon = useMemo(
    () => createTripStopDivIcon(photo, index, isCurrentReplay, isSelected),
    [photo, index, isCurrentReplay, isSelected]
  );

  if (photo?.location?.latitude == null || photo?.location?.longitude == null) return null;

  return (
    <Marker
      position={[photo.location.latitude, photo.location.longitude]}
      icon={icon}
      zIndexOffset={isCurrentReplay ? 1000 : 500}
      eventHandlers={{
        click: (e) => {
          L.DomEvent.stopPropagation(e);
          onClick(photo);
        },
      }}
    />
  );
};

export default PinPicClusterMarker;
