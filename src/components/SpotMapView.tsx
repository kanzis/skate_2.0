import {
  AdvancedMarker,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Compass,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  ShieldAlert,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiUrl, formatCoachFetchError } from '../lib/apiBase';
import {
  acceptMapTerms,
  hasAcceptedMapTerms,
  loadUserSpots,
  saveUserSpots,
} from '../lib/spotStorage';
import type { SkateSpot, SpotCheckResult, SpotRating } from '../types';

const BUILD_MAPS_API_KEY =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_GOOGLE_MAPS_API_KEY
    ? String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY).trim()
    : '';

// Initial map camera center when GPS has not been granted yet (viewport only — no hardcoded spots)
const DEFAULT_CENTER = { lat: 33.9866, lng: -118.4744 };

interface LiveSkatepark {
  id: string;
  name: string;
  lat: number;
  lng: number;
  address: string;
  rating?: number;
}

type SpotFilter = 'all' | 'parks' | 'green' | 'yellow' | 'red';

const SURFACE_PRESETS = [
  'Smooth flatground',
  'Low curb / box',
  'Bank / quarter',
  'Ledge / manual pad',
  'Stairs & handrail',
  'Rough / cracked',
];

function ratingColors(rating: SpotRating) {
  if (rating === 'green') {
    return {
      bg: '#22C55E',
      border: '#BBF7D0',
      text: 'text-[#39FF88]',
      badgeBg: 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200',
      label: 'Beginner Friendly',
      dot: 'bg-emerald-400',
    };
  }
  if (rating === 'red') {
    return {
      bg: '#EF4444',
      border: '#FECACA',
      text: 'text-rose-300',
      badgeBg: 'bg-rose-500/20 border-rose-400/50 text-rose-200',
      label: 'Pro & Legend Only',
      dot: 'bg-rose-500',
    };
  }
  return {
    bg: '#FACC15',
    border: '#FEF08A',
    text: 'text-amber-300',
    badgeBg: 'bg-amber-500/20 border-amber-400/50 text-amber-200',
    label: 'Intermediate',
    dot: 'bg-amber-400',
  };
}

function resizeSpotPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that photo.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode that image.'));
      img.onload = () => {
        const maxW = 720;
        const scale = Math.min(1, maxW / img.width);
        const w = Math.max(160, Math.round(img.width * scale));
        const h = Math.max(120, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not prepare photo encoder.'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        const comma = dataUrl.indexOf(',');
        resolve(comma >= 0 ? dataUrl.slice(comma + 1) : '');
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

interface ParkLoaderProps {
  searchCenter: { lat: number; lng: number };
  searchNonce: number;
  onParksLoaded: (parks: LiveSkatepark[]) => void;
  onLoadingChange: (loading: boolean) => void;
  onError: (msg: string | null) => void;
}

function SkateparkSearchController({
  searchCenter,
  searchNonce,
  onParksLoaded,
  onLoadingChange,
  onError,
}: ParkLoaderProps) {
  const map = useMap();
  const placesLib = useMapsLibrary('places');
  const lastKeyRef = useRef('');
  const inFlightRef = useRef(false);

  const callbacksRef = useRef({ onParksLoaded, onLoadingChange, onError });
  callbacksRef.current = { onParksLoaded, onLoadingChange, onError };

  const centerKey = `${searchCenter.lat.toFixed(3)}_${searchCenter.lng.toFixed(3)}_${searchNonce}`;

  useEffect(() => {
    if (!placesLib || !map) return;
    if (lastKeyRef.current === centerKey || inFlightRef.current) return;

    let cancelled = false;
    inFlightRef.current = true;
    callbacksRef.current.onLoadingChange(true);
    callbacksRef.current.onError(null);

    const run = async () => {
      try {
        const request = {
          textQuery: 'skatepark OR skate park',
          fields: ['displayName', 'location', 'formattedAddress', 'rating', 'businessStatus'],
          locationBias: {
            center: { lat: searchCenter.lat, lng: searchCenter.lng },
            radius: 15000,
          },
          maxResultCount: 18,
          language: 'en-US',
        };
        const { places } = await placesLib.Place.searchByText(request);
        if (cancelled) return;
        lastKeyRef.current = centerKey;

        const mapped: LiveSkatepark[] = [];
        for (const p of places ?? []) {
          const loc = p.location;
          if (!loc) continue;
          const lat = typeof loc.lat === 'function' ? loc.lat() : Number(loc.lat);
          const lng = typeof loc.lng === 'function' ? loc.lng() : Number(loc.lng);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
          mapped.push({
            id: p.id || `${lat}_${lng}`,
            name: p.displayName || 'Skatepark',
            lat,
            lng,
            address: p.formattedAddress || '',
            rating: typeof p.rating === 'number' ? p.rating : undefined,
          });
        }
        callbacksRef.current.onParksLoaded(mapped);
      } catch (err) {
        if (cancelled) return;
        lastKeyRef.current = centerKey;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT') || msg.includes('429')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          callbacksRef.current.onError('Nearby skatepark search hit the map quota limit. You can still drop and rate custom spots.');
        } else {
          callbacksRef.current.onError('Could not load nearby skateparks right now. Tap "Search here" to try again.');
        }
      } finally {
        inFlightRef.current = false;
        if (!cancelled) callbacksRef.current.onLoadingChange(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [placesLib, map, centerKey, searchCenter.lat, searchCenter.lng]);

  return null;
}

function MapCameraController({
  target,
}: {
  target: { lat: number; lng: number; zoom?: number; seq: number } | null;
}) {
  const map = useMap();
  useEffect(() => {
    if (!map || !target) return;
    map.panTo({ lat: target.lat, lng: target.lng });
    if (target.zoom) {
      map.setZoom(target.zoom);
    }
  }, [map, target]);
  return null;
}

function ReadCenterHelper({
  onReadRef,
}: {
  onReadRef: React.MutableRefObject<(() => { lat: number; lng: number } | null) | null>;
}) {
  const map = useMap();
  useEffect(() => {
    onReadRef.current = () => {
      if (!map) return null;
      const c = map.getCenter();
      if (!c) return null;
      return { lat: c.lat(), lng: c.lng() };
    };
    return () => {
      onReadRef.current = null;
    };
  }, [map, onReadRef]);
  return null;
}

export function SpotMapView() {
  const [termsAccepted, setTermsAccepted] = useState(() => hasAcceptedMapTerms());
  const [showTermsModal, setShowTermsModal] = useState(() => !hasAcceptedMapTerms());
  const [mapsApiKey, setMapsApiKey] = useState<string>(BUILD_MAPS_API_KEY);
  const [mapsKeyLoading, setMapsKeyLoading] = useState<boolean>(!BUILD_MAPS_API_KEY);

  useEffect(() => {
    if (BUILD_MAPS_API_KEY) return;
    let cancelled = false;
    fetch(apiUrl('/api/maps-config'))
      .then((r) => r.json())
      .then((d: { apiKey?: string }) => {
        if (!cancelled && typeof d.apiKey === 'string' && d.apiKey.trim()) {
          setMapsApiKey(d.apiKey.trim());
        }
      })
      .catch(() => {
        // Leave empty; friendly message below handles offline/unavailable state
      })
      .finally(() => {
        if (!cancelled) setMapsKeyLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const [userSpots, setUserSpots] = useState<SkateSpot[]>(() => loadUserSpots());
  const [parks, setParks] = useState<LiveSkatepark[]>([]);
  const [parksLoading, setParksLoading] = useState(false);
  const [parksError, setParksError] = useState<string | null>(null);

  const [filter, setFilter] = useState<SpotFilter>('all');
  const [searchCenter, setSearchCenter] = useState(DEFAULT_CENTER);
  const [searchNonce, setSearchNonce] = useState(1);
  const [cameraTarget, setCameraTarget] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    seq: number;
  } | null>(null);

  const [markingMode, setMarkingMode] = useState(false);
  const [draftPin, setDraftPin] = useState<{ lat: number; lng: number } | null>(null);
  const [spotName, setSpotName] = useState('');
  const [spotSurface, setSpotSurface] = useState(SURFACE_PRESETS[0]);
  const [spotNotes, setSpotNotes] = useState('');
  const [spotPhotoB64, setSpotPhotoB64] = useState<string | null>(null);
  const [spotPhotoLabel, setSpotPhotoLabel] = useState('');
  const [checkingSpot, setCheckingSpot] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);

  const [selectedPark, setSelectedPark] = useState<LiveSkatepark | null>(null);
  const [selectedSpot, setSelectedSpot] = useState<SkateSpot | null>(null);
  const [locating, setLocating] = useState(false);

  const [voicePlayingId, setVoicePlayingId] = useState<string | null>(null);
  const [voiceLoadingId, setVoiceLoadingId] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const readCenterRef = useRef<(() => { lat: number; lng: number } | null) | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    saveUserSpots(userSpots);
  }, [userSpots]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  const stopVoice = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    setVoicePlayingId(null);
  };

  const handleSpeakSpot = async (spot: SkateSpot) => {
    setVoiceError(null);
    if (voicePlayingId === spot.id) {
      stopVoice();
      return;
    }
    stopVoice();

    const text = [
      `${spot.name}.`,
      `Traffic light rating: ${spot.rating.toUpperCase()}, ${spot.levelLabel}.`,
      spot.summary,
      spot.coachTip ? `Tip: ${spot.coachTip}` : '',
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, 900);

    setVoiceLoadingId(spot.id);
    try {
      const res = await fetch(apiUrl('/api/coach-voice'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, tone: 'encouraging' }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'Could not play coach voice right now.');
      }
      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      audioRef.current = audio;
      audio.onended = () => setVoicePlayingId(null);
      audio.onerror = () => setVoicePlayingId(null);
      setVoicePlayingId(spot.id);
      await audio.play();
    } catch (err) {
      setVoiceError(formatCoachFetchError(err, 'Coach voice unavailable right now.'));
    } finally {
      setVoiceLoadingId(null);
    }
  };

  const handleAcceptTerms = () => {
    acceptMapTerms();
    setTermsAccepted(true);
    setShowTermsModal(false);
  };

  const handleUseLocation = () => {
    if (!navigator.geolocation) {
      setParksError('Location is not available on this device. Pan the map and tap "Search here".');
      return;
    }
    setLocating(true);
    setParksError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setSearchCenter(next);
        setSearchNonce((n) => n + 1);
        setCameraTarget({ ...next, zoom: 13, seq: Date.now() });
        setLocating(false);
      },
      () => {
        setParksError('Location permission denied. Pan the map anywhere and tap "Search here".');
        setLocating(false);
      },
      { enableHighAccuracy: false, timeout: 10000 }
    );
  };

  const handleSearchHere = () => {
    const c = readCenterRef.current?.();
    if (!c) return;
    setSearchCenter(c);
    setSearchNonce((n) => n + 1);
  };

  const handleMapClick = useCallback(
    (ev: { detail?: { latLng?: { lat: number; lng: number } | null } }) => {
      const ll = ev.detail?.latLng;
      if (!ll) return;
      if (!markingMode) {
        setSelectedPark(null);
        setSelectedSpot(null);
        return;
      }
      setSelectedPark(null);
      setSelectedSpot(null);
      setCheckError(null);
      setDraftPin({ lat: ll.lat, lng: ll.lng });
    },
    [markingMode]
  );

  const handlePickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const b64 = await resizeSpotPhoto(file);
      setSpotPhotoB64(b64);
      setSpotPhotoLabel(file.name);
      setCheckError(null);
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : 'Could not attach that photo.');
    }
  };

  const handleCheckAndSaveSpot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftPin) return;
    setCheckError(null);

    if (!spotNotes.trim() && !spotSurface.trim() && !spotPhotoB64) {
      setCheckError('Describe the spot surface/hazards or add a quick photo so the coach can check it.');
      return;
    }

    setCheckingSpot(true);
    try {
      const res = await fetch(apiUrl('/api/check-spot'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: spotName.trim() || 'Marked Spot',
          surface: spotSurface,
          description: spotNotes.trim(),
          lat: draftPin.lat,
          lng: draftPin.lng,
          photoBase64: spotPhotoB64 ?? undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        result?: SpotCheckResult;
        error?: string;
      };
      if (!res.ok || !data.result) {
        throw new Error(data.error || 'Could not evaluate that spot right now.');
      }

      const r = data.result;
      const saved: SkateSpot = {
        id: `spot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        name: spotName.trim() || 'Marked Spot',
        lat: draftPin.lat,
        lng: draftPin.lng,
        description: spotNotes.trim(),
        surface: spotSurface,
        rating: r.rating,
        levelLabel: r.levelLabel,
        skateable: r.skateable,
        summary: r.summary,
        hazards: r.hazards,
        recommendedTricks: r.recommendedTricks,
        coachTip: r.coachTip,
        createdAt: new Date().toISOString(),
      };

      setUserSpots((prev) => [saved, ...prev]);
      setSelectedSpot(saved);
      setDraftPin(null);
      setMarkingMode(false);
      setSpotName('');
      setSpotNotes('');
      setSpotPhotoB64(null);
      setSpotPhotoLabel('');
    } catch (err) {
      setCheckError(formatCoachFetchError(err, 'Could not check that spot right now.'));
    } finally {
      setCheckingSpot(false);
    }
  };

  const handleDeleteSpot = (id: string) => {
    stopVoice();
    setUserSpots((prev) => prev.filter((s) => s.id !== id));
    if (selectedSpot?.id === id) setSelectedSpot(null);
  };

  const visibleParks = filter === 'all' || filter === 'parks' ? parks : [];
  const visibleSpots = userSpots.filter((s) => {
    if (filter === 'all') return true;
    if (filter === 'parks') return false;
    return s.rating === filter;
  });

  const greenCount = userSpots.filter((s) => s.rating === 'green').length;
  const yellowCount = userSpots.filter((s) => s.rating === 'yellow').length;
  const redCount = userSpots.filter((s) => s.rating === 'red').length;

  return (
    <div className="flex flex-col gap-4 pb-8">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Skate Spot Map
          </h1>
          <p className="text-sm text-[#9DB2CE] mt-0.5">
            Real skateparks load automatically. Tap <span className="text-white font-semibold">Mark a Spot</span> to have your coach rate any street spot with a traffic light.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowTermsModal(true)}
          className="self-start sm:self-auto min-h-[36px] px-3 rounded-xl border border-[#244680] bg-[#0D1D3A] hover:border-[#39FF88] text-xs font-semibold text-[#CBD5E1] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
          Terms &amp; Safety
        </button>
      </div>

      {/* Action Controls + Traffic Light Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (!termsAccepted) {
              setShowTermsModal(true);
              return;
            }
            setMarkingMode((m) => !m);
            setDraftPin(null);
            setCheckError(null);
          }}
          className={`min-h-[42px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
            markingMode
              ? 'bg-[#3B82F6] text-white'
              : 'bg-[#39FF88] hover:bg-[#22E574] text-[#042312]'
          }`}
        >
          {markingMode ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          {markingMode ? 'Cancel marking' : 'Mark a Spot'}
        </button>

        <button
          type="button"
          onClick={handleUseLocation}
          disabled={locating}
          className="min-h-[42px] px-3.5 rounded-xl border border-[#244680] bg-[#0D1D3A] hover:bg-[#132952] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
        >
          {locating ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#39FF88]" /> : <Compass className="w-3.5 h-3.5 text-[#39FF88]" />}
          My Location
        </button>

        <button
          type="button"
          onClick={handleSearchHere}
          disabled={parksLoading}
          className="min-h-[42px] px-3.5 rounded-xl border border-[#244680] bg-[#0D1D3A] hover:bg-[#132952] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#60A5FA] ${parksLoading ? 'animate-spin' : ''}`} />
          Search parks here
        </button>
      </div>

      {/* Traffic-Light Legend & Filter Strip */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {(
          [
            { id: 'all', label: `All (${parks.length + userSpots.length})`, dot: 'bg-[#60A5FA]' },
            { id: 'parks', label: `Parks (${parks.length})`, dot: 'bg-[#3B82F6]' },
            { id: 'green', label: `Green · Beginner (${greenCount})`, dot: 'bg-emerald-400' },
            { id: 'yellow', label: `Yellow · Mid (${yellowCount})`, dot: 'bg-amber-400' },
            { id: 'red', label: `Red · Pro/Legend (${redCount})`, dot: 'bg-rose-500' },
          ] as const
        ).map((item) => {
          const active = filter === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
              className={`min-h-[34px] px-3 rounded-lg border font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#12264A] border-[#39FF88] text-white'
                  : 'bg-[#08152B] border-[#1E3A6B] text-[#9DB2CE] hover:text-white'
              }`}
            >
              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${item.dot}`} />
              {item.label}
            </button>
          );
        })}
      </div>

      {markingMode && !draftPin && (
        <div className="rounded-xl bg-[#3B82F6]/20 border border-[#60A5FA]/50 px-4 py-2.5 text-xs font-medium text-blue-100 flex items-center gap-2">
          <MapPin className="w-4 h-4 text-[#39FF88] shrink-0" />
          Tap anywhere on the map to drop your spot pin and let the coach check it.
        </div>
      )}

      {parksError && (
        <div className="rounded-xl bg-amber-500/15 border border-amber-400/40 px-4 py-2.5 text-xs text-amber-200 font-medium">
          {parksError}
        </div>
      )}

      {/* Map Container (Explicit Height Required!) */}
      <div className="relative w-full h-[54vh] min-h-[360px] sm:h-[500px] rounded-2xl overflow-hidden border border-[#1E3A6B] bg-[#040B18]">
        {!mapsApiKey ? (
          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center gap-2.5">
            {mapsKeyLoading ? (
              <>
                <Loader2 className="w-7 h-7 text-[#39FF88] animate-spin" />
                <p className="text-sm font-semibold text-white">Loading live skatepark map...</p>
              </>
            ) : (
              <>
                <MapPin className="w-8 h-8 text-[#60A5FA]" />
                <p className="text-sm font-semibold text-white">Live map is temporarily unavailable</p>
                <p className="text-xs text-[#9DB2CE] max-w-sm">
                  Reload the app in a moment after the server restarts to explore nearby skateparks and mark spots.
                </p>
              </>
            )}
          </div>
        ) : (
          <APIProvider apiKey={mapsApiKey} language="en" region="US">
            <GoogleMap
              defaultCenter={DEFAULT_CENTER}
              defaultZoom={12}
              mapId="DEMO_MAP_ID"
              gestureHandling="greedy"
              disableDefaultUI={false}
              streetViewControl={false}
              mapTypeControl={false}
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              onClick={handleMapClick}
              style={{ width: '100%', height: '100%' }}
            >
              <SkateparkSearchController
                searchCenter={searchCenter}
                searchNonce={searchNonce}
                onParksLoaded={setParks}
                onLoadingChange={setParksLoading}
                onError={setParksError}
              />
              <MapCameraController target={cameraTarget} />
              <ReadCenterHelper onReadRef={readCenterRef} />

              {/* Pre-marked Real Skateparks from Google Places */}
              {visibleParks.map((park) => (
                <AdvancedMarker
                  key={`park-${park.id}`}
                  position={{ lat: park.lat, lng: park.lng }}
                  title={park.name}
                  onClick={() => {
                    setSelectedSpot(null);
                    setSelectedPark(park);
                  }}
                >
                  <div className="px-2 py-1 rounded-full bg-[#071226] border-2 border-[#3B82F6] shadow-lg flex items-center gap-1 text-[10px] font-bold text-white whitespace-nowrap">
                    <span className="w-2 h-2 rounded-full bg-[#3B82F6]" />
                    Park
                  </div>
                </AdvancedMarker>
              ))}

              {/* User-Marked Spots with Traffic-Light Pins */}
              {visibleSpots.map((spot) => {
                const c = ratingColors(spot.rating);
                return (
                  <AdvancedMarker
                    key={spot.id}
                    position={{ lat: spot.lat, lng: spot.lng }}
                    title={`${spot.name} (${c.label})`}
                    onClick={() => {
                      setSelectedPark(null);
                      setSelectedSpot(spot);
                    }}
                  >
                    <div
                      className="w-7 h-7 rounded-full border-2 shadow-lg flex items-center justify-center"
                      style={{ backgroundColor: c.bg, borderColor: c.border }}
                    >
                      <span className="w-2 h-2 rounded-full bg-[#071226]/70" />
                    </div>
                  </AdvancedMarker>
                );
              })}

              {/* Pending Draft Pin */}
              {draftPin && (
                <AdvancedMarker position={draftPin} title="New spot pin">
                  <div className="w-8 h-8 rounded-full bg-[#39FF88] border-2 border-white shadow-xl flex items-center justify-center animate-pulse">
                    <MapPin className="w-4 h-4 text-[#042312]" />
                  </div>
                </AdvancedMarker>
              )}

              {/* InfoWindow for Skatepark */}
              {selectedPark && (
                <InfoWindow
                  position={{ lat: selectedPark.lat, lng: selectedPark.lng }}
                  onCloseClick={() => setSelectedPark(null)}
                >
                  <div className="text-[#071226] p-1 max-w-[220px]">
                    <div className="font-bold text-sm leading-snug">{selectedPark.name}</div>
                    {selectedPark.address && (
                      <div className="text-xs text-slate-600 mt-0.5">{selectedPark.address}</div>
                    )}
                    {typeof selectedPark.rating === 'number' && (
                      <div className="text-xs font-semibold text-blue-700 mt-1">
                        Google rating: {selectedPark.rating.toFixed(1)} / 5
                      </div>
                    )}
                  </div>
                </InfoWindow>
              )}
            </GoogleMap>
          </APIProvider>
        )}

        {parksLoading && (
          <div className="absolute top-3 left-3 px-3 py-1.5 rounded-full bg-[#071226]/90 border border-[#1E3A6B] text-xs font-medium text-slate-100 flex items-center gap-2 pointer-events-none">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#39FF88]" />
            Loading skateparks...
          </div>
        )}
      </div>

      {/* Draft Spot Form — Coach Skateability Check */}
      {draftPin && (
        <form
          onSubmit={handleCheckAndSaveSpot}
          className="bg-[#0D1D3A] border border-[#39FF88]/50 rounded-2xl p-5 flex flex-col gap-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-white">
                Check this spot with Coach
              </h2>
              <p className="text-xs text-[#9DB2CE] font-mono tabular-nums mt-0.5">
                {draftPin.lat.toFixed(5)}, {draftPin.lng.toFixed(5)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setDraftPin(null);
                setCheckError(null);
              }}
              aria-label="Close spot form"
              className="w-9 h-9 rounded-lg bg-[#08152B] border border-[#1E3A6B] flex items-center justify-center text-[#9DB2CE] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <input
            type="text"
            value={spotName}
            onChange={(e) => setSpotName(e.target.value)}
            placeholder="Spot name (e.g. Library 3-stair or Downtown curb)"
            maxLength={80}
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#244680] bg-[#08152B] text-sm text-white placeholder:text-[#6E86A8] focus:outline-none focus:border-[#39FF88]"
          />

          <div>
            <span className="block text-xs font-semibold text-[#9DB2CE] mb-1.5">
              Obstacle / ground type
            </span>
            <div className="flex flex-wrap gap-1.5">
              {SURFACE_PRESETS.map((preset) => {
                const active = spotSurface === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setSpotSurface(preset)}
                    className={`min-h-[34px] px-3 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#3B82F6] border-[#60A5FA] text-white'
                        : 'bg-[#08152B] border-[#1E3A6B] text-[#CBD5E1] hover:border-[#60A5FA]'
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          </div>

          <textarea
            value={spotNotes}
            onChange={(e) => setSpotNotes(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder="Describe ground smoothness, cracks, stair count, cars, people, lighting..."
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#244680] bg-[#08152B] text-sm text-white placeholder:text-[#6E86A8] focus:outline-none focus:border-[#39FF88]"
          />

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="min-h-[42px] px-3.5 rounded-xl border border-[#244680] bg-[#08152B] hover:border-[#39FF88] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Camera className="w-4 h-4 text-[#39FF88]" />
              {spotPhotoLabel ? 'Change photo' : 'Add spot photo (optional)'}
            </button>
            {spotPhotoLabel && (
              <span className="text-xs text-[#39FF88] truncate max-w-[180px]">
                {spotPhotoLabel}
              </span>
            )}
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePickPhoto}
              className="hidden"
            />
          </div>

          {checkError && (
            <p className="text-xs text-rose-200 bg-rose-500/15 border border-rose-400/35 rounded-xl px-3.5 py-2.5 font-medium" role="alert">
              {checkError}
            </p>
          )}

          <button
            type="submit"
            disabled={checkingSpot}
            className="w-full min-h-[48px] px-5 rounded-xl bg-[#39FF88] hover:bg-[#22E574] disabled:opacity-70 text-[#042312] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            {checkingSpot ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Coach is checking skateability...
              </>
            ) : (
              'Check Skateability & Save Spot'
            )}
          </button>
        </form>
      )}

      {/* Selected Custom Spot Detail Card */}
      {selectedSpot && (() => {
        const c = ratingColors(selectedSpot.rating);
        return (
          <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-5 flex flex-col gap-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold mb-1.5 ${c.badgeBg}`}>
                  <span className={`w-2 h-2 rounded-full ${c.dot}`} />
                  {selectedSpot.rating.toUpperCase()} · {selectedSpot.levelLabel}
                </div>
                <h2 className="font-display text-xl font-bold text-white leading-snug">
                  {selectedSpot.name}
                </h2>
                <p className="text-xs text-[#9DB2CE] mt-0.5">{selectedSpot.surface}</p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleSpeakSpot(selectedSpot)}
                  disabled={voiceLoadingId === selectedSpot.id}
                  className="min-h-[40px] px-3 rounded-xl bg-[#39FF88] hover:bg-[#22E574] text-[#042312] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-70"
                >
                  {voiceLoadingId === selectedSpot.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : voicePlayingId === selectedSpot.id ? (
                    <Square className="w-3 h-3 fill-current" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                  {voicePlayingId === selectedSpot.id ? 'Stop' : 'Hear'}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteSpot(selectedSpot.id)}
                  aria-label="Delete saved spot"
                  className="min-h-[40px] w-10 rounded-xl bg-[#08152B] border border-[#244680] hover:border-rose-400 text-[#9DB2CE] hover:text-rose-300 flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {voiceError && (
              <p className="text-xs text-rose-200 bg-rose-500/15 border border-rose-400/35 rounded-xl px-3 py-2 font-medium">
                {voiceError}
              </p>
            )}

            <p className="text-sm text-slate-200 leading-relaxed">{selectedSpot.summary}</p>

            {selectedSpot.rating === 'red' && (
              <div className="rounded-xl bg-rose-500/15 border border-rose-400/40 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-100">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>
                  High-risk spot marked for <strong>pro &amp; legend</strong> skaters only. You skate here strictly at your own risk — inspect every obstacle yourself before rolling.
                </span>
              </div>
            )}

            {selectedSpot.hazards.length > 0 && (
              <div>
                <div className="text-xs font-semibold text-[#9DB2CE] mb-1">Watch out for</div>
                <ul className="text-xs text-slate-200 flex flex-col gap-1">
                  {selectedSpot.hazards.map((h, idx) => (
                    <li key={idx}>• {h}</li>
                  ))}
                </ul>
              </div>
            )}

            {selectedSpot.recommendedTricks.length > 0 && (
              <div className="text-xs text-[#9DB2CE]">
                <span className="font-semibold text-white">Good tricks here: </span>
                {selectedSpot.recommendedTricks.join(', ')}
              </div>
            )}

            {selectedSpot.coachTip && (
              <div className="rounded-xl bg-[#08152B] border border-[#1E3A6B] px-3.5 py-2.5 text-xs text-[#39FF88]">
                Coach tip: <span className="text-slate-100">{selectedSpot.coachTip}</span>
              </div>
            )}
          </section>
        );
      })()}

      {/* Compact List of Saved Custom Spots */}
      {userSpots.length > 0 && (
        <section className="bg-[#0D1D3A] border border-[#1E3A6B] rounded-2xl p-4 flex flex-col gap-2.5">
          <h2 className="font-display text-base font-semibold text-white">
            Your marked spots ({userSpots.length})
          </h2>
          <div className="flex flex-col gap-2">
            {userSpots.map((spot) => {
              const c = ratingColors(spot.rating);
              return (
                <button
                  key={spot.id}
                  type="button"
                  onClick={() => {
                    setSelectedSpot(spot);
                    setSelectedPark(null);
                    setCameraTarget({ lat: spot.lat, lng: spot.lng, zoom: 16, seq: Date.now() });
                  }}
                  className="w-full text-left px-3.5 py-2.5 rounded-xl bg-[#08152B] border border-[#1E3A6B] hover:border-[#39FF88] flex items-center justify-between gap-3 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className={`w-3 h-3 rounded-full shrink-0 ${c.dot}`} />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">{spot.name}</div>
                      <div className="text-[11px] text-[#9DB2CE] truncate">{spot.levelLabel} · {spot.surface}</div>
                    </div>
                  </div>
                  <span className={`text-[11px] font-mono font-semibold shrink-0 uppercase ${c.text}`}>
                    {spot.rating}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Mandatory Safety & Liability Terms Modal */}
      {showTermsModal && (
        <div
          className="fixed inset-0 z-50 bg-[#040B18]/85 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="kanzis-map-terms-title"
        >
          <div className="w-full max-w-md bg-[#0D1D3A] border border-[#244680] rounded-2xl p-6 flex flex-col gap-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-6 h-6 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h2 id="kanzis-map-terms-title" className="font-display text-xl font-bold text-white">
                  Spot Safety &amp; Terms
                </h2>
                <p className="text-xs text-[#9DB2CE] mt-0.5">
                  Please read and accept before using the Kanzis Skate Spot Map.
                </p>
              </div>
            </div>

            <div className="text-xs text-slate-200 leading-relaxed flex flex-col gap-2.5 bg-[#08152B] border border-[#1E3A6B] rounded-xl p-4">
              <p>
                <strong className="text-white">Skate at your own risk.</strong> Traffic-light ratings (
                <span className="text-emerald-300 font-semibold">Green</span> = Beginner,{' '}
                <span className="text-amber-300 font-semibold">Yellow</span> = Intermediate,{' '}
                <span className="text-rose-300 font-semibold">Red</span> = Pro &amp; Legend Only) are automated informational estimates based on descriptions or photos—they are <strong>not</strong> professional safety inspections.
              </p>
              <p>
                <strong className="text-white">No liability for injuries or incidents.</strong> If you choose to visit or skate any spot—including if a beginner skates a red or yellow spot and gets hurt—you accept full personal responsibility for any injury, fall, property damage, or legal/trespassing issue. Kanzis and its creators are not liable.
              </p>
              <p>
                Always inspect ground conditions in person (cracks, water, debris, cars, pedestrians), wear protective gear, respect private property and local laws, and skate within your skill level.
              </p>
              <p className="text-[#9DB2CE] pt-1 border-t border-[#1E3A6B]">
                This map uses Google Maps Platform features, subject to the{' '}
                <a
                  href="https://maps.google.com/help/terms_maps/?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#60A5FA] underline"
                >
                  Google Maps End User Terms
                </a>{' '}
                and{' '}
                <a
                  href="https://policies.google.com/privacy?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#60A5FA] underline"
                >
                  Google Privacy Policy
                </a>
                .
              </p>
            </div>

            <button
              type="button"
              onClick={handleAcceptTerms}
              className="w-full min-h-[48px] px-5 rounded-xl bg-[#39FF88] hover:bg-[#22E574] text-[#042312] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              I Understand &amp; Accept
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
