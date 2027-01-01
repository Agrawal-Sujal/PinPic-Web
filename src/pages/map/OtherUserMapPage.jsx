import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { userApi } from '../../api/userApi';
import { useClusterRadius } from '../../hooks/useClusterRadius';
import PinPicMapContainer from '../../components/map/PinPicMapContainer';
import PinPicClusterMarker from '../../components/map/PinPicClusterMarker';
import ClusterRadiusControl from '../../components/map/ClusterRadiusControl';
import MapZoomControls from '../../components/map/MapZoomControls';
import SelectedPhotoCard from '../../components/map/SelectedPhotoCard';
import SelectedClusterSheet from '../../components/map/SelectedClusterSheet';
import FullScreenImageViewer from '../../components/common/FullScreenImageViewer';
import MapClusteringSystem, { createOverviewBoundsFit } from '../../domain/map/MapClusteringSystem';

export const OtherUserMapPage = () => {
  const { userId } = useParams();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const clusteringSystem = useRef(new MapClusteringSystem());
  const [profile, setProfile] = useState(null);
  const [clustersData, setClustersData] = useState([]);
  const [visibleNodes, setVisibleNodes] = useState([]);
  const [loading, setLoading] = useState(true);

  const mapRef = useRef(null);
  const [mapCenter, setMapCenter] = useState({ lat: 20.5937, lng: 78.9629 });
  const [mapZoom, setMapZoom] = useState(5);
  const [currentZoom, setCurrentZoom] = useState(5);
  const [boundsFit, setBoundsFit] = useState(null);
  const lastCameraRef = useRef(null);
  const hasAutoCenteredRef = useRef(false);

  const [selectedNode, setSelectedNode] = useState(null);
  const [selectedClusterDetail, setSelectedClusterDetail] = useState(null);

  const [fullScreenPhotos, setFullScreenPhotos] = useState([]);
  const [fullScreenIndex, setFullScreenIndex] = useState(0);

  const { clusterRadius, ensureLoadedRadius, changeClusterRadius } = useClusterRadius();

  const fetchMapData = useCallback(async () => {
    try {
      setLoading(true);
      const [profileRes, clustersRes, activeRadius] = await Promise.all([
        userApi.getUserProfile(userId).catch(() => null),
        userApi.getUserClusters(userId).catch(() => []),
        ensureLoadedRadius(),
      ]);

      if (profileRes) setProfile(profileRes);
      const clusters = clustersRes || [];
      setClustersData(clusters);

      // Build KD-Tree spatial index over other user's clusters
      clusteringSystem.current.build(clusters, activeRadius);

      if (!hasAutoCenteredRef.current) {
        const overviewBounds = createOverviewBoundsFit(clusters);
        if (overviewBounds) {
          hasAutoCenteredRef.current = true;
          setBoundsFit(overviewBounds);
        }
      }

      if (lastCameraRef.current) {
        const { bbox, zoom } = lastCameraRef.current;
        const nodes = clusteringSystem.current.getClusters(bbox, zoom);
        setVisibleNodes(nodes);
      }
    } catch (err) {
      console.error('Error fetching other user map data:', err);
      showToast('Failed to load user map', 'error');
    } finally {
      setLoading(false);
    }
  }, [userId, showToast, ensureLoadedRadius]);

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
    hasAutoCenteredRef.current = false;
    if (userId) fetchMapData();
  }, [userId, fetchMapData]);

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
    setSelectedNode(node);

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
        name: 'Shared Moment',
        photoUrl: node.thumbnailUrl,
        location: { latitude: node.lat, longitude: node.lon },
      });
    }

    if (node.isCluster || photos.length > 1) {
      setSelectedClusterDetail({
        clusterId: node.pointId || String(node.id),
        photoCount: photos.length || node.count,
        location: { latitude: node.lat, longitude: node.lon },
        photos,
      });
    } else if (photos.length === 1) {
      const singlePhoto = photos[0];
      const normalizedPhoto = {
        ...singlePhoto,
        photoId: singlePhoto.photoId || singlePhoto.id || node.pointId || String(node.id),
        name: singlePhoto.name || singlePhoto.photoName || 'Shared Moment',
        photoUrl: singlePhoto.photoUrl || singlePhoto.previewUrl || node.thumbnailUrl,
        location: singlePhoto.location || { latitude: node.lat, longitude: node.lon },
        takenAt: singlePhoto.takenAt || null,
        visibility: singlePhoto.visibility || node.originalCluster?.visibility || 'PUBLIC',
      };
      setSelectedNode(null);
      setSelectedClusterDetail(null);
      setFullScreenPhotos([normalizedPhoto]);
      setFullScreenIndex(0);
    }
  }, []);

  const selectedPhotoForCard = selectedNode && !selectedNode.isCluster && selectedNode.count === 1
    ? (() => {
        const singlePhoto = selectedNode.originalCluster?.photos?.[0];
        if (!singlePhoto) return null;
        return {
          ...singlePhoto,
          photoId: singlePhoto.photoId,
          name: singlePhoto.name || singlePhoto.photoName || 'Shared Moment',
          photoUrl: singlePhoto.photoUrl || singlePhoto.previewUrl || selectedNode.thumbnailUrl,
          location: singlePhoto.location || { latitude: selectedNode.lat, longitude: selectedNode.lon },
          takenAt: singlePhoto.takenAt || null,
          visibility: singlePhoto.visibility || selectedNode.originalCluster?.visibility || 'PUBLIC',
        };
      })()
    : null;

  return (
    <div className="relative w-full h-screen overflow-hidden">
      {/* Top Header Floating & Cluster Radius Control */}
      <div className="absolute top-4 left-4 z-30 flex flex-col items-start gap-2 pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            onClick={() => navigate(-1)}
            className="p-2.5 rounded-full backdrop-blur-md bg-pinpic-surface-light/90 dark:bg-pinpic-surface-container-dark/90 border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-md hover:bg-black/5"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5 text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark" />
          </button>

          <div className="flex items-center gap-2.5 px-4 py-2 rounded-full backdrop-blur-md bg-pinpic-surface-light/90 dark:bg-pinpic-surface-container-dark/90 border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-md">
            <span className="text-xs font-bold truncate max-w-[150px]">
              {profile ? `@${profile.username}'s Map` : 'User Map'}
            </span>
            <span className="text-[11px] font-semibold text-pinpic-teal dark:text-pinpic-teal-dark border-l border-pinpic-border-light pl-2">
              {clustersData.length} clusters
            </span>
          </div>
        </div>

        <ClusterRadiusControl
          radius={clusterRadius}
          onChange={handleClusterRadiusChange}
        />
      </div>

      {/* Refresh Map Button */}
      <div className="absolute top-4 right-4 z-30 pointer-events-auto">
        <button
          onClick={fetchMapData}
          title="Refresh Map"
          className="p-3 rounded-full bg-pinpic-surface-light dark:bg-pinpic-surface-container-dark border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-lg hover:bg-black/5 text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark transition-transform active:scale-95"
        >
          <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Bottom Right Zoom Controls */}
      <div className="absolute bottom-8 right-5 sm:bottom-8 sm:right-8 z-20 pointer-events-none">
        <MapZoomControls
          onZoomIn={handleZoomIn}
          onZoomOut={handleZoomOut}
          canZoomIn={currentZoom < 20}
          canZoomOut={currentZoom > 2}
        />
      </div>

      <PinPicMapContainer
        mapRef={mapRef}
        center={mapCenter}
        zoom={mapZoom}
        boundsFit={boundsFit}
        onCameraChange={handleCameraChange}
      >
        {visibleNodes.map((node) => (
          <PinPicClusterMarker
            key={`cluster-${clusterRadius}-${node.id}`}
            node={node}
            isSelected={selectedNode?.id === node.id}
            onClick={handleNodeClick}
          />
        ))}
      </PinPicMapContainer>

      {selectedPhotoForCard && (
        <SelectedPhotoCard
          photo={selectedPhotoForCard}
          onClose={() => setSelectedNode(null)}
          onViewFull={() => {
            setFullScreenPhotos([selectedPhotoForCard]);
            setFullScreenIndex(0);
          }}
        />
      )}

      <SelectedClusterSheet
        cluster={selectedClusterDetail}
        onClose={() => setSelectedClusterDetail(null)}
        onSelectPhoto={(photo) => {
          setFullScreenPhotos(selectedClusterDetail.photos);
          const idx = selectedClusterDetail.photos.findIndex(
            (p) => (p.photoId || p.id) === (photo.photoId || photo.id)
          );
          setFullScreenIndex(Math.max(0, idx));
        }}
      />

      <FullScreenImageViewer
        photos={fullScreenPhotos}
        initialIndex={fullScreenIndex}
        isOpen={fullScreenPhotos.length > 0}
        onClose={() => setFullScreenPhotos([])}
      />
    </div>
  );
};

export default OtherUserMapPage;
