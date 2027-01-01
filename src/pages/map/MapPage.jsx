import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Polyline } from 'react-leaflet';
import { Plus, Navigation, RefreshCw, X, Cloud, Plane, Play, MapPin, Calendar, Sun, Sparkles } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { localPhotoRepository } from '../../data/localPhotoRepository';
import { localCollectionRepository } from '../../data/localCollectionRepository';
import { useSyncStatus } from '../../hooks/useSyncStatus';
import { useClusterRadius } from '../../hooks/useClusterRadius';
import PinPicMapContainer from '../../components/map/PinPicMapContainer';
import PinPicClusterMarker, { TripStopMarker } from '../../components/map/PinPicClusterMarker';
import DroppedPinMarker from '../../components/map/DroppedPinMarker';
import LocationSearchBar from '../../components/map/LocationSearchBar';
import ClusterRadiusControl from '../../components/map/ClusterRadiusControl';
import MapZoomControls from '../../components/map/MapZoomControls';
import SelectedPhotoCard from '../../components/map/SelectedPhotoCard';
import SelectedClusterSheet from '../../components/map/SelectedClusterSheet';
import AddToClusterModal from '../../components/map/AddToClusterModal';
import AddPhotoBottomSheet from '../../components/map/AddPhotoBottomSheet';
import DatePickerModal from '../../components/map/DatePickerModal';
import TimePickerModal from '../../components/map/TimePickerModal';
import TripReplayOverlay from '../../components/map/TripReplayOverlay';
import FullScreenImageViewer from '../../components/common/FullScreenImageViewer';
import EditPhotoModal from '../../components/gallery/EditPhotoModal';
import ChangeVisibilityModal from '../../components/gallery/ChangeVisibilityModal';
import LogoHeader from '../../components/common/LogoHeader';
import MapClusteringSystem, { createOverviewBoundsFit } from '../../domain/map/MapClusteringSystem';
import { buildValidatedDate } from '../../utils/dateUtils';
import { downloadSelectedPhotos } from '../../utils/downloadPhotos';

