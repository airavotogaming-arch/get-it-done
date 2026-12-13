import { useCallback, useEffect, useRef, useState } from "react";
import { useMapsLibrary } from "@vis.gl/react-google-maps";
import { THANE_CENTER } from "@/components/sunroof/MapView";

export interface GooglePlaceMatch {
  placeId: string;
  label: string;
  suggestion: google.maps.places.AutocompleteSuggestion;
}

/**
 * Fetches debounced Places API (New) autocomplete suggestions biased toward Thane,
 * reusing an AutocompleteSessionToken until a place is selected or reset.
 */
export function useGooglePlacesSearch(query: string, enabled: boolean) {
  const placesLib = useMapsLibrary("places");
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const [matches, setMatches] = useState<GooglePlaceMatch[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const trimmed = query.trim();

  useEffect(() => {
    if (!placesLib || !enabled || trimmed.length < 3) {
      if (trimmed.length < 3) {
        lastFetchedKeyRef.current = null;
        setMatches((prev) => (prev.length > 0 ? [] : prev));
      }
      setIsLoading(false);
      return;
    }

    if (lastFetchedKeyRef.current === trimmed) return;

    let cancelled = false;
    let completed = false;

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      lastFetchedKeyRef.current = trimmed;

      const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }

      setIsLoading(true);
      AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: trimmed,
        sessionToken: sessionTokenRef.current,
        includedRegionCodes: ["in"],
        locationBias: {
          center: THANE_CENTER,
          radius: 14000,
        },
      })
        .then((res) => {
          if (cancelled) return;
          completed = true;
          const next: GooglePlaceMatch[] = [];
          for (const s of res.suggestions) {
            const pred = s.placePrediction;
            if (!pred) continue;
            next.push({
              placeId: pred.placeId || pred.text.text,
              label: pred.text.text,
              suggestion: s,
            });
          }
          setMatches(next.slice(0, 5));
          setIsLoading(false);
        })
        .catch(() => {
          // Keep lastFetchedKeyRef latched; gracefully fall back to catalog & OSM search
          if (cancelled) return;
          completed = true;
          setMatches([]);
          setIsLoading(false);
        });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      if (!completed) {
        if (lastFetchedKeyRef.current === trimmed) {
          lastFetchedKeyRef.current = null;
        }
        setIsLoading(false);
      }
    };
  }, [placesLib, enabled, trimmed]);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    lastFetchedKeyRef.current = null;
    setMatches([]);
    setIsLoading(false);
  }, []);

  const selectPlace = useCallback(
    async (
      suggestion: google.maps.places.AutocompleteSuggestion,
    ): Promise<{ lat: number; lng: number; name: string } | null> => {
      if (!placesLib || !suggestion.placePrediction) return null;
      const place = suggestion.placePrediction.toPlace();
      try {
        await place.fetchFields({
          fields: ["displayName", "formattedAddress", "location"],
        });
        resetSession();
        if (!place.location) return null;
        return {
          lat: place.location.lat(),
          lng: place.location.lng(),
          name: place.displayName || place.formattedAddress || "",
        };
      } catch {
        resetSession();
        return null;
      }
    },
    [placesLib, resetSession],
  );

  return {
    matches,
    isLoading,
    selectPlace,
    resetSession,
  };
}
