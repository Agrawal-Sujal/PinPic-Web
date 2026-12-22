import React, { useState, useEffect, useRef } from 'react';
import { Search, MapPin, Loader2, X } from 'lucide-react';
import { locationApi } from '../../api/locationApi';

const DEBOUNCE_MS = 300;
const SUGGESTION_LIMIT = 6;

export const LocationSearchBar = ({ onSelectLocation, onClear }) => {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const containerRef = useRef(null);
  const skipNextFetchRef = useRef(false);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Debounced API lookup with AbortController to avoid race conditions
  useEffect(() => {
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }

    const trimmed = query.trim();
    if (!trimmed) {
      setSuggestions([]);
      setIsOpen(false);
      setIsLoading(false);
      setError(null);
      setActiveIndex(-1);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        setIsLoading(true);
        setError(null);
        const results = await locationApi.searchLocations(
          trimmed,
          SUGGESTION_LIMIT,
          controller.signal
        );
        setSuggestions(Array.isArray(results) ? results : []);
        setIsOpen(true);
        setActiveIndex(-1);
      } catch (err) {
        if (err.name === 'CanceledError' || err.name === 'AbortError' || err.code === 'ERR_CANCELED') {
          return;
        }
        console.error('Location search failed:', err);
        setSuggestions([]);
        setError('Could not load location suggestions');
        setIsOpen(true);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const handleSelect = (suggestion) => {
    skipNextFetchRef.current = true;
    setQuery(suggestion.name);
    setSuggestions([]);
    setIsOpen(false);
    setActiveIndex(-1);
    setError(null);
    onSelectLocation?.(suggestion);
  };

  const handleClear = () => {
    setQuery('');
    setSuggestions([]);
    setIsOpen(false);
    setActiveIndex(-1);
    setError(null);
    onClear?.();
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      setIsOpen(false);
      setActiveIndex(-1);
      return;
    }

    if (!isOpen || suggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && activeIndex >= 0) {
      e.preventDefault();
      handleSelect(suggestions[activeIndex]);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full pointer-events-auto">
      <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-full backdrop-blur-md bg-pinpic-surface-light/95 dark:bg-pinpic-surface-container-dark/95 border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-lg focus-within:ring-2 focus-within:ring-pinpic-coral/40 transition-all">
        <Search className="w-4 h-4 text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark flex-shrink-0" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => {
            if (suggestions.length > 0 || error) {
              setIsOpen(true);
            }
          }}
          onKeyDown={handleKeyDown}
          placeholder="Search a location..."
          aria-label="Search a location"
          aria-expanded={isOpen}
          aria-autocomplete="list"
          className="w-full bg-transparent text-sm text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark placeholder:text-pinpic-text-secondary-light/70 dark:placeholder:text-pinpic-text-secondary-dark/70 focus:outline-none"
        />
        {isLoading ? (
          <Loader2 className="w-4 h-4 text-pinpic-coral animate-spin flex-shrink-0" />
        ) : query ? (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear location search"
            className="p-0.5 rounded-full text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        ) : null}
      </div>

      {isOpen && (
        <div
          role="listbox"
          className="mt-2 w-full rounded-2xl overflow-hidden backdrop-blur-md bg-pinpic-surface-light/95 dark:bg-pinpic-surface-container-dark/95 border border-pinpic-border-light dark:border-pinpic-outline-dark shadow-xl"
        >
          {error ? (
            <div className="px-4 py-3 text-xs text-pinpic-coral font-medium">{error}</div>
          ) : suggestions.length === 0 ? (
            <div className="px-4 py-3 text-xs text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark">
              No locations found for &ldquo;{query.trim()}&rdquo;
            </div>
          ) : (
            <ul className="divide-y divide-pinpic-border-light/60 dark:divide-pinpic-outline-dark/60 max-h-72 overflow-y-auto">
              {suggestions.map((item, idx) => (
                <li key={item.id || `${item.latitude}-${item.longitude}-${idx}`}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={idx === activeIndex}
                    onClick={() => handleSelect(item)}
                    className={`w-full px-3.5 py-2.5 flex items-start gap-2.5 text-left transition-colors ${
                      idx === activeIndex
                        ? 'bg-pinpic-coral/10 dark:bg-pinpic-coral/20'
                        : 'hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  >
                    <MapPin className="w-4 h-4 text-pinpic-coral flex-shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-pinpic-text-primary-light dark:text-pinpic-text-primary-dark truncate">
                        {item.name}
                      </p>
                      <p className="text-xs text-pinpic-text-secondary-light dark:text-pinpic-text-secondary-dark truncate">
                        {item.displayName}
                      </p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

export default LocationSearchBar;
