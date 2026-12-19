'use client';

import { useEffect } from 'react';
import * as Sentry from '@sentry/browser';
import posthog from 'posthog-js';

let initialized = false;

export function ObservabilityBootstrap() {
  useEffect(() => {
    if (initialized || typeof window === 'undefined') return;
    initialized = true;

    const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim();
    if (sentryDsn) {
      Sentry.init({
        dsn: sentryDsn,
        environment: process.env.NODE_ENV || 'production',
        tracesSampleRate: 0.2,
        replaysOnErrorSampleRate: 1.0,
        replaysSessionSampleRate: 0.1,
        integrations: [Sentry.browserTracingIntegration(), Sentry.replayIntegration()],
        initialScope: { tags: { app: 'prep404-pay' } },
      });
    }

    const phKey = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
    if (phKey) {
      posthog.init(phKey, {
        api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || 'https://us.i.posthog.com',
        capture_pageview: true,
        capture_pageleave: true,
        autocapture: true,
        person_profiles: 'identified_only',
      });
    }
  }, []);

  return null;
}