export const MapPage = () => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const clusteringSystem = useRef(new MapClusteringSystem());
  const [clustersData, setClustersData] = useState([]);
  const [visibleNodes, setVisibleNodes] = useState([]);
  const [loading, setLoading] = useState(true);

  // Map state
  const mapRef = useRef(null);
  const [mapCenter, setMapCenter] = useState({ lat: 20.5937, lng: 78.9629 });
  const [mapZoom, setMapZoom] = useState(5);
  const [currentZoom, setCurrentZoom] = useState(5);
  const [boundsFit, setBoundsFit] = useState(null);
  const lastCameraRef = useRef(null);
  const hasAutoCenteredRef = useRef(false);

  // Selection state
  const [selectedNode, setSelectedNode] = useState(null);
  const [selectedClusterDetail, setSelectedClusterDetail] = useState(null);
  const [searchedLocationPin, setSearchedLocationPin] = useState(null);

  // URL Search Params (Collection Filter & Replay)
  const [searchParams, setSearchParams] = useSearchParams();
  const collectionId = searchParams.get('collectionId');
  const shouldAutoReplay = searchParams.get('replay') === 'true';

  // Collection / Trip state
  const [activeTrip, setActiveTrip] = useState(null);
  const [selectedTripPhoto, setSelectedTripPhoto] = useState(null);
  const [isReplaying, setIsReplaying] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const [isReplayPlaying, setIsReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(1);

  // Add Photo 3-Step Flow state matching Android AddPhotoMode
  const [addPhotoMode, setAddPhotoMode] = useState('NONE'); // 'NONE' | 'SELECT_LOCATION' | 'LOCATION_SELECTED' | 'PHOTOS_SELECTED'
  const [selectedAddPhotoLocation, setSelectedAddPhotoLocation] = useState(null); // { lat, lng }
  const [pendingPhotos, setPendingPhotos] = useState([]); // [{ file, previewUrl, name }]
  const [dateText, setDateText] = useState('');
  const [timeText, setTimeText] = useState('');
  const [addPhotoVisibility, setAddPhotoVisibility] = useState('PRIVATE');
  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
  const [isTimePickerOpen, setIsTimePickerOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState({ current: 0, total: 0 });

  // Fullscreen viewer
  const [fullScreenPhotos, setFullScreenPhotos] = useState([]);
  const [fullScreenIndex, setFullScreenIndex] = useState(0);
  const [editingPhoto, setEditingPhoto] = useState(null);
  const [visibilityTargetPhoto, setVisibilityTargetPhoto] = useState(null);
  const [visibilityTargetIds, setVisibilityTargetIds] = useState([]);
  const [isAddToClusterOpen, setIsAddToClusterOpen] = useState(false);

  const { isSyncing, triggerSync } = useSyncStatus();
  const { clusterRadius, ensureLoadedRadius, changeClusterRadius } = useClusterRadius();

  // Fetch clusters from local database and build hierarchical KD-Tree spatial index
  const fetchAndIndexClusters = useCallback(async () => {
    try {
      setLoading(true);
      const [clusters, activeRadius] = await Promise.all([
        localPhotoRepository.getUnMergedClusters(),
        ensureLoadedRadius(),
      ]);
      setClustersData(clusters);

      // Build GeoClusterIndex with KD-Tree using current/saved radius
      clusteringSystem.current.build(clusters, activeRadius);

      // Fit camera bounds once across all clusters so all photos are covered without zooming into a single photo
      if (!hasAutoCenteredRef.current) {
        const overviewBounds = createOverviewBoundsFit(clusters);
        if (overviewBounds) {
          hasAutoCenteredRef.current = true;
          setBoundsFit(overviewBounds);
        }
      }

      // Re-query current camera if already loaded
      if (lastCameraRef.current) {
        const { bbox, zoom } = lastCameraRef.current;
        const nodes = clusteringSystem.current.getClusters(bbox, zoom);
        setVisibleNodes(nodes);
      }
    } catch (err) {
      console.error('Error loading local clusters:', err);
      showToast('Failed to load clusters', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast, ensureLoadedRadius]);

  const handleClusterRadiusChange = useCallback(
    (nextValue) => {
      changeClusterRadius(nextValue, (nextRadius) => {
        setSelectedNode(null);
        setSelectedClusterDetail(null);

        clusteringSystem.current.rebuild(nextRadius);

        if (lastCameraRef.current) {
          const { bbox, zoom } = lastCameraRef.current;
          const nodes = clusteringSystem.current.getClusters(bbox, zoom);
          setVisibleNodes(nodes);
        }
      });
    },
    [changeClusterRadius]
  );

  useEffect(() => {
    fetchAndIndexClusters();
    // Subscribe to local repository changes
    const unsubscribe = localPhotoRepository.subscribe(() => {
      fetchAndIndexClusters();
    });
    return unsubscribe;
  }, [fetchAndIndexClusters]);

  // Load active trip when collectionId changes
  useEffect(() => {
    if (!collectionId) {
      setActiveTrip(null);
      setSelectedTripPhoto(null);
      setIsReplaying(false);
      return;
    }

    let isMounted = true;
    localCollectionRepository.getCollectionById(collectionId).then((trip) => {
      if (!isMounted) return;
      setActiveTrip(trip);

      if (trip?.photos) {
        const geotagged = trip.photos.filter(
          (p) => p.location?.latitude != null && p.location?.longitude != null
        );
        if (geotagged.length > 0) {
          const points = geotagged.map((p) => [p.location.latitude, p.location.longitude]);
          setBoundsFit({
            points,
            key: `trip_${trip.id}_${Date.now()}`,
            animate: true,
            maxZoom: 15,
          });

          if (shouldAutoReplay) {
            setIsReplaying(true);
            setReplayIndex(0);
            setIsReplayPlaying(true);
          }
        }
      }
    });

    return () => {
      isMounted = false;
    };
  }, [collectionId, shouldAutoReplay]);

  // Geotagged photos belonging to active trip
  const tripPhotosWithCoords = useMemo(() => {
    if (!activeTrip?.photos) return [];
    return activeTrip.photos.filter(
      (p) => p.location?.latitude != null && p.location?.longitude != null
    );
  }, [activeTrip]);

  const tripPathCoordinates = useMemo(() => {
    return tripPhotosWithCoords.map((p) => [p.location.latitude, p.location.longitude]);
  }, [tripPhotosWithCoords]);

  // Camera tracking during Replay Trip animation
  useEffect(() => {
    if (!isReplaying || tripPhotosWithCoords.length === 0) return;
    const targetPhoto = tripPhotosWithCoords[replayIndex];
    if (targetPhoto?.location?.latitude != null && targetPhoto?.location?.longitude != null) {
      setMapCenter({
        lat: targetPhoto.location.latitude,
        lng: targetPhoto.location.longitude,
      });
      setMapZoom(15);
    }
  }, [isReplaying, replayIndex, tripPhotosWithCoords]);

  // Fast O(log N) camera-idle query over KD-Tree
  const handleCameraChange = useCallback(({ bbox, zoom, center }) => {
    lastCameraRef.current = { bbox, zoom, center };
    setCurrentZoom(zoom);
    const nodes = clusteringSystem.current.getClusters(bbox, zoom);
    setVisibleNodes(nodes);
  }, []);

  const handleZoomIn = useCallback(() => {
    mapRef.current?.zoomIn();
  }, []);

  const handleZoomOut = useCallback(() => {
    mapRef.current?.zoomOut();
  }, []);

  const handleNodeClick = useCallback((node) => {
    // If user is currently in add photo flow, do not intercept with node details
    if (addPhotoMode !== 'NONE') return;

    // Clicking a merged cluster zooms in to reveal its direct children instead of opening photos
    if (node.isMergedCluster) {
      const children = clusteringSystem.current.getChildren(node.id);
      const MAX_MAP_ZOOM = 20;
      const currentZoom = lastCameraRef.current?.zoom ?? mapZoom;
      const targetZoom = Math.min(node.zoom + 1, MAX_MAP_ZOOM);
      const hasDistinctCoords =
        children.length > 0 &&
        children.some((child) => child.lat !== children[0].lat || child.lon !== children[0].lon);

      if (children.length > 0 && currentZoom < MAX_MAP_ZOOM && hasDistinctCoords) {
        setSelectedNode(null);
        setSelectedClusterDetail(null);
        setBoundsFit({
          points: children.map((child) => [child.lat, child.lon]),
          minZoom: targetZoom,
          maxZoom: MAX_MAP_ZOOM,
          singlePointZoom: targetZoom,
          animate: true,
          key: `cluster_zoom_${node.id}_${Date.now()}`,
        });
        return;
      }
    }

    setSelectedNode(node);

    // Expand leaf clusters from KD-tree hierarchy
    const leaves = clusteringSystem.current.getLeaves(node.id);
    let photos = [];

    leaves.forEach((leaf) => {
      if (leaf.originalCluster?.photos) {
        photos.push(...leaf.originalCluster.photos);
      } else if (leaf.originalCluster?.photoUrl) {
        photos.push(leaf.originalCluster);
      }
    });

    if (photos.length === 0 && node.thumbnailUrl) {
      photos.push({
        photoId: node.pointId || String(node.id),
        name: 'Pinned Memory',
        photoUrl: node.thumbnailUrl,
        location: { latitude: node.lat, longitude: node.lon },
      });
    }

    if (photos.length > 0) {
      const leafCluster = !node.isMergedCluster
        ? node.originalCluster || leaves[0]?.originalCluster || null
        : leaves.length === 1
          ? leaves[0]?.originalCluster || null
          : null;
      const isSingleLeafCluster = Boolean(leafCluster?.localClusterId);

      setSelectedNode(node);
      setSelectedClusterDetail({
        clusterId: leafCluster?.clusterId || node.pointId || String(node.id),
        localClusterId: isSingleLeafCluster ? leafCluster.localClusterId : null,
        isMergedCluster: !isSingleLeafCluster,
        photoCount: photos.length || node.count,
        location: leafCluster?.location || { latitude: node.lat, longitude: node.lon },
        thumbnail: leafCluster?.thumbnail || null,
        photos: photos.map((p) => ({
          ...p,
          photoId: p.photoId || p.id || node.pointId || String(node.id),
          name: p.name || p.photoName || 'Pinned Memory',
          photoUrl: p.photoUrl || p.url || p.previewUrl || node.thumbnailUrl,
          location: p.location || leafCluster?.location || { latitude: node.lat, longitude: node.lon },
          takenAt: p.takenAt || null,
          visibility: p.visibility || leafCluster?.visibility || 'PRIVATE',
        })),
      });
    }
  }, [addPhotoMode, mapZoom]);

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      showToast('Geolocation is not supported by your browser', 'error');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        setMapCenter({ lat: latitude, lng: longitude });
        setMapZoom(15);

        // If in add photo mode, set location to current GPS coords
        if (addPhotoMode === 'SELECT_LOCATION' || addPhotoMode === 'LOCATION_SELECTED') {
          setSelectedAddPhotoLocation({ lat: latitude, lng: longitude });
          setAddPhotoMode('LOCATION_SELECTED');
          showToast('Dropped pin at your current location', 'info');
        } else {
          showToast('Moved to your location', 'info');
        }
      },
      (err) => {
        console.warn('Geolocation error:', err);
        showToast('Could not get your location', 'error');
      }
    );
  };

  const handleMapClick = (latlng) => {
    if (addPhotoMode === 'SELECT_LOCATION' || addPhotoMode === 'LOCATION_SELECTED') {
      setSelectedAddPhotoLocation(latlng);
      setAddPhotoMode('LOCATION_SELECTED');
    } else if (addPhotoMode === 'PHOTOS_SELECTED') {
      // Allow moving the pin even after photos are picked
      setSelectedAddPhotoLocation(latlng);
    } else {
      setSelectedNode(null);
      setSelectedClusterDetail(null);
      setSearchedLocationPin(null);
    }
  };

  const handleSelectSearchLocation = useCallback(
    (location) => {
      if (!location || location.latitude == null || location.longitude == null) return;

      const coords = { lat: location.latitude, lng: location.longitude };
      hasAutoCenteredRef.current = true;
      setMapCenter(coords);
      setMapZoom(14);
      setSelectedNode(null);
      setSelectedClusterDetail(null);

      if (addPhotoMode === 'SELECT_LOCATION' || addPhotoMode === 'LOCATION_SELECTED') {
        setSelectedAddPhotoLocation(coords);
        setAddPhotoMode('LOCATION_SELECTED');
        setSearchedLocationPin(null);
      } else if (addPhotoMode === 'PHOTOS_SELECTED') {
        setSelectedAddPhotoLocation(coords);
        setSearchedLocationPin(null);
      } else {
        setSearchedLocationPin({
          ...coords,
          name: location.name,
          displayName: location.displayName,
        });
      }
    },
    [addPhotoMode]
  );

  const handleClearSearchLocation = useCallback(() => {
    setSearchedLocationPin(null);
  }, []);

  // Step 2 & Step 3: Handle photos selected from file picker
  const handleSelectPhotos = (files) => {
    if (!files || files.length === 0) return;

    const newItems = files.map((file) => ({
      file,
      name: file.name,
      previewUrl: URL.createObjectURL(file),
    }));

    setPendingPhotos((prev) => {
      const isFirstSelection = prev.length === 0;

      // Default Date (DD/MM/YYYY) and Time (hh:mm a) on first selection
      if (isFirstSelection) {
        const now = new Date();
        const dd = String(now.getDate()).padStart(2, '0');
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const yyyy = now.getFullYear();
        setDateText(`${dd}/${mm}/${yyyy}`);

        let hours = now.getHours();
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const period = hours >= 12 ? 'PM' : 'AM';
        hours = hours % 12 || 12;
        const formattedHours = String(hours).padStart(2, '0');
        setTimeText(`${formattedHours}:${minutes} ${period}`);
      }

      // Add distinct files
      const combined = [...prev];
      newItems.forEach((item) => {
        if (!combined.some((p) => p.file.name === item.file.name && p.file.size === item.file.size)) {
          combined.push(item);
        }
      });
      return combined;
    });

    setAddPhotoMode('PHOTOS_SELECTED');
  };

  const handleRemovePhoto = (index) => {
    setPendingPhotos((prev) => {
      const removed = prev[index];
      if (removed?.previewUrl) {
        URL.revokeObjectURL(removed.previewUrl);
      }
      const updated = prev.filter((_, i) => i !== index);
      if (updated.length === 0) {
        setAddPhotoMode('LOCATION_SELECTED');
      }
      return updated;
    });
  };

  const handleCancelAddPhoto = () => {
    setAddPhotoMode('NONE');
    setSelectedAddPhotoLocation(null);
    pendingPhotos.forEach((p) => {
      if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
    });
    setPendingPhotos([]);
    setDateText('');
    setTimeText('');
    setAddPhotoVisibility('PRIVATE');
  };

  // Step 3: Submit and upload all selected photos
  const handleSubmitAddPhotos = async () => {
    if (!selectedAddPhotoLocation) {
      showToast('Please select a location first', 'error');
      return;
    }
    if (pendingPhotos.length === 0) {
      showToast('Please select at least one photo', 'error');
      return;
    }

    // Parse dateText (DD/MM/YYYY) and timeText (hh:mm a) into UTC ISO format (matches Gallery/Edit)
    let isoDateStr = new Date().toISOString();
    try {
      let year, month, day;
      const ddmmyyyy = dateText.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (ddmmyyyy) {
        day = parseInt(ddmmyyyy[1], 10);
        month = parseInt(ddmmyyyy[2], 10) - 1;
        year = parseInt(ddmmyyyy[3], 10);
      } else {
        const now = new Date();
        year = now.getFullYear();
        month = now.getMonth();
        day = now.getDate();
      }

      let hours = 12;
      let minutes = 0;
      const timeMatch = timeText.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
      if (timeMatch) {
        let h = parseInt(timeMatch[1], 10);
        const m = parseInt(timeMatch[2], 10);
        const p = timeMatch[3] ? timeMatch[3].toUpperCase() : null;
        if (p === 'PM' && h < 12) h += 12;
        if (p === 'AM' && h === 12) h = 0;
        hours = h;
        minutes = m;
      }

      const constructedDate = buildValidatedDate(year, month, day, hours, minutes, 0);
      if (!constructedDate) {
        showToast('Please select a valid date and time', 'error');
        return;
      }
      isoDateStr = constructedDate.toISOString();
    } catch (err) {
      console.warn('Error parsing date/time:', err);
    }

    try {
      setIsUploading(true);

      await localPhotoRepository.savePhotosWithCluster({
        photos: pendingPhotos,
        location: {
          latitude: selectedAddPhotoLocation.lat,
          longitude: selectedAddPhotoLocation.lng,
          locationName: null,
        },
        dateStr: isoDateStr,
        userId: user?.userId,
        visibility: addPhotoVisibility,
      });

      const count = pendingPhotos.length;
      showToast(`Pinned ${count} photo${count > 1 ? 's' : ''}! Syncing in background...`, 'success');

      // Refresh clusters locally & pan camera immediately
      hasAutoCenteredRef.current = true;
      await fetchAndIndexClusters();
      setMapCenter({ lat: selectedAddPhotoLocation.lat, lng: selectedAddPhotoLocation.lng });
      setMapZoom(15);

      // Clean up and reset
      handleCancelAddPhoto();
    } catch (err) {
      console.error('Photo save error:', err);
      showToast('Failed to save photos', 'error');
    } finally {
      setIsUploading(false);
    }
  };

  const selectedPhotoForCard = selectedTripPhoto
    ? {
        ...selectedTripPhoto,
        photoId: selectedTripPhoto.photoId,
        name: selectedTripPhoto.name || selectedTripPhoto.photoName || 'Pinned Memory',
        photoUrl: selectedTripPhoto.photoUrl,
        location: selectedTripPhoto.location,
        takenAt: selectedTripPhoto.takenAt,
        visibility: selectedTripPhoto.visibility || 'PUBLIC',
      }
    : null;

  return (
    <div className="relative w-full h-screen overflow-hidden">
      {/* Floating Top Header & Cluster Radius Control */}
      <div className="absolute top-4 left-4 z-30 flex flex-col items-start gap-2 pointer-events-none">
        {addPhotoMode === 'NONE' ? (
          <>
            <div className="pointer-events-auto flex items-center gap-2 px-3.5 py-2 rounded-full backdrop-blur-md bg-pinpic-surface-light/90 dark:bg-pinpic-surface-container-dark/90 border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-md">
              <LogoHeader size="sm" />
              <span className="text-xs font-bold text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark border-l border-pinpic-border-light dark:border-pinpic-outline-dark pl-2">
                {clustersData.length} Clusters
              </span>
            </div>

            <ClusterRadiusControl
              radius={clusterRadius}
              onChange={handleClusterRadiusChange}
            />
          </>
        ) : (
          <button
            onClick={handleCancelAddPhoto}
            className="pointer-events-auto flex items-center gap-2 px-4 py-2.5 rounded-full backdrop-blur-md bg-pinpic-surface-light/95 dark:bg-pinpic-surface-container-dark/95 border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-md text-pinpic-coral hover:bg-black/5 dark:hover:bg-white/5 active:scale-95 transition-all"
            title="Cancel Add Photo"
          >
            <X className="w-4 h-4 stroke-[2.5]" />
            <span className="text-xs font-bold text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark">
              Cancel
            </span>
          </button>
        )}
      </div>

      {/* Floating Location Search Bar */}
      {!activeTrip && (
        <div className="absolute top-[116px] left-4 right-4 sm:top-4 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-full sm:max-w-sm z-40 pointer-events-none">
          <LocationSearchBar
            onSelectLocation={handleSelectSearchLocation}
            onClear={handleClearSearchLocation}
          />
        </div>
      )}

      {/* Active Collection / Story Banner */}
      {activeTrip && (() => {
        const isRouteType = activeTrip.type === 'trip' || activeTrip.type === 'day_out';
        const icon =
          activeTrip.type === 'visit' ? (
            <MapPin className="w-4 h-4 text-pinpic-teal dark:text-pinpic-teal-dark" />
          ) : activeTrip.type === 'event' ? (
            <Calendar className="w-4 h-4 text-purple-500" />
          ) : activeTrip.type === 'day_out' ? (
            <Sun className="w-4 h-4 text-amber-500" />
          ) : activeTrip.type === 'custom' ? (
            <Sparkles className="w-4 h-4 text-blue-500" />
          ) : (
            <Plane className="w-4 h-4 text-pinpic-coral dark:text-pinpic-coral-dark" />
          );

        const subtext =
          activeTrip.type === 'visit'
            ? `${tripPhotosWithCoords.length} spots in area • Other pins faded`
            : activeTrip.type === 'event'
            ? `${tripPhotosWithCoords.length} venue pins • Other pins faded`
            : activeTrip.type === 'day_out'
            ? `${tripPhotosWithCoords.length} stops on city route • Other pins faded`
            : activeTrip.type === 'custom'
            ? `${tripPhotosWithCoords.length} collection pins • Other pins faded`
            : `${tripPhotosWithCoords.length} stops on map • Other pins faded`;

        return (
          <div className="absolute top-4 right-4 sm:right-6 sm:max-w-md z-30 bg-pinpic-surface-light/95 dark:bg-pinpic-surface-container-dark/95 border border-pinpic-border-light dark:border-pinpic-outline-dark rounded-full p-2 pl-4 pr-3 shadow-xl backdrop-blur-md flex items-center justify-between gap-3 animate-in slide-in-from-top-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-full bg-black/5 dark:bg-white/10 flex items-center justify-center flex-shrink-0">
                {icon}
              </span>
              <div className="min-w-0">
                <h3 className="font-extrabold text-xs sm:text-sm text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark truncate">
                  {activeTrip.title}
                </h3>
                <p className="text-[11px] text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark truncate">
                  {subtext}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              {!isReplaying && isRouteType && tripPhotosWithCoords.length > 0 && (
                <button
                  onClick={() => {
                    setIsReplaying(true);
                    setReplayIndex(0);
                    setIsReplayPlaying(true);
                  }}
                  className="px-3 py-1.5 rounded-full bg-pinpic-coral dark:bg-pinpic-coral-dark text-white font-bold text-xs flex items-center gap-1.5 shadow-sm hover:opacity-90 active:scale-95 transition-all"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span className="hidden sm:inline">Replay</span>
                </button>
              )}

              <button
                onClick={() => {
                  setSearchParams({});
                  setActiveTrip(null);
                  setIsReplaying(false);
                  setSelectedTripPhoto(null);
                }}
                className="p-1.5 rounded-full text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                aria-label="Exit Collection View"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        );
      })()}

      {/* Floating Action Controls on Map (Top Right) */}
      <div className="absolute top-4 right-4 z-20 flex flex-col gap-2 pointer-events-auto">
        {!activeTrip && (
          <button
            onClick={handleLocateMe}
            title="Current Location"
            className="p-3 rounded-full bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-lg hover:bg-black/5 dark:hover:bg-white/5 text-pinpic-coral transition-transform active:scale-95"
          >
            <Navigation className="w-5 h-5 stroke-[2.2]" />
          </button>
        )}

        {!activeTrip && (
          <button
            onClick={() => {
              fetchAndIndexClusters();
              triggerSync(user?.userId);
            }}
            title={isSyncing ? 'Syncing with cloud...' : 'Refresh & Sync'}
            className="p-3 rounded-full bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-lg hover:bg-black/5 dark:hover:bg-white/5 text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark transition-transform active:scale-95"
          >
            <RefreshCw
              className={`w-5 h-5 stroke-[2] ${loading || isSyncing ? 'animate-spin text-pinpic-coral' : ''}`}
            />
          </button>
        )}
      </div>

      {/* Bottom Right Map Controls (Zoom Controls + Add Photo FAB) */}
      <div className="absolute bottom-24 right-5 sm:bottom-8 sm:right-8 z-30 flex flex-col items-end gap-3 pointer-events-none">
        {addPhotoMode !== 'PHOTOS_SELECTED' && (
          <MapZoomControls
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            canZoomIn={currentZoom < 20}
            canZoomOut={currentZoom > 2}
          />
        )}

        {addPhotoMode === 'NONE' && !activeTrip && (
          <button
            onClick={() => {
              setSelectedNode(null);
              setSelectedClusterDetail(null);
              setSearchedLocationPin(null);
              setAddPhotoMode('SELECT_LOCATION');
            }}
            className="pointer-events-auto flex items-center gap-2 py-3.5 px-5 rounded-full bg-pinpic-coral hover:bg-pinpic-coral/95 text-white font-bold shadow-xl shadow-pinpic-coral/30 hover:scale-105 active:scale-95 transition-all animate-in fade-in zoom-in-90"
          >
            <Plus className="w-5 h-5 stroke-[2.5]" />
            <span className="text-sm">Pin Photo</span>
          </button>
        )}
      </div>

      {/* OpenStreetMap with Android App Map Theme Palette */}
      <PinPicMapContainer
        mapRef={mapRef}
        center={mapCenter}
        zoom={mapZoom}
        boundsFit={boundsFit}
        isSelectingLocation={addPhotoMode === 'SELECT_LOCATION' || addPhotoMode === 'LOCATION_SELECTED'}
        onCameraChange={handleCameraChange}
        onMapClick={handleMapClick}
      >
        {/* Normal clusters (Faded out when in activeTrip filter mode) */}
        {visibleNodes.map((node) => (
          <PinPicClusterMarker
            key={`cluster-${clusterRadius}-${node.id}`}
            node={node}
            isSelected={selectedNode?.id === node.id}
            isDimmed={Boolean(activeTrip)}
            onClick={handleNodeClick}
          />
        ))}

        {/* Route Polyline Connecting Stops (Only for 'trip' and 'day_out' collections) */}
        {activeTrip &&
          (activeTrip.type === 'trip' || activeTrip.type === 'day_out') &&
          tripPathCoordinates.length > 1 && (
            <Polyline
              positions={tripPathCoordinates}
              pathOptions={{
                color: activeTrip.type === 'day_out' ? '#f59e0b' : '#f56a41',
                weight: 4,
                opacity: 0.9,
                dashArray: '8, 8',
                lineCap: 'round',
                lineJoin: 'round',
              }}
            />
          )}

        {/* Trip Stop Markers with Chronological Badges */}
        {activeTrip &&
          tripPhotosWithCoords.map((photo, idx) => (
            <TripStopMarker
              key={`trip-stop-${photo.photoId || idx}`}
              photo={photo}
              index={idx}
              isCurrentReplay={isReplaying && replayIndex === idx}
              isSelected={selectedTripPhoto?.photoId === photo.photoId}
              onClick={(clicked) => {
                setSelectedNode(null);
                setSelectedClusterDetail(null);
                setSelectedTripPhoto(null);
                setFullScreenPhotos(tripPhotosWithCoords);
                setFullScreenIndex(idx);
              }}
            />
          ))}

        {selectedAddPhotoLocation && (
          <DroppedPinMarker
            position={selectedAddPhotoLocation}
            onDragEnd={(newPos) => setSelectedAddPhotoLocation(newPos)}
          />
        )}

        {addPhotoMode === 'NONE' && searchedLocationPin && (
          <DroppedPinMarker position={searchedLocationPin} />
        )}
      </PinPicMapContainer>

      {/* Trip Replay Controls Overlay */}
      {isReplaying && (
        <TripReplayOverlay
          photos={tripPhotosWithCoords}
          currentIndex={replayIndex}
          isPlaying={isReplayPlaying}
          playbackSpeed={replaySpeed}
          onPlayPause={(playing) => setIsReplayPlaying(playing)}
          onPrevious={() => setReplayIndex((prev) => Math.max(0, prev - 1))}
          onNext={() =>
            setReplayIndex((prev) => Math.min(tripPhotosWithCoords.length - 1, prev + 1))
          }
          onSpeedChange={(speed) => setReplaySpeed(speed)}
          onClose={() => setIsReplaying(false)}
          onSelectPhoto={(photo) => {
            setFullScreenPhotos([photo]);
            setFullScreenIndex(0);
          }}
        />
      )}

      {/* Add Photo 3-Step Bottom Sheet */}
      <AddPhotoBottomSheet
        addPhotoMode={addPhotoMode}
        selectedLocation={selectedAddPhotoLocation}
        pendingPhotos={pendingPhotos}
        onSelectPhotos={handleSelectPhotos}
        onRemovePhoto={handleRemovePhoto}
        dateText={dateText}
        onDateTextChange={setDateText}
        onOpenDatePicker={() => setIsDatePickerOpen(true)}
        timeText={timeText}
        onTimeTextChange={setTimeText}
        onOpenTimePicker={() => setIsTimePickerOpen(true)}
        visibility={addPhotoVisibility}
        onVisibilityChange={setAddPhotoVisibility}
        onSubmit={handleSubmitAddPhotos}
        onCancel={handleCancelAddPhoto}
        isUploading={isUploading}
        uploadProgress={uploadProgress}
      />

      {/* Date Picker Modal */}
      <DatePickerModal
        isOpen={isDatePickerOpen}
        onClose={() => setIsDatePickerOpen(false)}
        initialDate={dateText}
        onSelectDate={(newDate) => setDateText(newDate)}
      />

      {/* Time Picker Modal */}
      <TimePickerModal
        isOpen={isTimePickerOpen}
        onClose={() => setIsTimePickerOpen(false)}
        initialTime={timeText}
        onSelectTime={(newTime) => setTimeText(newTime)}
      />

      {/* Selected Single Photo Card */}
      {addPhotoMode === 'NONE' && !isReplaying && selectedPhotoForCard && (
        <SelectedPhotoCard
          photo={selectedPhotoForCard}
          onClose={() => {
            setSelectedNode(null);
            setSelectedTripPhoto(null);
          }}
          onEdit={(photo) => setEditingPhoto(photo)}
          onViewFull={() => {
            setFullScreenPhotos([selectedPhotoForCard]);
            setFullScreenIndex(0);
          }}
        />
      )}

      {/* Selected Aggregate / Leaf Cluster Mini Gallery Sheet */}
      {addPhotoMode === 'NONE' && !activeTrip && (
        <SelectedClusterSheet
          cluster={selectedClusterDetail}
          onClose={() => {
            setSelectedClusterDetail(null);
            setSelectedNode(null);
          }}
          onSelectPhoto={(photo) => {
            setFullScreenPhotos(selectedClusterDetail.photos);
            const idx = selectedClusterDetail.photos.findIndex(
              (p) => (p.photoId || p.id) === (photo.photoId || photo.id)
            );
            setFullScreenIndex(Math.max(0, idx));
          }}
          onAddClick={() => setIsAddToClusterOpen(true)}
          onEditPhoto={(photo) => setEditingPhoto(photo)}
          onChangeVisibility={(targetPhotos) => {
            const ids = (targetPhotos || []).map((p) => p.photoId || p.id).filter(Boolean);
            if (ids.length === 0) return;
            setVisibilityTargetPhoto(targetPhotos.length === 1 ? targetPhotos[0] : null);
            setVisibilityTargetIds(ids);
          }}
          onDownloadPhotos={async (photoIds) => {
            if (!photoIds || photoIds.length === 0) return;
            try {
              const result = await downloadSelectedPhotos(photoIds);
              if (result.downloadedCount === 0) {
                showToast('Could not download photo(s). Please check your connection.', 'error');
              } else if (result.isZip) {
                showToast(`Downloaded ${result.downloadedCount} photos as ZIP`, 'success');
              } else {
                showToast('Photo downloaded', 'success');
              }
            } catch (err) {
              console.error('Download error:', err);
              showToast('Failed to download photo(s)', 'error');
            }
          }}
          onDeletePhotos={async (photoIds) => {
            if (!photoIds || photoIds.length === 0) return;
            try {
              await localPhotoRepository.deletePhotos(photoIds);
              const deletedSet = new Set(photoIds);
              showToast(
                `Deleted ${photoIds.length} ${photoIds.length === 1 ? 'photo' : 'photos'}`,
                'success'
              );
              setSelectedClusterDetail((prev) => {
                if (!prev?.photos) return prev;
                const remaining = prev.photos.filter(
                  (p) => !deletedSet.has(p.photoId || p.id)
                );
                return remaining.length > 0
                  ? { ...prev, photos: remaining, photoCount: remaining.length }
                  : null;
              });
              fetchAndIndexClusters();
            } catch (err) {
              console.error('Delete photos error:', err);
              showToast('Failed to delete photos', 'error');
            }
          }}
          onUpdateThumbnail={async (localClusterId, thumbnailPhotoId) => {
            try {
              const ok = await localPhotoRepository.updateClusterThumbnail(
                localClusterId,
                thumbnailPhotoId
              );
              if (ok) {
                showToast('Cluster cover updated', 'success');
                setSelectedClusterDetail((prev) => {
                  if (!prev) return prev;
                  const matched = prev.photos.find(
                    (p) => (p.photoId || p.id) === thumbnailPhotoId
                  );
                  return matched ? { ...prev, thumbnail: matched } : prev;
                });
                fetchAndIndexClusters();
              }
            } catch (err) {
              console.error('Update thumbnail error:', err);
              showToast('Failed to update cover photo', 'error');
            }
          }}
        />
      )}

      {/* Add Photos to Cluster Modal */}
      <AddToClusterModal
        isOpen={isAddToClusterOpen}
        cluster={selectedClusterDetail}
        existingPhotoIds={
          new Set((selectedClusterDetail?.photos || []).map((p) => p.photoId || p.id))
        }
        userId={user?.userId}
        onClose={() => setIsAddToClusterOpen(false)}
        onAddNewPhotos={async ({ photos, visibility }) => {
          if (!selectedClusterDetail) return;
          try {
            const { clusterId: nextLocalClusterId } =
              await localPhotoRepository.addNewPhotosToCluster({
                localClusterId: selectedClusterDetail.localClusterId,
                photos,
                location: selectedClusterDetail.location,
                userId: user?.userId,
                visibility,
              });
            showToast(
              `Added ${photos.length} ${photos.length === 1 ? 'photo' : 'photos'} to cluster`,
              'success'
            );
            const refreshed = nextLocalClusterId
              ? await localPhotoRepository.getPhotosOfCluster(nextLocalClusterId)
              : null;
            if (refreshed && refreshed.length > 0) {
              setSelectedClusterDetail((prev) =>
                prev
                  ? {
                      ...prev,
                      localClusterId: nextLocalClusterId,
                      isMergedCluster: false,
                      photos: refreshed,
                      photoCount: refreshed.length,
                    }
                  : prev
              );
            }
            fetchAndIndexClusters();
          } catch (err) {
            console.error('Failed to add new photos to cluster:', err);
            showToast('Failed to add photos', 'error');
          }
        }}
        onAddExistingPhotos={async (photoIds) => {
          if (!selectedClusterDetail || !photoIds.length) return;
          try {
            const { clusterId: nextLocalClusterId, movedCount } =
              await localPhotoRepository.movePhotosToCluster(
                photoIds,
                selectedClusterDetail.localClusterId,
                selectedClusterDetail.location
              );
            showToast(
              `Moved ${movedCount || photoIds.length} ${(movedCount || photoIds.length) === 1 ? 'photo' : 'photos'} to cluster`,
              'success'
            );
            const refreshed = nextLocalClusterId
              ? await localPhotoRepository.getPhotosOfCluster(nextLocalClusterId)
              : null;
            if (refreshed && refreshed.length > 0) {
              setSelectedClusterDetail((prev) =>
                prev
                  ? {
                      ...prev,
                      localClusterId: nextLocalClusterId,
                      isMergedCluster: false,
                      photos: refreshed,
                      photoCount: refreshed.length,
                    }
                  : prev
              );
            }
            fetchAndIndexClusters();
          } catch (err) {
            console.error('Failed to move existing photos into cluster:', err);
            showToast('Failed to move photos', 'error');
          }
        }}
      />

      {/* Full-Screen Image Viewer */}
      <FullScreenImageViewer
        photos={fullScreenPhotos}
        initialIndex={fullScreenIndex}
        isOpen={fullScreenPhotos.length > 0}
        onClose={() => setFullScreenPhotos([])}
        onEdit={(photo) => setEditingPhoto(photo)}
        onVisibilityChange={(photo) => setVisibilityTargetPhoto(photo)}
        onDownload={async (photo) => {
          const photoId = photo?.photoId || photo?.id;
          if (!photoId) return;
          try {
            const result = await downloadSelectedPhotos([photoId]);
            if (result.downloadedCount === 0) {
              showToast('Could not download photo. Please check your connection.', 'error');
            } else {
              showToast('Photo downloaded', 'success');
            }
          } catch (err) {
            console.error('Download error:', err);
            showToast('Failed to download photo', 'error');
          }
        }}
        onDelete={async (photoId) => {
          try {
            await localPhotoRepository.deletePhotos([photoId]);
            showToast('Photo deleted', 'success');
            setFullScreenPhotos((prev) =>
              prev.filter((p) => (p.photoId || p.id) !== photoId)
            );
            setSelectedClusterDetail((prev) => {
              if (!prev?.photos) return prev;
              const remaining = prev.photos.filter(
                (p) => (p.photoId || p.id) !== photoId
              );
              return remaining.length > 0
                ? { ...prev, photos: remaining, photoCount: remaining.length }
                : null;
            });
            fetchAndIndexClusters();
          } catch (err) {
            console.error('Delete photo error:', err);
            showToast('Failed to delete photo', 'error');
          }
        }}
      />

      {/* Change Visibility Modal */}
      <ChangeVisibilityModal
        isOpen={Boolean(visibilityTargetPhoto) || visibilityTargetIds.length > 0}
        selectedCount={
          visibilityTargetIds.length > 0
            ? visibilityTargetIds.length
            : visibilityTargetPhoto
              ? 1
              : 0
        }
        initialVisibility={visibilityTargetPhoto?.visibility || 'PUBLIC'}
        onClose={() => {
          setVisibilityTargetPhoto(null);
          setVisibilityTargetIds([]);
        }}
        onApply={async (newVisibility) => {
          const targetIds =
            visibilityTargetIds.length > 0
              ? visibilityTargetIds
              : visibilityTargetPhoto
                ? [visibilityTargetPhoto.photoId || visibilityTargetPhoto.id].filter(Boolean)
                : [];
          if (targetIds.length === 0) return;
          const idSet = new Set(targetIds);
          try {
            await localPhotoRepository.updatePhotosVisibility(targetIds, newVisibility);
            showToast(`Updated visibility to ${newVisibility}`, 'success');
            setFullScreenPhotos((prev) =>
              prev.map((p) =>
                idSet.has(p.photoId || p.id) ? { ...p, visibility: newVisibility } : p
              )
            );
            setSelectedClusterDetail((prev) => {
              if (!prev?.photos) return prev;
              return {
                ...prev,
                photos: prev.photos.map((p) =>
                  idSet.has(p.photoId || p.id) ? { ...p, visibility: newVisibility } : p
                ),
              };
            });
            setVisibilityTargetPhoto(null);
            setVisibilityTargetIds([]);
            fetchAndIndexClusters();
          } catch (err) {
            console.error('Visibility update error:', err);
            showToast('Failed to update visibility', 'error');
          }
        }}
      />

      {/* Edit Photo Details Modal */}
      <EditPhotoModal
        isOpen={Boolean(editingPhoto)}
        photo={editingPhoto}
        onClose={() => setEditingPhoto(null)}
        onSaved={(updated) => {
          if (updated) {
            setFullScreenPhotos((prev) =>
              prev.map((p) =>
                (p.localPhotoId && p.localPhotoId === updated.localPhotoId) ||
                (p.photoId && p.photoId === updated.photoId)
                  ? { ...p, ...updated }
                  : p
              )
            );
            if (!updated.location) {
              setSelectedNode(null);
              setSelectedTripPhoto(null);
              setSelectedClusterDetail((prev) => {
                if (!prev?.photos) return prev;
                const remaining = prev.photos.filter(
                  (p) =>
                    !(p.localPhotoId && p.localPhotoId === updated.localPhotoId) &&
                    !(p.photoId && p.photoId === updated.photoId)
                );
                return remaining.length > 0
                  ? { ...prev, photos: remaining, photoCount: remaining.length }
                  : null;
              });
            } else {
              setSelectedClusterDetail((prev) => {
                if (!prev?.photos) return prev;
                const nextPhotos = prev.photos.map((p) =>
                  (p.localPhotoId && p.localPhotoId === updated.localPhotoId) ||
                  (p.photoId && p.photoId === updated.photoId)
                    ? { ...p, ...updated }
                    : p
                );
                return { ...prev, photos: nextPhotos };
              });
              if (
                selectedTripPhoto &&
                ((selectedTripPhoto.localPhotoId && selectedTripPhoto.localPhotoId === updated.localPhotoId) ||
                  (selectedTripPhoto.photoId && selectedTripPhoto.photoId === updated.photoId))
              ) {
                setSelectedTripPhoto((prev) => (prev ? { ...prev, ...updated } : null));
              }
              if (selectedNode?.originalCluster?.photos?.[0]) {
                setSelectedNode((prev) => {
                  if (!prev?.originalCluster?.photos) return prev;
                  const nextPhotos = prev.originalCluster.photos.map((p) =>
                    (p.localPhotoId && p.localPhotoId === updated.localPhotoId) ||
                    (p.photoId && p.photoId === updated.photoId)
                      ? { ...p, ...updated }
                      : p
                  );
                  return {
                    ...prev,
                    lat: updated.location?.latitude ?? prev.lat,
                    lon: updated.location?.longitude ?? prev.lon,
                    originalCluster: {
                      ...prev.originalCluster,
                      visibility: updated.visibility ?? prev.originalCluster.visibility,
                      location: updated.location ?? prev.originalCluster.location,
                      photos: nextPhotos,
                    },
                  };
                });
              }
            }
          }
          fetchAndIndexClusters();
        }}
      />
    </div>
  );
};

export default MapPage;
