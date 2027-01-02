import React, { useEffect, useRef, useState } from 'react';

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID;

export const GoogleAuthButton = ({
  text = 'continue_with',
  onCredential,
  onError,
  disabled = false,
}) => {
  const containerRef = useRef(null);
  const [scriptReady, setScriptReady] = useState(
    () => typeof window !== 'undefined' && !!window.google?.accounts?.id
  );
  const onCredentialRef = useRef(onCredential);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onCredentialRef.current = onCredential;
    onErrorRef.current = onError;
  }, [onCredential, onError]);

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID || scriptReady) return;

    const timer = setInterval(() => {
      if (window.google?.accounts?.id) {
        setScriptReady(true);
        clearInterval(timer);
      }
    }, 150);

    const timeout = setTimeout(() => clearInterval(timer), 10000);
    return () => {
      clearInterval(timer);
      clearTimeout(timeout);
    };
  }, [scriptReady]);

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID || !scriptReady || !containerRef.current || !window.google?.accounts?.id) {
      return;
    }

    const container = containerRef.current;
    container.innerHTML = '';

    window.google.accounts.id.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: (response) => {
        if (response?.credential) {
          onCredentialRef.current?.(response.credential);
        } else {
          onErrorRef.current?.('Google sign-in did not return a credential.');
        }
      },
    });

    const width = Math.min(Math.max(container.offsetWidth || 320, 220), 400);
    window.google.accounts.id.renderButton(container, {
      theme: 'outline',
      size: 'large',
      shape: 'pill',
      text,
      width,
      logo_alignment: 'left',
    });
  }, [scriptReady, text]);

  if (!GOOGLE_CLIENT_ID) {
    return (
      <p className="text-xs text-center text-pinpic-text-secondary-light/70 dark:text-pinpic-text-secondary-dark/70">
        Google Sign-In is not configured (missing VITE_GOOGLE_CLIENT_ID).
      </p>
    );
  }

  return (
    <div
      className={`w-full flex justify-center ${disabled ? 'opacity-60 pointer-events-none' : ''}`}
      aria-disabled={disabled}
    >
      <div ref={containerRef} className="w-full flex justify-center min-h-[44px]" />
    </div>
  );
};

export default GoogleAuthButton;
